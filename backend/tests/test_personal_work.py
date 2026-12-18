"""Profile homework: pure coverage tests plus opt-in HTTP tests in a disposable PostgreSQL schema.

RUN_DB_TESTS=1 python -m unittest discover -s tests -p test_personal_work.py -v
"""
import io
import hashlib
import json
import os
import unittest
from datetime import date, timedelta
from uuid import uuid4

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api import personal_work as api
from app.auth.service import create_token
from app.config import settings
from app.db.database import Base, get_db
from app.db.models import ClassGroup, ClassMember, Diagnostic, PersonalWorkBatch, PersonalWorkItem, User
from app.learning import engine, fipi, problems
from app.learning.personal_work import catalog, propose, public


def evidence(n):
    answers = {"_fmt": "types"}
    items = engine.items_of("prof", "11", 0, date.today(), answers)
    item = next(i for i in items if i["n"] == n)
    if n > 12:
        answers["_choice"] = {item["id"]: item["choices"][0]["type"]}
    answers[item["id"]] = "?"
    return items, answers


class DraftTests(unittest.TestCase):
    def setUp(self):
        self.bank = catalog(problems.builtin() + fipi.problems())

    def test_all_numbers_selectable_without_guessing_a_subtype(self):
        self.assertEqual({p["task"] for p in self.bank.values()}, set(range(1, 20)))
        for n in range(1, 20):
            with self.subTest(n=n):
                items, answers = evidence(n)
                row = propose(items, answers, self.bank, set())
                self.assertEqual(row["n"], n)
                self.assertLessEqual(len(row["refs"]), 2)
                for r in row["refs"]:
                    self.assertEqual(self.bank[r]["task"], n)
                if not row["refs"]:
                    self.assertIn("вручную", row["reason"])
                self.assertNotIn("a", public(next(p for p in self.bank.values() if p["task"] == n)))

    def test_no_guess_from_missing_evidence_and_no_seen_repeats(self):
        items, answers = evidence(1)
        self.assertFalse(propose(items, {}, self.bank, set())["refs"])
        suggested = propose(items, answers, self.bank, set())["refs"]
        self.assertTrue(suggested)
        again = propose(items, answers, self.bank, set(suggested))
        self.assertFalse(set(suggested) & set(again["refs"]))
        p = next(iter(self.bank.values()))
        self.assertFalse(catalog([{**p, "exam": "oge"}, {**p, "exam": "base"}]))
        self.assertTrue(catalog([{**p, "a": 0}]))


@unittest.skipUnless(os.getenv("RUN_DB_TESTS") == "1", "Set RUN_DB_TESTS=1 to run isolated PostgreSQL tests")
class HttpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.schema = "test_personal_" + uuid4().hex
        admin = create_async_engine(settings.database_url)
        async with admin.begin() as conn:
            await conn.execute(text("CREATE SCHEMA " + self.schema))
        self.db = create_async_engine(settings.database_url, connect_args={"server_settings": {"search_path": self.schema}})
        async with self.db.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.session = async_sessionmaker(self.db, expire_on_commit=False)

        async def cleanup():
            await self.db.dispose()
            async with admin.begin() as conn:
                await conn.execute(text("DROP SCHEMA " + self.schema + " CASCADE"))
            await admin.dispose()
        self.addAsyncCleanup(cleanup)
        app = FastAPI()
        app.include_router(api.router, prefix="/api")

        async def sessions():
            async with self.session() as db:
                yield db
        app.dependency_overrides[get_db] = sessions
        self.client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        async with self.session() as db:
            self.teacher, self.a, self.b, self.c, self.other = [
                User(email=f"fixture-{i}@example.test", role="tutor" if i == 0 else "student", grade="9" if i == 4 else "11",
                     exam="oge" if i == 4 else "prof", name=f"Fixture {i}", password_hash="fixture")
                for i in range(5)]
            db.add_all([self.teacher, self.a, self.b, self.c, self.other])
            await db.flush()
            self.group = ClassGroup(teacher_id=self.teacher.id, name="Synthetic class", code="PWTEST")
            db.add(self.group)
            await db.flush()
            db.add_all(ClassMember(class_id=self.group.id, student_id=u.id) for u in (self.a,self.b,self.c,self.other))
            for u, n in [(self.a, 1), (self.b, 19)]:
                db.add(Diagnostic(user_id=u.id, mode="first", exam_key="prof", answers=evidence(n)[1], finished=True))
            await db.flush()
            db.add(Diagnostic(user_id=self.b.id, mode="mock", exam_key="prof", answers={"s19": "part"}, finished=True))
            await db.commit()
        self.prefix = f"/api/teacher/personal-work/{self.group.id}"

    async def hit(self, method, url, user, **kwargs):
        resp = await self.client.request(method, url, headers={"Authorization": "Bearer " + create_token(user.id)}, **kwargs)
        self.assertTrue(resp.is_success, resp.text[:350])
        return resp.json()

    async def test_preview_edit_issue_submit_review(self):
        preview = await self.hit("GET", self.prefix + "/preview", self.teacher)
        rows = {r["student_id"]:r for r in preview["rows"]}
        bank = {p["ref"]: p for p in preview["bank"]}
        self.assertEqual(preview["other_exam"], 1)
        self.assertEqual(set(rows), {self.a.id, self.b.id, self.c.id})
        self.assertEqual(rows[self.a.id]["n"], 1)
        self.assertTrue(rows[self.a.id]["refs"])
        self.assertEqual(rows[self.b.id]["n"], 19)
        self.assertIn("Ориентир из диагностики", rows[self.b.id]["reason"])
        self.assertTrue(rows[self.b.id]["refs"])
        self.assertFalse(rows[self.c.id]["refs"])
        self.assertEqual((await self.hit("GET", "/api/me/personal-work", self.a))["items"], [])
        # Teacher replaces a recommendation, manually includes an unassessed pupil and leaves another out.
        short = next(ref for ref, p in bank.items() if p["n"] == 12)
        long = rows[self.b.id]["refs"][0]
        due = (date.today() + timedelta(days=5)).isoformat()
        issue = {"request_key":str(uuid4()), "due":due, "rows":[
            {"student_id":self.c.id, "refs":[short]}, {"student_id":self.b.id, "refs":[long]}]}
        first = await self.hit("POST", self.prefix + "/issue", self.teacher, json=issue)
        self.assertEqual(await self.hit("POST", self.prefix + "/issue", self.teacher, json=issue), first)
        self.assertFalse((await self.hit("GET", "/api/me/personal-work", self.a))["items"])
        mine = (await self.hit("GET", "/api/me/personal-work", self.c))["items"]
        theirs = (await self.hit("GET", "/api/me/personal-work", self.b))["items"]
        self.assertEqual([x["ref"] for x in mine], [short])
        self.assertEqual([x["ref"] for x in theirs], [long])
        self.assertEqual(mine[0]["due"], due)
        self.assertEqual(theirs[0]["due"], due)
        async with self.session() as db:
            stored = await db.scalar(select(PersonalWorkItem).where(PersonalWorkItem.id == mine[0]["id"]))
            key = stored.problem["a"]
        good = await self.hit("POST", f"/api/me/personal-work/items/{mine[0]['id']}/submit", self.c, data={"answer":str(key)})
        self.assertEqual((good["status"], good["score"]), ("scored", 1))
        file = io.BytesIO()
        Image.new("RGB",(16,16)).save(file,"PNG")
        submitted = await self.hit("POST", f"/api/me/personal-work/items/{theirs[0]['id']}/submit", self.b,
                                   files={"photo":("exercise.png",file.getvalue(),"image/png")})
        self.assertEqual((submitted["has_photo"],submitted["score"],submitted["status"]), (True,None,"submitted"))
        photo = await self.client.get(f"/api/personal-work/items/{submitted['id']}/photo",
                                      headers={"Authorization":"Bearer " + create_token(self.teacher.id)})
        self.assertEqual(photo.headers["content-type"],"image/jpeg")
        graded = await self.hit("POST", f"/api/teacher/personal-work/items/{submitted['id']}/grade", self.teacher, json={"score":0})
        self.assertEqual((graded["status"], graded["score"]), ("scored", 0))
        result = await self.hit("GET", self.prefix + "/results", self.teacher)
        self.assertEqual({x["ref"]:x["score"] for x in result["items"]}, {short:1, long:0})

    async def test_graded_work_in_this_class_can_seed_recommendations_without_diagnostic(self):
        preview = await self.hit("GET", self.prefix + "/preview", self.teacher)
        seed = next(p for p in preview["bank"] if p["n"] == 2)
        row = {"student_id": self.c.id, "refs": [seed["ref"]]}
        issue = {"request_key":str(uuid4()), "due":(date.today()+timedelta(days=2)).isoformat(), "rows":[row]}
        await self.hit("POST", self.prefix+"/issue", self.teacher, json=issue)
        mine = (await self.hit("GET", "/api/me/personal-work", self.c))["items"][0]
        pre = (await self.hit("GET", self.prefix+"/preview",self.teacher))["rows"]
        self.assertEqual(next(r for r in pre if r["student_id"] == self.c.id)["source"], "manual")
        await self.hit("POST", f"/api/me/personal-work/items/{mine['id']}/submit", self.c, data={"answer":"999999"})
        post = (await self.hit("GET", self.prefix+"/preview",self.teacher))["rows"]
        draft = next(r for r in post if r["student_id"] == self.c.id)
        self.assertEqual(draft["evidence"], {"diagnostics":0, "graded_homework":1, "weak_numbers":[2]})
        self.assertEqual(draft["source"], "history")
        self.assertTrue(draft["refs"])
        self.assertNotIn(seed["ref"], draft["refs"])

    async def test_large_manual_list_and_complete_topic_are_independent_copies(self):
        preview = await self.hit("GET", self.prefix + "/preview", self.teacher)
        bank = preview["bank"]
        numbers = {m["n"]: m for m in preview["maps"]}
        self.assertEqual(list(numbers), list(range(1, 20)))
        for n, m in numbers.items():
            for proto in m["protos"]:
                self.assertEqual(proto["count"], sum(p["n"] == n and p["proto"] == proto["id"] for p in bank))
        topic = next(p for p in numbers[19]["protos"] if p["id"] == "num")
        refs = [p["ref"] for p in bank if p["n"] == 19 and p["proto"] == topic["id"]]
        self.assertEqual(len(refs), topic["count"])
        self.assertGreater(len(refs), 30)
        due = (date.today() + timedelta(days=5)).isoformat()
        issue = {"request_key":str(uuid4()), "due":due, "rows":[{"student_id":self.a.id,"refs":refs}]}
        personal = await self.hit("POST", self.prefix+"/issue", self.teacher, json=issue)
        group = {"request_key":str(uuid4()), "due":due, "whole_class":True, "shared_refs":refs,
                 "student_ids":[self.a.id, self.b.id, self.c.id]}
        issued = await self.hit("POST", self.prefix+"/issue", self.teacher, json=group)
        self.assertEqual(issued["students"], 3)
        self.assertEqual(await self.hit("POST", self.prefix+"/issue", self.teacher, json=group), issued)
        for pupil in (self.a, self.b, self.c):
            tasks = (await self.hit("GET", "/api/me/personal-work", pupil))["items"]
            shared = [item for item in tasks if item["batch_id"] == issued["id"]]
            self.assertEqual([x["ref"] for x in shared], refs)
            self.assertTrue(all(x["q"] or x["img"] for x in shared))
            self.assertTrue(all("a" not in x for x in shared))
            self.assertEqual([x["ref"] for x in tasks if x["batch_id"] == personal["id"]], refs if pupil is self.a else [])
        self.assertFalse((await self.hit("GET", "/api/me/personal-work", self.other))["items"])

    async def test_whole_bank_and_legacy_idempotency(self):
        preview = await self.hit("GET", self.prefix + "/preview", self.teacher)
        refs = [p["ref"] for p in preview["bank"]]
        due = date.today() + timedelta(days=3)
        ids = [p["student_id"] for p in preview["rows"]]
        hdr = {"Authorization":"Bearer "+create_token(self.teacher.id)}
        group = {"request_key":str(uuid4()), "due":due.isoformat(), "whole_class":True, "student_ids":ids, "shared_refs":refs}
        for change, code in [({"student_ids":ids[:-1]},409), ({"student_ids":ids+[self.other.id]},422),
                             ({"student_ids":ids+ids[:1]},422), ({"shared_refs":[]},422),
                             ({"shared_refs":refs+refs[:1]},422), ({"shared_refs":refs+["unpublished"]},422),
                             ({"whole_class":False},422), ({"rows":[{"student_id":ids[0],"refs":refs[:1]}]},422)]:
            r = await self.client.post(self.prefix+"/issue", headers=hdr, json={**group, **change})
            self.assertEqual(r.status_code, code, r.text)
        self.assertFalse((await self.hit("GET", "/api/me/personal-work", self.b))["items"])
        issued = await self.hit("POST", self.prefix+"/issue", self.teacher, json=group)
        r = await self.client.post(self.prefix+"/issue",headers=hdr,json={**group,"shared_refs":refs[:-1]})
        self.assertEqual(r.status_code,409)
        for u in (self.a, self.b, self.c):
            tasks = (await self.hit("GET", "/api/me/personal-work", u))["items"]
            self.assertEqual([(t["batch_id"],t["ref"]) for t in tasks], [(issued["id"],r) for r in refs])
        # New format can retry a one-task batch created by old releases, without duplicate issue.
        legacy = {"request_key":str(uuid4()), "due":due.isoformat(), "whole_class":True,
                  "rows":[{"student_id":s,"refs":refs[:1]} for s in ids]}
        r = await self.client.post(self.prefix+"/issue",headers=hdr,json={
            **legacy,"rows":legacy["rows"][:-1]+[{"student_id":ids[-1],"refs":refs[1:2]}]})
        self.assertEqual(r.status_code,422)
        old = await self.hit("POST",self.prefix+"/issue",self.teacher,json=legacy)
        async with self.session() as db:
            batch = await db.get(PersonalWorkBatch, old["id"])
            intent = [self.group.id, due.isoformat(), sorted((s, refs[:1]) for s in ids), "whole-class"]
            batch.fingerprint = hashlib.sha256(json.dumps(intent).encode()).hexdigest()
            await db.commit()
        self.assertEqual(await self.hit("POST",self.prefix+"/issue",self.teacher,json=legacy), old)
        self.assertEqual(await self.hit("POST",self.prefix+"/issue",self.teacher,json={
            **group, "request_key":legacy["request_key"], "shared_refs":refs[:1]}),old)

    async def test_long_list_pages_are_scoped_and_counts_use_all_assignments(self):
        pre = await self.hit("GET", self.prefix + "/preview", self.teacher)
        refs = [p["ref"] for p in pre["bank"] if p["n"] <= 12][:8]
        body = {"request_key":str(uuid4()), "due":date.today().isoformat(), "whole_class":True,
                "student_ids":[self.a.id,self.b.id,self.c.id], "shared_refs":refs}
        await self.hit("POST", self.prefix+"/issue", self.teacher, json=body)
        first = await self.hit("GET", "/api/me/personal-work?offset=0&limit=3", self.a)
        self.assertEqual((first["total"],first["submitted"],first["scored"]), (8,0,0))
        await self.hit("POST", f"/api/me/personal-work/items/{first['items'][0]['id']}/submit", self.a,
                       data={"answer":"999"})
        later = await self.hit("GET", "/api/me/personal-work?offset=3&limit=3", self.a)
        self.assertEqual((later["total"],later["submitted"],later["scored"]), (8,1,1))
        self.assertEqual([x["ref"] for x in later["items"]], refs[3:6])
        other = await self.hit("GET", "/api/me/personal-work?limit=3", self.other)
        self.assertEqual(other, {"items":[], "total":0, "submitted":0, "scored":0})
        full = await self.hit("GET",self.prefix+"/results",self.teacher)
        paged = await self.hit("GET",self.prefix+"/results?offset=22&limit=3",self.teacher)
        self.assertEqual((paged["total"],paged["submitted"],paged["scored"]), (24,1,1))
        self.assertEqual(paged["items"],full["items"][22:25])
        filtered = await self.hit("GET",self.prefix+f"/results?limit=3&student_id={self.a.id}",self.teacher)
        self.assertEqual(filtered["pupils"],paged["pupils"])
        self.assertEqual({p["id"] for p in filtered["pupils"]},{self.a.id,self.b.id,self.c.id})
        self.assertEqual([x["student_id"] for x in filtered["items"]],[self.a.id]*3)
        self.assertEqual((filtered["total"],filtered["submitted"],filtered["scored"]),(8,1,1))
        empty = await self.hit("GET",self.prefix+f"/results?limit=3&student_id={self.other.id}",self.teacher)
        self.assertEqual(empty["total"],0)


    async def test_student_specific_ai_is_explicit_scoped_and_never_issues(self):
        from unittest.mock import AsyncMock, patch
        with patch.object(api.rec, "ai_available", return_value=True), patch.object(api.rec, "model_call", new_callable=AsyncMock) as call:
            pre = await self.hit("GET", self.prefix + "/preview", self.teacher)
            self.assertEqual(pre["class_name"], "Synthetic class")
            self.assertTrue(pre["ai_available"])
            call.assert_not_awaited()
            call.return_value = '{"picks":[1]}'
            allowed = await self.hit("POST", self.prefix + f"/recommend/{self.b.id}", self.teacher)
            self.assertEqual(allowed["row"]["source"], "ai")
            self.assertEqual(allowed["row"]["evidence"]["diagnostics"], 2)
            self.assertEqual(allowed["row"]["student_id"], self.b.id)
            self.assertEqual(len(allowed["row"]["refs"]), 1)
            call.assert_awaited_once()
            empty = await self.hit("POST", self.prefix + f"/recommend/{self.c.id}", self.teacher)
            self.assertEqual(empty["row"]["source"], "manual")
            call.assert_awaited_once()
            for user, path in [(self.a, self.prefix + f"/recommend/{self.a.id}"),
                               (self.teacher, self.prefix + f"/recommend/{self.other.id}")]:
                res = await self.client.post(path, headers={"Authorization":"Bearer " + create_token(user.id)})
                self.assertIn(res.status_code, (403,404))
            self.assertEqual((await self.hit("GET", "/api/me/personal-work", self.b))["items"], [])
            call.assert_awaited_once()

    async def test_dont_revive_old_gap_after_latest_success(self):
        async with self.session() as db:
            db.add(Diagnostic(user_id=self.b.id, mode="mock", exam_key="prof", answers={"s19":"full"}, finished=True))
            await db.commit()
        rows = (await self.hit("GET", self.prefix + "/preview", self.teacher))["rows"]
        row = next(r for r in rows if r["student_id"] == self.b.id)
        self.assertFalse(row["refs"])
        self.assertIsNone(row["n"])
