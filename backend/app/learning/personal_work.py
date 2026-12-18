"""Deterministic homework drafts. Never infer a cause from a score alone."""
from __future__ import annotations

from collections import Counter, defaultdict

from app.learning import analytics, diag_types
from app.learning.taskmaps import TASK_MAPS


def catalog(problems: list[dict]) -> dict[str, dict]:
    return {p["ref"]: p for p in problems if p.get("exam", "prof") == "prof"
            and p.get("task") in range(1, 20) and (p.get("q") or p.get("img"))
            and (p["task"] > 12 or (p.get("a") is not None and str(p["a"]).strip()))}


def map_index(bank: dict[str, dict]) -> list[dict]:
    """The same number/prototype IDs as the task map; counts refer to the unpaginated issue catalogue."""
    counts = Counter((p["task"], p["proto"]) for p in bank.values())
    return [{"n": n, "name": m["name"], "protos": [
        {"id": p["id"], "name": p["name"], "count": counts[n, p["id"]]} for p in m["protos"]
    ]} for n, m in sorted(TASK_MAPS.items())]


def public(p: dict) -> dict:
    return {"ref": p["ref"], "n": p["task"], "proto": p["proto"], "topic": p["proto_name"],
            "q": p["q"], "img": p.get("img"), "src": p.get("src", "")}


def propose(items: list[dict], answers: dict, bank: dict[str, dict], seen: set[str]) -> dict:
    """Choose one evidenced weak type, not unchosen types or a diagnosis from a wrong number."""
    index = defaultdict(list)
    for problem in bank.values():
        index[problem["task"], problem["proto"]].append(problem)
    choices, attempts = [], []
    for it in items:
        n = it.get("n")
        if n not in range(1, 20):
            continue
        kind, note, pts, mx = analytics.item_kind(it, answers)
        if kind not in {"method", "slip", "wrong", "part", "zero", "dont_know"}:
            continue
        ch = diag_types.chosen(it, answers) if it.get("choices") else it
        proto = (ch or {}).get("proto")
        if not proto and n <= 12 and it["id"].startswith("p"):
            tail = it["id"].partition("_")[2]
            if tail.isdigit():
                proto = TASK_MAPS[n]["diag"].get(int(tail))
        reason = f"№{n}: {analytics.KIND[kind]}"
        if kind in {"zero", "part"}:
            reason += f" ({pts:g} из {mx:g})"
        if note == "самооценка":
            reason += ", самооценка"
        label = next((p["name"] for p in TASK_MAPS[n]["protos"] if p["id"] == proto), None)
        if label:
            reason += f". Тип: {label}"
        work = (answers.get("_work") or {}).get(it["id"]) or {}
        result = (work.get("result") or {}) if work.get("status") == "done" else {}
        comments = result.get("errors") or []
        review = "; ".join(str(c) for c in comments[:2]) if isinstance(comments, list) else ""
        review = (review or str(result.get("comment") or "")).strip()[:300]
        row = {"n": n, "reason": reason, "review": review, "refs": []}
        attempts.append(row)
        if not ch or not label:
            continue
        pool = [p for p in index[n, proto] if p["pid"] not in seen and p["ref"] not in seen and p["ref"] != ch.get("ref")
                and not (ch.get("img") and p.get("img") == ch["img"])
                and not (ch.get("q") and p["q"].strip() == ch["q"].strip())]
        if pool:
            priority = {"method": 0, "zero": 1, "part": 2, "slip": 3, "wrong": 4, "dont_know": 5}[kind]
            choices.append(((priority, -len(pool), n), {**row, "reason": reason + ". Подобраны задачи того же типа.",
                                                         "refs": [p["ref"] for p in pool[:2]]}))
    if choices:
        return min(choices, key=lambda pair: pair[0])[1]
    if attempts:
        row = attempts[0]
        return {**row, "reason": row["reason"] + ". Нет однозначной пары «тип → новая задача». Выберите вручную."}
    return {"n": None, "reason": "Нет подтверждённой темы для отработки. Выберите вручную или пропустите.", "review": "", "refs": []}
