"""Synthetic fixture coverage. Never contact an actual model provider."""
import json
import unittest
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.learning import personal_recommend as rec

def problem(ref, n=1, proto="a"):
    return {"ref":ref, "task":n, "proto":proto, "pid":ref, "q":"q-"+ref, "img":None}

def homework(n, proto, score, stamp, i=1):
    return SimpleNamespace(problem={"n":n,"proto":proto,"max":1},score=score,submitted=stamp,id=i)

class Drafts(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.n1 = rec.TASK_MAPS[1]["protos"][0]["id"]
        self.n2 = rec.TASK_MAPS[2]["protos"][0]["id"]
        self.data = [problem("SECRET_REF_"+str(i), n, proto) for i,(n,proto) in enumerate(
            [(1,self.n1)]*3 + [(2,self.n2)]*3)]
        self.index = rec.index_bank({p["ref"]: p for p in self.data})
        self.old = datetime(2026,1,1)
        self.now = self.old + timedelta(days=1)

    def test_scored_not_pending_and_new_success_suppresses_old_gap(self):
        old = homework(1,self.n1,0,self.old)
        absent = homework(2,self.n2,None,self.now,2)
        row, opts = rec.draft([], "11", [old,absent], set(), self.index)
        self.assertEqual(row["evidence"], {"graded_homework":1,"diagnostics":0,"weak_numbers":[1]})
        self.assertEqual((row["source"],row["n"]),("history",1))
        self.assertIn("0 из 1",row["reason"])
        fixed = homework(1,self.n1,1,self.now,3)
        new, opts = rec.draft([], "11", [old,fixed], set(), self.index)
        self.assertEqual((new["source"],new["refs"],opts),("manual",[],[]))

    async def test_mock_model_can_change_picks_but_not_invent_new_ones(self):
        row,opts=rec.draft([], "11", [homework(1,self.n1,0,self.now),homework(2,self.n2,0,self.old,2)], {self.data[0]["ref"]},self.index)
        self.assertNotIn(self.data[0]["ref"],[o.ref for o in opts])
        payload=json.dumps(rec.model_payload(opts),ensure_ascii=False)
        self.assertNotIn("SECRET_REF",payload)
        self.assertNotIn("q-",payload)
        self.assertNotIn("student",payload)
        with patch.object(rec,"ai_available",return_value=True), patch.object(rec,"model_call",new_callable=AsyncMock) as model:
            model.return_value='{"picks":[3]}'
            out,_=await rec.refine(row,opts)
            self.assertEqual((out["source"],out["refs"]),("ai",[opts[2].ref]))
            for raw in ('{"picks":[999]}','{"picks":[1,1]}','{"picks":[true]}','{"picks":[1],"reason":"foreign text"}','invalid'):
                model.return_value=raw
                out,note=await rec.refine(row,opts)
                self.assertEqual(out,row)
                self.assertIn("Сохранён",note)
            model.side_effect=TimeoutError()
            self.assertEqual((await rec.refine(row,opts))[0],row)

    async def test_disabled_or_empty_makes_zero_calls(self):
        row,opts=rec.draft([], "11",[homework(1,self.n1,0,self.now)],set(),self.index)
        with patch.object(rec,"ai_available",return_value=False), patch.object(rec,"model_call",new_callable=AsyncMock) as model:
            self.assertEqual((await rec.refine(row,opts))[0],row)
            self.assertEqual((await rec.refine(row,[]))[0],row)
            model.assert_not_awaited()
