"""Personal practice for the profile EGE (1–19), separate from ordinary class assignments."""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
from datetime import date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.teacher import _own_class, require_teacher
from app.auth.deps import get_current_user
from app.db import crud_learning as crud
from app.db.database import get_db
from app.db.models import ClassGroup, ClassMember, Diagnostic, LearnerState, PersonalWorkBatch as Batch, PersonalWorkItem as Item, User
from app.learning import engine, problems, service
from app.learning.content import EXAMS
from app.learning.personal_work import catalog, propose, public

router = APIRouter(tags=["personal-work"])
MAX_POINTS = {t["n"]: int(t.get("max") or 1) for t in EXAMS["prof"]["tasks"]}
PHOTO_LIMIT = 8 * 1024 * 1024


class Pick(BaseModel):
    student_id: int = Field(gt=0)
    refs: list[str] = Field(min_length=1, max_length=2)


class Issue(BaseModel):
    request_key: UUID
    due: date
    rows: list[Pick] = Field(min_length=1, max_length=300)


class Grade(BaseModel):
    score: int = Field(ge=0, le=10)


@router.get("/teacher/personal-work/{class_id}/preview")
async def preview(class_id: int, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db)):
    cg = await _own_class(db, teacher, class_id)
    members = await crud.class_students(db, cg.id)
    pupils = [s for s in members if s.role == "student" and service.key_for(s) == "prof"]
    ids = [s.id for s in pupils]
    bank = catalog(await problems.approved(db))
    latest = select(func.max(Diagnostic.id)).where(Diagnostic.user_id.in_(ids), Diagnostic.exam_key == "prof",
                                                    Diagnostic.finished.is_(True)).group_by(Diagnostic.user_id)
    runs = {d.user_id: d for d in (await db.scalars(select(Diagnostic).where(Diagnostic.id.in_(latest)))).all()}
    # A standard mock's second part has no subtype. The last typed diagnostic may
    # supply a candidate *only* for the same number already flagged in this mock.
    untyped_ids = [uid for uid, run in runs.items() if (run.answers or {}).get("_fmt") != "types"]
    older = select(func.max(Diagnostic.id)).where(Diagnostic.user_id.in_(untyped_ids), Diagnostic.exam_key == "prof",
        Diagnostic.finished.is_(True), Diagnostic.answers["_fmt"].as_string() == "types").group_by(Diagnostic.user_id)
    typed = {d.user_id: d for d in (await db.scalars(select(Diagnostic).where(Diagnostic.id.in_(older)))).all()} if untyped_ids else {}
    issued_refs: dict[int, set[str]] = {}
    for uid, ref in await db.execute(select(Item.student_id, Item.ref).join(Batch, Batch.id == Item.batch_id)
                                     .where(Item.student_id.in_(ids), Batch.teacher_id == teacher.id)):
        issued_refs.setdefault(uid, set()).add(ref)
    states = {s.user_id: s.data or {} for s in (await db.scalars(select(LearnerState).where(LearnerState.user_id.in_(ids)))).all()}
    rows = []
    for s in pupils:
        d = runs.get(s.id)
        draft = {"n": None, "reason": "Нет завершённой диагностики или пробника. Выберите вручную или пропустите.", "refs": []}
        if d:
            items = engine.items_of("prof", s.grade, d.variant, d.created_at.date(), d.answers)
            seen = set(states.get(s.id, {}).get("tm") or {}) | issued_refs.get(s.id, set())
            draft = propose(items, d.answers or {}, bank, seen)
            prev = typed.get(s.id)
            if prev and not draft["refs"] and (draft["n"] or 0) > 12:
                date_seen = prev.created_at.date()
                prior_items = engine.items_of("prof", s.grade, prev.variant, date_seen, prev.answers)
                prior = propose([it for it in prior_items if it.get("n") == draft["n"]], prev.answers or {}, bank, seen)
                if prior["refs"]:
                    draft["refs"] = prior["refs"]
                    draft["reason"] = (f"Последняя работа: №{draft['n']}, тип не указан. "
                        f"Ориентир из диагностики {date_seen:%d.%m.%Y}: {prior['reason']} Сверьте тип перед выдачей.")
        rows.append({"student_id": s.id, "name": s.name or f"Ученик {s.id}",
                     "diagnostic_id": d.id if d else None, "diagnostic_date": d.created_at.date() if d else None, **draft})
    return {"rows": rows, "bank": [public(p) for p in bank.values()], "other_exam": len(members) - len(pupils)}


@router.post("/teacher/personal-work/{class_id}/issue")
async def issue(class_id: int, body: Issue, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db)):
    # Serialise confirmation double-clicks / retries for this class; the unique constraint is a backstop.
    cg = await db.scalar(select(ClassGroup).where(ClassGroup.id == class_id, ClassGroup.teacher_id == teacher.id).with_for_update())
    if not cg:
        raise HTTPException(404, "Класс не найден")
    sig = hashlib.sha256(json.dumps([class_id, body.due.isoformat(), sorted((p.student_id, sorted(p.refs)) for p in body.rows)]).encode()).hexdigest()
    prev = await db.scalar(select(Batch).where(Batch.teacher_id == teacher.id, Batch.request_key == str(body.request_key)))
    if prev:
        if prev.fingerprint != sig:
            raise HTTPException(409, "Эта выдача уже подтверждена с другим содержимым")
        return {"id": prev.id, "students": len(body.rows)}
    if body.due < date.today():
        raise HTTPException(422, "Срок уже прошёл")
    ids = {p.student_id for p in body.rows}
    allowed = {s.id for s in await crud.class_students(db, class_id) if s.role == "student" and service.key_for(s) == "prof"}
    if len(ids) != len(body.rows) or not ids.issubset(allowed):
        raise HTTPException(422, "Проверьте список учеников профильного ЕГЭ и обновите предпросмотр")
    # Use the same learner-visible profile catalogue as preview, never a draft or an OGE ref.
    bank = catalog(await problems.approved(db))
    for p in body.rows:
        if len(set(p.refs)) != len(p.refs) or any(r not in bank for r in p.refs):
            raise HTTPException(422, "Задача больше не доступна или выбрана дважды. Обновите предпросмотр.")
    batch = Batch(teacher_id=teacher.id, class_id=class_id, request_key=str(body.request_key), due=body.due, fingerprint=sig)
    db.add(batch)
    await db.flush()
    for p in body.rows:
        for ref in p.refs:
            # Snapshot the displayed condition and private key together so later edits/deletions cannot
            # change an issued assignment. FIPI images use stable bundled IDs.
            b = bank[ref]
            db.add(Item(batch_id=batch.id, student_id=p.student_id, ref=ref,
                        problem={**public(b), "a": b.get("a"), "max": MAX_POINTS[b["task"]]}))
    await db.commit()
    return {"id": batch.id, "students": len(body.rows)}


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


@router.get("/me/personal-work")
async def my_work(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(mine(user).order_by(Batch.due, Item.id))).all()
    return {"items": [view(it, b) for it, b in rows]}


@router.get("/teacher/personal-work/{class_id}/results")
async def results(class_id: int, teacher: User = Depends(require_teacher), db: AsyncSession = Depends(get_db)):
    await _own_class(db, teacher, class_id)
    rows = (await db.execute(select(Item, Batch, User.name).join(Batch, Batch.id == Item.batch_id)
                            .join(User, User.id == Item.student_id).where(Batch.class_id == class_id, Batch.teacher_id == teacher.id)
                            .order_by(Batch.id.desc(), Item.student_id, Item.id))).all()
    return {"items": [view(it, b, name or f"Ученик {it.student_id}") for it, b, name in rows]}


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
