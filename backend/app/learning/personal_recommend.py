"""Private, read-only recommendation draft. The model may select supported options, never invent tasks."""
from __future__ import annotations

import asyncio
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime
import json

from openai import AsyncOpenAI

from app.config import settings
from app.learning import analytics, diag_types, engine
from app.learning.taskmaps import TASK_MAPS

WEAK = {"method", "slip", "wrong", "part", "zero", "dont_know"}
CLEAR = {"ok", "ok_doubt", "full"}
TOPICS_LIMIT = 4
OPTIONS_PER_TOPIC = 3
GATE = asyncio.Semaphore(3)


@dataclass
class Signal:
    n: int
    proto: str | None
    kind: str
    time: tuple  # (attempt date/time, source, id) for deterministic ordering even in one transaction
    source: str
    pts: float
    maximum: float
    note: str = ""
    review: str = ""


def index_bank(bank):
    out = defaultdict(list)
    for problem in bank.values():
        out[problem["task"], problem["proto"]].append(problem)
    return out


def _topic(it, ch):
    n = it["n"]
    proto = (ch or {}).get("proto")
    if not proto and n <= 12 and it["id"].startswith("p"):
        tail = it["id"].partition("_")[2]
        if tail.isdigit():
            proto = TASK_MAPS[n]["diag"].get(int(tail))
    return proto


def from_diagnostics(runs, grade):
    rows, seen = [], set()
    for d in runs:
        a = d.answers or {}
        for it in engine.items_of("prof", grade, d.variant, d.created_at.date(), a):
            n = it.get("n")
            if n not in range(1, 20):
                continue
            ch = diag_types.chosen(it, a) if it.get("choices") else it
            kind, note, pts, mx = analytics.item_kind(it, a)
            if kind not in WEAK | CLEAR:
                continue  # blank, pending and unselected types aren't observations
            if ch:
                seen.update(x for x in (ch.get("ref"), ch.get("img"), (ch.get("q") or "").strip()) if x)
            w = ((a.get("_work") or {}).get(it["id"]) or {})
            res = (w.get("result") or {}) if w.get("status") == "done" else {}
            errors = res.get("errors")
            review = "; ".join(str(x) for x in errors[:2]) if isinstance(errors, list) else ""
            review = (review or str(res.get("comment") or "")).strip()[:300]
            rows.append(Signal(n, _topic(it, ch), kind, (d.created_at, 0, d.id), "diagnostic",
                               pts, mx, "самооценка" if note == "самооценка" else "", review))
    return rows, seen


def from_homework(items):
    rows = []
    for it in items:
        p = it.problem
        n, proto, mx = p.get("n"), p.get("proto"), p.get("max")
        if n not in range(1,20) or not isinstance(mx, (float, int)) or mx <= 0 or it.score is None or it.submitted is None:
            continue
        kind = "full" if it.score >= mx else "part" if it.score else "zero"
        rows.append(Signal(n, proto, kind, (it.submitted, 1, it.id), "homework", it.score, mx))
    return rows


@dataclass
class Option:
    ref: str
    n: int
    proto: str
    topic: str
    reason: str
    review: str
    weak: int
    success: int
    kind: str
    self_reported: bool
    picture: bool
    source: str


def _reason(s, label):
    if s.source == "homework":
        return f"Домашняя работа: №{s.n}, {s.pts:g} из {s.maximum:g} б. Тип: {label}."
    text = f"№{s.n}: {analytics.KIND[s.kind]}"
    if s.kind in {"part", "zero"}:
        text += f" ({s.pts:g} из {s.maximum:g} б.)"
    if s.note:
        text += f", {s.note}"
    return text + f". Тип: {label}."


def draft(runs, grade, graded, seen, index):
    diags, from_diag = from_diagnostics(runs, grade)
    hw = from_homework(graded)
    observations = sorted(diags + hw, key=lambda x: x.time, reverse=True)
    evidence = {"diagnostics": len(runs), "graded_homework": len(hw), "weak_numbers": []}
    seen = set(seen) | from_diag
    groups, broad = defaultdict(list), defaultdict(list)
    for s in observations:
        (groups[s.n, s.proto] if s.proto else broad[s.n]).append(s)
    choices, weak_nums = [], set()
    uncovered = []
    for n, combined in broad.items():
        if combined[0].kind in WEAK:
            weak_nums.add(n)
            uncovered.append(combined[0])
    for (n, proto), signals in groups.items():
        first = signals[0]
        if first.kind not in WEAK:
            continue
        latest_broad = broad[n][0] if broad[n] else None
        # A more recent success for an untyped mock is conservative evidence against reviving the old gap.
        if latest_broad and latest_broad.time > first.time and latest_broad.kind in CLEAR:
            continue
        weak_nums.add(n)
        uncovered.append(first)
        pool = [p for p in index.get((n, proto), []) if not
                (seen & {p["ref"], p["pid"], p.get("img"), (p.get("q") or "").strip()})]
        if not pool:
            continue
        label = next((p["name"] for p in TASK_MAPS[n]["protos"] if p["id"] == proto), None)
        if not label:
            continue
        reason = _reason(first, label)
        if latest_broad and latest_broad.time > first.time:
            origin = "Ориентир из диагностики" if first.source == "diagnostic" else "Ориентир из домашней работы"
            reason = f"Последняя работа: №{n}, тип не указан. {origin} {first.time[0]:%d.%m.%Y}: {reason} Сверьте тип."
        counts = Counter(s.kind in WEAK for s in signals)
        if len(signals) > 1:
            reason += f" По этому типу трудности в {counts[True]} из {len(signals)} попыток."
        # Repeated setbacks come first; within a tier prefer recent, verified observations.
        priority = (min(counts[True], 3), not (first.note or first.kind == "dont_know"), first.time, -n)
        choices.append((priority, [Option(p["ref"], n, proto, label, reason, first.review, counts[True],
                               counts[False], first.kind, bool(first.note or first.kind == "dont_know"),
                               bool(p.get("img")), first.source) for p in pool[:OPTIONS_PER_TOPIC]]))
    evidence["weak_numbers"] = sorted(weak_nums)
    choices.sort(key=lambda c: c[0], reverse=True)
    topics = [options for _, options in choices[:TOPICS_LIMIT]]
    options = [opt for group in topics for opt in group]
    reason = "Нет подтверждённой темы для отработки. Выберите задание вручную."
    if not observations:
        reason = "Нет результатов для подбора. Выберите вручную или дождитесь первой завершённой работы."
    primary = max(uncovered, key=lambda s:s.time) if uncovered else None
    if primary:
        reason = f"№{primary.n}: {analytics.KIND[primary.kind]}. Нет подтверждённого типа с новой задачей в банке. Выберите вручную."
    row = {"source":"manual", "n": primary.n if primary else None, "refs":[], "reason":reason,
           "review":primary.review if primary else "", "evidence":evidence}
    if options:
        picks = [topics[0][0], topics[1][0]] if len(topics) > 1 else topics[0][:2]
        row = apply_picks(row,picks,"history")
    return row, options


def apply_picks(row, picks, source):
    return {**row, "source":source, "n":picks[0].n, "refs":[p.ref for p in picks],
            "reason":" ".join(dict.fromkeys(p.reason for p in picks)), "review":picks[0].review}


def ai_available():
    return settings.personal_work_ai_enabled and settings.llm_ready


def model_payload(options):
    # Only public taxonomy and anonymous categorical aggregates leave this process.
    # No identifiers (including bank refs), conditions, raw answers, comments, photos or timestamps.
    return {"options":[{"id":i, "number":p.n, "topic":p.topic, "difficulty_observations":p.weak,
                         "successful_observations":p.success, "latest_evidence":p.kind, "source":p.source,
                         "self_reported":p.self_reported, "has_illustration":p.picture}
                        for i,p in enumerate(options,1)]}


async def model_call(payload):
    async with AsyncOpenAI(base_url=settings.llm_base_url, api_key=settings.llm_api_key,
                          timeout=10.0, max_retries=0) as client:
        r = await client.chat.completions.create(model=settings.llm_model, max_tokens=60, temperature=0,
            messages=[{"role":"system","content": "Подбери 1–2 задания профильного ЕГЭ для закрепления тем по "
                 "обезличенной статистике. Учитывай повторность затруднений, успехи и источник наблюдения; "
                 "самооценка не равна проверенной ошибке. Выбери только id вариантов из options. "
                 'Строго JSON: {"picks":[1,2]}, без пояснений и других полей.'},
                {"role":"user","content":json.dumps(payload,ensure_ascii=False)}])
        return r.choices[0].message.content or ""


def decode(raw,options):
    if not isinstance(raw,str) or len(raw)>1000:
        raise ValueError("invalid shape")
    j=json.loads(raw)
    if not isinstance(j,dict) or set(j)!={"picks"} or not isinstance(j["picks"],list):
        raise ValueError("invalid shape")
    ids=j["picks"]
    if not 1<=len(ids)<=2 or not all(type(i) is int and 1<=i<=len(options) for i in ids) or len(ids)!=len(set(ids)):
        raise ValueError("invalid choice")
    return [options[i-1] for i in ids]


async def refine(row,options):
    if not options:
        return row, "Нет подтверждённых данных или подходящих задач для ИИ-подбора."
    if not ai_available():
        return row, "ИИ не подключён. Показан подбор по успеваемости без модели."
    if GATE.locked():
        return row, "Модель занята. Показан подбор по успеваемости."
    async with GATE:
        try:
            picks = decode(await asyncio.wait_for(model_call(model_payload(options)),timeout=12),options)
        except Exception:
            return row, "ИИ не вернул допустимый выбор. Сохранён подбор по успеваемости."
    return apply_picks(row,picks,"ai"), "ИИ выбрал задания из банка по результатам ученика. Проверьте перед выдачей."
