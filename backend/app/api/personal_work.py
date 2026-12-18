"""Personal practice for the profile EGE (1–19), separate from ordinary class assignments."""
from __future__ import annotations

import asyncio
from collections import defaultdict
import hashlib
import io
import json
from itertools import islice
from typing import Annotated
from datetime import date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only

from app.api.teacher import _own_class, require_teacher
from app.auth.deps import get_current_user
from app.db import crud_learning as crud
from app.db.database import get_db
from app.db.models import ClassGroup, ClassMember, Diagnostic, LearnerState, PersonalWorkBatch as Batch, PersonalWorkItem as Item, User
from app.learning import engine, personal_recommend as rec, problems, service
from app.learning.content import EXAMS
from app.learning.personal_work import catalog, map_index, public

router = APIRouter(tags=["personal-work"])
MAX_POINTS = {t["n"]: int(t.get("max") or 1) for t in EXAMS["prof"]["tasks"]}
PHOTO_LIMIT = 8 * 1024 * 1024


# The finite, teacher-visible catalogue and actual class roster set the limits, not a UI quota.
Ref = Annotated[str, Field(min_length=1, max_length=40)]
PupilID = Annotated[int, Field(gt=0)]


class Pick(BaseModel):
    student_id: PupilID
    refs: list[Ref] = Field(min_length=1)


class Issue(BaseModel):
    request_key: UUID
    due: date
    rows: list[Pick] | None = Field(default=None, min_length=1)
    whole_class: bool = False
    shared_refs: list[Ref] | None = Field(default=None, min_length=1)
    student_ids: list[PupilID] | None = Field(default=None, min_length=1)

    @model_validator(mode="after")
    def check_shape(self):
        if self.shared_refs is not None or self.student_ids is not None:
            if not self.whole_class or self.rows is not None or self.shared_refs is None or self.student_ids is None:
                raise ValueError("Для общей подборки укажите задания и список получателей, без персональных строк.")
        elif self.rows is None:
            raise ValueError("Добавьте задания и проверьте список получателей.")
        return self


class Grade(BaseModel):
    score: int = Field(ge=0, le=10)


async def _prepare(class_id, teacher, db, only_student=None):
    """Bound history to five finished diagnostics and 24 actually scored homework items per student."""
    cg = await _own_class(db, teacher, class_id)
    members = await crud.class_students(db, cg.id)
    pupils = [s for s in members if s.role == "student" and service.key_for(s) == "prof"]
    other = len(members) - len(pupils)
    if only_student is not None:
        pupils = [s for s in pupils if s.id == only_student]
        if not pupils:
            raise HTTPException(404, "Ученик не найден в этой группе")
    ids = [s.id for s in pupils]
    bank = catalog(await problems.approved(db))
    index = rec.index_bank(bank)
    diagnostic_order = select(Diagnostic.id.label("id"), func.row_number().over(
        partition_by=Diagnostic.user_id, order_by=Diagnostic.id.desc()).label("rank")).where(
        Diagnostic.user_id.in_(ids), Diagnostic.exam_key == "prof", Diagnostic.finished.is_(True)).subquery()
    runs = defaultdict(list)
    for d in await db.scalars(select(Diagnostic).where(
            Diagnostic.id.in_(select(diagnostic_order.c.id).where(diagnostic_order.c.rank <= 5))).order_by(Diagnostic.id.desc())):
        runs[d.user_id].append(d)
    hw_order = select(Item.id.label("id"), func.row_number().over(partition_by=Item.student_id,
        order_by=(Item.submitted.desc(), Item.id.desc())).label("rank")).join(Batch, Batch.id == Item.batch_id).where(
        Item.student_id.in_(ids), Batch.teacher_id == teacher.id, Batch.class_id == class_id,
        Item.score.is_not(None), Item.submitted.is_not(None)).subquery()
    graded = defaultdict(list)
    for it in await db.scalars(select(Item).options(load_only(Item.id,Item.student_id,Item.problem,Item.score,Item.submitted)).where(
            Item.id.in_(select(hw_order.c.id).where(hw_order.c.rank <= 24)))):
        graded[it.student_id].append(it)
    issued_refs = defaultdict(set)
    for uid, ref in await db.execute(select(Item.student_id, Item.ref).join(Batch, Batch.id == Item.batch_id)
                                     .where(Item.student_id.in_(ids), Batch.teacher_id == teacher.id)):
        issued_refs[uid].add(ref)
    states = {s.user_id: s.data or {} for s in (await db.scalars(select(LearnerState).where(LearnerState.user_id.in_(ids)))).all()}
    rows, options = [], {}
    for s in pupils:
        seen = set(states.get(s.id, {}).get("tm") or {}) | issued_refs[s.id]
        history = runs[s.id]
        d = history[0] if history else None
        row, options[s.id] = rec.draft(history, s.grade, graded[s.id], seen, index)
        rows.append({"student_id": s.id, "name": s.name or f"Ученик {s.id}",
                     "diagnostic_id": d.id if d else None, "diagnostic_date": d.created_at.date() if d else None, **row})
    result = {"rows": rows, "other_exam": other, "class_name": cg.name, "ai_available": rec.ai_available()}
    if only_student is None:
        result["bank"] = [public(p) for p in bank.values()]
        result["maps"] = map_index(bank)
    return result, options


@router.get("/teacher/personal-work/{class_id}/preview")
async def preview(class_id: int, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db)):
    # Page load is deterministic, read-only and makes zero provider calls.
    result, _ = await _prepare(class_id, teacher, db)
    return result


@router.post("/teacher/personal-work/{class_id}/recommend/{student_id}")
async def recommend(class_id: int, student_id: int, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db)):
    result, options = await _prepare(class_id, teacher, db, student_id)
    await db.rollback()  # release the read transaction while the external model works
    row, notice = await rec.refine(result["rows"][0], options[student_id])
    return {"row": row, "notice": notice}


@router.post("/teacher/personal-work/{class_id}/issue")
async def issue(class_id: int, body: Issue, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db)):
    # Serialise confirmation double-clicks / retries for this class; the unique constraint is a backstop.
    cg = await db.scalar(select(ClassGroup).where(ClassGroup.id == class_id, ClassGroup.teacher_id == teacher.id).with_for_update())
    if not cg:
        raise HTTPException(404, "Класс не найден")
    if body.rows is not None:
        students = [row.student_id for row in body.rows]
        shared = body.rows[0].refs if body.whole_class else None
        if shared is not None and any(row.refs != shared for row in body.rows):
            raise HTTPException(422, "Для всей группы должен быть один и тот же список заданий.")
    else:
        students = body.student_ids
        shared = body.shared_refs
    if len(set(students)) != len(students):
        raise HTTPException(422, "Получатель указан дважды. Обновите список.")

    def fingerprint(intent):
        return hashlib.sha256(json.dumps(intent).encode()).hexdigest()

    if shared is not None:
        # Hash the roster and ordered exercises only once, not the entire Cartesian product.
        sig = fingerprint([class_id, body.due.isoformat(), "shared-list", sorted(students), shared])
    else:
        sig = fingerprint([class_id, body.due.isoformat(), sorted((p.student_id, sorted(p.refs)) for p in body.rows)])
    prev = await db.scalar(select(Batch).where(Batch.teacher_id == teacher.id, Batch.request_key == str(body.request_key)))
    if prev:
        valid = prev.fingerprint == sig
        if not valid and shared is not None and len(shared) == 1:
            # One-task confirmations issued by a previous version used this exact hash.
            valid = prev.fingerprint == fingerprint([class_id, body.due.isoformat(), sorted((s, shared) for s in students), "whole-class"])
        if not valid:
            raise HTTPException(409, "Эта выдача уже подтверждена с другим содержимым")
        return {"id": prev.id, "students": len(students)}
    if body.due < date.today():
        raise HTTPException(422, "Срок уже прошёл")
    ids = set(students)
    allowed = {s.id for s in await crud.class_students(db, class_id) if s.role == "student" and service.key_for(s) == "prof"}
    if not ids.issubset(allowed):
        raise HTTPException(422, "Проверьте список учеников профильного ЕГЭ и обновите предпросмотр")
    if body.whole_class and ids != allowed:
        raise HTTPException(409, "Состав группы изменился. Откройте подборку заново и проверьте получателей.")

    # Validate exactly what the teacher saw; no draft/foreign refs, silently dropped tasks, or duplicate items.
    bank = catalog(await problems.approved(db))
    snapshots = {}
    for refs in ([shared] if shared is not None else (p.refs for p in body.rows)):
        if len(set(refs)) != len(refs) or any(r not in bank for r in refs):
            raise HTTPException(422, "Задача больше не доступна или выбрана дважды. Обновите предпросмотр.")
        for ref in refs:
            if ref not in snapshots:
                b = bank[ref]
                snapshots[ref] = {**public(b), "a": b.get("a"), "max": MAX_POINTS[b["task"]]}

    batch = Batch(teacher_id=teacher.id, class_id=class_id, request_key=str(body.request_key), due=body.due, fingerprint=sig)
    db.add(batch)
    await db.flush()
    # Copies keep their own answers and immutable condition, but do not allocate N×M ORM objects.
    assignments = ((s, shared) for s in students) if shared is not None else ((p.student_id, p.refs) for p in body.rows)
    copies = ({"batch_id": batch.id, "student_id": sid, "ref": ref, "problem": snapshots[ref]}
              for sid, refs in assignments for ref in refs)
    while chunk := list(islice(copies, 256)):
        await db.execute(insert(Item), chunk)
    await db.commit()
    return {"id": batch.id, "students": len(students)}


def view(it: Item, b: Batch, name: str | None = None) -> dict:
    p = it.problem
    return {"id": it.id, "batch_id": b.id, "due": b.due, "student": name, "student_id": it.student_id,
            "ref": it.ref, "n": p["n"], "topic": p["topic"], "q": p["q"], "img": p.get("img"), "src": p["src"],
            "max": p["max"], "score": it.score, "answer": it.answer, "has_photo": it.has_photo,
            "status": "scored" if it.score is not None else "submitted" if it.submitted else "open"}


def mine(user: User):
    return (select(Item, Batch).join(Batch, Batch.id == Item.batch_id)
            .join(ClassMember, (ClassMember.class_id == Batch.class_id) & (ClassMember.student_id == Item.student_id))
            .where(Item.student_id == user.id))


async def _work_page(db, query, order, offset, limit, teacher=False):
    """Old clients get their full list; new ones fetch only the visible page and its scoped counts."""
    if limit is None and offset:
        raise HTTPException(422, "Для постраничной загрузки укажите размер страницы.")
    out = {}
    if limit is not None:
        totals = query.with_only_columns(func.count(Item.id), func.count(Item.submitted), func.count(Item.score),
                                         maintain_column_froms=True)
        out["total"], out["submitted"], out["scored"] = (await db.execute(totals)).one()
        query = query.offset(offset).limit(limit)
    rows = (await db.execute(query.order_by(*order))).all()
    if teacher:
        out["items"] = [view(it, batch, name or f"Ученик {it.student_id}") for it, batch, name in rows]
    else:
        out["items"] = [view(it, batch) for it, batch in rows]
    return out


@router.get("/me/personal-work")
async def my_work(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
                  offset: int = Query(0, ge=0), limit: int | None = Query(None, ge=1, le=200)):
    return await _work_page(db, mine(user), (Batch.due, Item.id), offset, limit)


@router.get("/teacher/personal-work/{class_id}/results")
async def results(class_id: int, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db),
                  offset: int = Query(0, ge=0), limit: int | None = Query(None, ge=1, le=200),
                  student_id: int | None = Query(None, gt=0)):
    await _own_class(db, teacher, class_id)
    q = (select(Item, Batch, User.name).join(Batch, Batch.id == Item.batch_id)
         .join(User, User.id == Item.student_id).where(Batch.class_id == class_id, Batch.teacher_id == teacher.id))
    pupils = None
    if limit is not None:
        # Filter entries reflect this teacher's issued work in this group, not every user in the system.
        listed = await db.execute(q.with_only_columns(Item.student_id, User.name, maintain_column_froms=True)
                                  .distinct().order_by(User.name, Item.student_id))
        pupils = [{"id": uid, "name": name or f"Ученик {uid}"} for uid, name in listed]
    if student_id is not None:
        q = q.where(Item.student_id == student_id)
    page = await _work_page(db, q, (Batch.id.desc(), Item.student_id, Item.id), offset, limit, teacher=True)
    if pupils is not None:
        page["pupils"] = pupils
    return page


def photo_jpeg(data: bytes) -> bytes:
    try:
        with Image.open(io.BytesIO(data)) as im:
            if im.format not in {"JPEG", "PNG", "WEBP"} or im.width * im.height > 32_000_000:
                raise ValueError()
            im.thumbnail((2100, 2100))
            out = io.BytesIO()
            ImageOps.exif_transpose(im).convert("RGB").save(out, "JPEG", quality=86)
            return out.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(422, "Прикрепите читаемое фото JPG, PNG или WebP до 32 мегапикселей")


@router.post("/me/personal-work/items/{item_id}/submit")
async def submit(item_id: int, answer: str = Form("", max_length=8000), photo: UploadFile | None = File(None),
                 user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    res = (await db.execute(mine(user).where(Item.id == item_id).with_for_update(of=Item))).first()
    if not res:
        raise HTTPException(404, "Нет такой персональной задачи")
    it, b = res
    if it.submitted:
        return view(it, b)
    value = answer.strip()
    if it.problem["n"] <= 12:
        if photo or not value or len(value) > 80:
            raise HTTPException(422, "Введите короткий ответ, до 80 символов")
        it.score = int(engine.same_ans(value, str(it.problem["a"])))
    else:
        if not value and not photo:
            raise HTTPException(422, "Введите решение или приложите фото")
        if photo:
            data = await photo.read(PHOTO_LIMIT + 1)
            if len(data) > PHOTO_LIMIT:
                raise HTTPException(413, "Фото больше 8 МБ")
            it.photo = await asyncio.to_thread(photo_jpeg, data)
            it.has_photo = True
        # The tutor reviews the actual written work; receipt is NOT mastery or a perfect score.
    it.answer, it.submitted = value or None, datetime.now()
    await db.commit()
    return view(it, b)


@router.get("/personal-work/items/{item_id}/photo")
async def photo(item_id: int, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    q = select(Item.photo).join(Batch, Batch.id == Item.batch_id).where(Item.id == item_id)
    if user.role in {"teacher", "tutor"}:
        q = q.where(Batch.teacher_id == user.id)
    else:
        q = q.join(ClassMember, (ClassMember.class_id == Batch.class_id) & (ClassMember.student_id == Item.student_id)).where(Item.student_id == user.id)
    data = await db.scalar(q)
    if not data:
        raise HTTPException(404, "Фото не найдено")
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})


@router.post("/teacher/personal-work/items/{item_id}/grade")
async def grade(item_id: int, body: Grade, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db)):
    row = (await db.execute(select(Item, Batch).join(Batch, Batch.id == Item.batch_id)
                            .where(Item.id == item_id, Batch.teacher_id == teacher.id).with_for_update(of=Item))).first()
    if not row:
        raise HTTPException(404, "Работа не найдена")
    it, batch = row
    if it.problem["n"] <= 12 or not it.submitted or body.score > it.problem["max"]:
        raise HTTPException(422, "Проверьте номер, сдачу работы и максимальный балл")
    it.score = body.score
    await db.commit()
    return view(it, batch)
