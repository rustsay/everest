"""Private worksheet and bundled-FIPI flows. Set RUN_DB_TESTS=1 against a disposable PostgreSQL."""
import io
import os
import unittest
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api import practice
from app.auth.service import create_token
from app.config import settings
from app.db.database import Base, get_db
from app.db.models import ClassGroup, ClassMember, User
from app.learning import fipi


def example_file(fmt):
    stream = io.BytesIO()
    Image.new("RGB", (18, 30), "white").save(stream, format=fmt)
    return stream.getvalue()


class WorksheetTests(unittest.TestCase):
    def test_file_formats(self):
        pdf = example_file("PDF")
        self.assertEqual(practice._worksheet(pdf, "Мой вариант.pdf"), ("Мой вариант.pdf", "application/pdf", pdf))
        name, mime, content = practice._worksheet(example_file("PNG"), "Рисунок.png")
        self.assertEqual((name, mime), ("Рисунок.jpg", "image/jpeg"))
        self.assertEqual(Image.open(io.BytesIO(content)).size, (18, 30))
        with self.assertRaises(HTTPException):
            practice._worksheet(b"ordinary text", "mistyped.pdf")


@unittest.skipUnless(os.getenv("RUN_DB_TESTS") == "1", "Set RUN_DB_TESTS=1 for disposable PostgreSQL")
class WorkshopHttpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        schema = "test_variants_" + uuid4().hex
        admin = create_async_engine(settings.database_url)
        async with admin.begin() as conn:
            await conn.execute(text("CREATE SCHEMA " + schema))
        db_engine = create_async_engine(settings.database_url, connect_args={"server_settings": {"search_path": schema}})
        async with db_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        session = async_sessionmaker(db_engine, expire_on_commit=False)

        async def cleanup():
            await db_engine.dispose()
            async with admin.begin() as conn:
                await conn.execute(text("DROP SCHEMA " + schema + " CASCADE"))
            await admin.dispose()
        self.addAsyncCleanup(cleanup)
        app = FastAPI()
        app.include_router(practice.router, prefix="/api")

        async def sessions():
            async with session() as db:
                yield db
        app.dependency_overrides[get_db] = sessions
        self.client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        async with session() as db:
            people = []
            for i, (role, grade, exam) in enumerate([("tutor","11","prof"), ("student","11","prof"),
                                                       ("student","9","oge"), ("student","11","prof"), ("tutor","11","prof")]):
                people.append(User(email=f"user{i}@example.test", role=role, grade=grade, exam=exam,
                                   name=f"Fixture {i}", password_hash="fixture"))
            db.add_all(people)
            await db.flush()
            self.owner, self.student, self.oge, self.outside, self.other = people
            self.group = ClassGroup(teacher_id=self.owner.id, name="Synthetic class", code="VARTEST")
            db.add(self.group)
            await db.flush()
            db.add_all(ClassMember(class_id=self.group.id, student_id=u.id) for u in (self.student, self.oge))
            await db.commit()

    async def hit(self, method, path, user, status=200, **kw):
        r = await self.client.request(method, "/api/variants"+path,
                                     headers={"Authorization": "Bearer "+create_token(user.id)}, **kw)
        self.assertEqual(r.status_code, status, r.text[:200] if not r.is_success else "unexpected success")
        return r

    async def test_fipi_only_draft_then_assign(self):
        body = {"title":"Пробник", "auto_tasks":list(range(1,20)), "fipi_only":True}
        await self.hit("POST","",self.owner,422,json={**body, "class_id":self.group.id})
        v = (await self.hit("POST","",self.owner,json=body)).json()
        self.assertEqual((v["items"], v["missing"]), (19,[]))
        path = "/"+str(v["id"])
        detail = (await self.hit("GET",path,self.owner)).json()
        self.assertEqual((detail["kind"], detail["class_id"]), ("fipi",None))
        self.assertEqual([x["task"] for x in detail["items"]], list(range(1,20)))
        self.assertTrue(all(x["ref"] in {p["ref"] for p in fipi.problems(x["task"])} for x in detail["items"]))
        await self.hit("GET",path,self.student,404)
        await self.hit("PUT",path,self.owner,json={"class_id":self.group.id})
        detail = (await self.hit("GET",path,self.student)).json()
        self.assertTrue(all(not i["answer"] and not i["ans_img"] for i in detail["items"]))
        for user in [self.oge, self.outside, self.other]:
            await self.hit("GET",path,user,404)
            self.assertEqual((await self.hit("GET","",user)).json()["variants"], [])

    async def test_worksheet_download_manual_handoff_and_revoke(self):
        pdf = example_file("PDF")
        payload = {"data":{"title":"Свой вариант"}, "files":{"file":("Условия.pdf", pdf, "application/pdf")}}
        await self.hit("POST","/upload",self.student,403,**payload)
        v = (await self.hit("POST","/upload",self.owner,**payload)).json()
        path = "/"+str(v["id"])
        await self.hit("GET",path+"/file",self.student,404)
        await self.hit("GET",path+"/file",self.other,404)
        await self.hit("PUT",path,self.owner,json={"class_id":self.group.id})
        for user in [self.student,self.oge]:
            r = await self.hit("GET",path+"/file",user)
            self.assertEqual((r.content,r.headers["content-type"]), (pdf,"application/pdf"))
            self.assertTrue(r.headers["content-disposition"].startswith("attachment;"))
            self.assertEqual(r.headers["x-content-type-options"], "nosniff")
            self.assertEqual((await self.hit("GET",path,user)).json()["file"]["name"], "Условия.pdf")
        await self.hit("GET",path+"/file",self.outside,404)
        await self.hit("POST",path+"/submit",self.student,422,json={"answers":{"written":" "}})
        await self.hit("POST",path+"/submit",self.student,json={"answers":{"written":"1) 4; 2) 12"}})
        self.assertEqual((await self.hit("GET",path,self.owner)).json()["results"][0]["written"], "1) 4; 2) 12")
        self.assertNotIn("results",(await self.hit("GET",path,self.oge)).json())
        await self.hit("PUT",path,self.owner,json={"unassign":True})
        await self.hit("GET",path+"/file",self.student,404)
