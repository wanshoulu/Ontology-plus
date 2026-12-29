# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Stdlib-only pure functions for the two-arm evaluation.

Everything in this module is side-effect free so it can be unit-tested in
any environment (no psycopg / requests / yaml imports). The runner
(:mod:`evals.harness`) and the capture tool (:mod:`evals.capture`) do all
I/O and call into here.
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Iterable, Sequence

__all__ = [
    "GROUNDING_FLAG_KEY",
    "arm_upsert_sql",
    "compare_results",
    "error_message",
    "extract_answer_text",
    "gold_is_ordered",
    "is_done",
    "leak_check",
    "norm_rows",
    "norm_scalar",
    "parse_sse",
    "result_answer",
    "sql_statements",
    "summarize",
    "tables_in_sql",
]

#: The runtime flag that switches the retrieval stack between arms.
#: Arm A (schema-only) = ``"false"``, arm B (ontology-grounded, the
#: product default) = ``"true"``.
GROUNDING_FLAG_KEY = "ontology_grounding_enabled"

ARM_VALUES = {"A": "false", "B": "true"}


# --------------------------------------------------------------------------
# SSE wire format
# --------------------------------------------------------------------------

def parse_sse(body: str) -> list[dict[str, Any]]:
    """Parse a ``text/event-stream`` body into a list of event dicts.

    Only ``data:`` lines are consumed (the backend sends no other fields);
    ``[DONE]`` becomes ``{"__done__": True}`` and unparseable payloads
    become ``{"__raw__": <text>}`` so the caller can still inspect them.
    """
    events: list[dict[str, Any]] = []
    for line in body.splitlines():
        line = line.strip()
        if not line.startswith("data:"):
            continue
        payload = line[len("data:") :].strip()
        if payload == "[DONE]":
            events.append({"__done__": True})
            continue
        try:
            event = json.loads(payload)
        except json.JSONDecodeError:
            events.append({"__raw__": payload})
            continue
        if isinstance(event, dict):
            events.append(event)
    return events


def is_done(events: Iterable[dict[str, Any]]) -> bool:
    return any(event.get("__done__") for event in events)


def sql_statements(events: Iterable[dict[str, Any]]) -> list[str]:
    """Every ``type == "sql"`` event's statement, in emission order."""
    out: list[str] = []
    for event in events:
        if event.get("type") == "sql":
            statement = event.get("sql")
            if isinstance(statement, str) and statement.strip():
                out.append(statement)
    return out


def result_answer(events: Iterable[dict[str, Any]]) -> dict[str, Any] | None:
    """The ``answer`` mapping of the first ``type == "result"`` event."""
    for event in events:
        if event.get("type") == "result":
            answer = event.get("answer")
            if isinstance(answer, dict):
                return answer
            return {"raw": answer}
    return None


def error_message(events: Iterable[dict[str, Any]]) -> str | None:
    """The message of the first ``type == "error"`` event, if any."""
    for event in events:
        if event.get("type") == "error":
            message = event.get("message") or event.get("error")
            return str(message) if message is not None else "unknown error"
    return None


_ANSWER_TEXT_KEYS = ("text", "answer", "response", "message", "content")


def extract_answer_text(answer: dict[str, Any] | None) -> str:
    """Best-effort natural-language answer text out of a result event.

    Falls back to the compact JSON dump so fact-containment checks still
    see any values the backend embedded anywhere in the payload.
    """
    if not answer:
        return ""
    for key in _ANSWER_TEXT_KEYS:
        value = answer.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return json.dumps(answer, ensure_ascii=False, default=str)


# --------------------------------------------------------------------------
# Deterministic result comparison
# --------------------------------------------------------------------------

_ORDER_BY_RE = re.compile(r"\border\s+by\b", re.IGNORECASE)


def gold_is_ordered(gold_sql: str) -> bool:
    """Whether the gold query's row order is semantically meaningful.

    A gold ``ORDER BY`` means the agent answer must match order-wise;
    otherwise comparison is a multiset (bag) comparison.
    """
    return bool(_ORDER_BY_RE.search(gold_sql or ""))


def norm_scalar(value: Any) -> Any:
    """Normalise one cell so gold and agent rows compare across drivers.

    * ``Decimal`` → float rounded to 6 places (money columns are numeric).
    * ``float`` → rounded to 6 places (kills representation noise).
    * ``date``/``datetime`` → ISO strings.
    * everything else passes through (``None``, ``bool``, ``int``, ``str``).
    """
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return round(value, 6)
    if isinstance(value, Decimal):
        return round(float(value), 6)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def norm_rows(rows: Iterable[Sequence[Any]]) -> list[tuple[Any, ...]]:
    return [tuple(norm_scalar(cell) for cell in row) for row in rows]


def _sort_key(row: tuple[Any, ...]) -> str:
    return repr(row)


def compare_results(
    gold_rows: Iterable[Sequence[Any]],
    agent_rows: Iterable[Sequence[Any]],
    *,
    ordered: bool,
) -> bool:
    """Deterministic gold-vs-agent result-set comparison.

    Scoring decision (2026-12, M1): **strict positional match** — the agent
    frame must have exactly the gold's columns, in the gold's order, with
    equal normalised values. Extra columns, missing columns and permuted
    columns all fail. Rationale: in enterprise BI the dominant silent failure
    is scope drift — Genie's TPC-H baseline lost 5/5 graded questions to
    "returned columns nobody asked for", and our gold SQL is hand-written to
    a minimal column set, so strictness is achievable. This aligns with the
    Genie Chat grading rules (extra column = Bad) and deliberately rejects
    the Spider 2.0-Lite leniency ("required-column containment, extra
    columns not penalised"): the two conventions give different scores and
    point tuning in different directions, so the choice is made once, here.
    Column *names* are never compared (aliases differ harmlessly); cells are
    compared after :func:`norm_scalar` (Decimal/float rounded to 6 places,
    dates to ISO). When *ordered* is False rows compare as a multiset.

    If strictness is ever found to false-fail correct answers, the remedy is
    a diagnostic *second* metric (required-column containment), never
    loosening this one — the gate stays strict.
    """
    gold = norm_rows(gold_rows)
    agent = norm_rows(agent_rows)
    if ordered:
        return gold == agent
    return sorted(gold, key=_sort_key) == sorted(agent, key=_sort_key)


# --------------------------------------------------------------------------
# Structural check: require_tables via sqlglot (lazy import)
# --------------------------------------------------------------------------

def tables_in_sql(sql: str) -> set[str]:
    """Lowercased ``schema.table`` names referenced by *sql*.

    Uses sqlglot when importable (it is a core dependency of the backend
    image); falls back to a conservative regex so the harness still runs in
    minimal environments. Unqualified names are kept as-is.
    """
    try:
        import sqlglot
        from sqlglot import exp as sqlglot_exp
    except ImportError:  # pragma: no cover - fallback for minimal envs
        return _regex_tables(sql)
    names: set[str] = set()
    try:
        parsed = sqlglot.parse(sql, read="postgres")
    except Exception:  # noqa: BLE001 - malformed agent SQL must not crash
        return _regex_tables(sql)
    for statement in parsed:
        if statement is None:
            continue
        for table in statement.find_all(sqlglot_exp.Table):
            schema = table.args.get("db")
            name = table.name
            if not name:
                continue
            qualified = f"{schema.name}.{name}" if schema is not None else name
            names.add(qualified.lower())
    return names


_FROM_JOIN_RE = re.compile(
    r"\b(?:from|join)\s+([a-z_][\w.]*)", re.IGNORECASE
)


def _regex_tables(sql: str) -> set[str]:
    return {match.group(1).lower() for match in _FROM_JOIN_RE.finditer(sql or "")}


def required_tables_hit(agent_sql: str, required: Sequence[str]) -> bool:
    """Every entry of *required* (``schema.table``) appears in *agent_sql*.

    Matching is case-insensitive and schema-qualified names also match a
    bare table reference when the schema is the only one carrying that
    table name is *not* assumed — both forms must literally appear.
    """
    if not required:
        return True
    found = tables_in_sql(agent_sql)
    for want in required:
        if want.lower() not in found:
            return False
    return True


# --------------------------------------------------------------------------
# Fact containment
# --------------------------------------------------------------------------

def facts_present(answer_text: str, facts: Sequence[str]) -> list[str]:
    """Return the facts that are *missing* from the answer text.

    Comparison is substring-based and case-insensitive; numeric facts also
    match with thousands separators stripped (agents like ``66,300``).
    """
    haystack = (answer_text or "").lower().replace(",", "")
    missing: list[str] = []
    for fact in facts:
        needle = str(fact).lower().replace(",", "")
        if needle and needle not in haystack:
            missing.append(str(fact))
    return missing


# --------------------------------------------------------------------------
# Arm switching SQL (executed by the harness against the app DB)
# --------------------------------------------------------------------------

def arm_upsert_sql() -> str:
    """Idempotent flag upsert; ``%s`` is the arm value ('true'/'false').

    ``frontend.configurations`` has ``key`` as primary key (Prisma
    ``Configuration`` model), so ON CONFLICT (key) is the whole contract.
    ``is_flag_enabled`` re-reads the row per call — no backend restart.
    """
    return (
        "INSERT INTO frontend.configurations (key, value, updated_at) "
        "VALUES (%s, %s, now()) "
        "ON CONFLICT (key) DO UPDATE "
        "SET value = EXCLUDED.value, updated_at = now()"
    )


def arm_read_sql() -> str:
    return "SELECT value FROM frontend.configurations WHERE key = %s"


# --------------------------------------------------------------------------
# Reporting
# --------------------------------------------------------------------------

def summarize(results: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Aggregate per-question result dicts into arm/category scorecards."""
    by_arm: dict[str, dict[str, Any]] = {}
    by_arm_category: dict[str, dict[str, dict[str, int]]] = {}
    for record in results:
        arm = record.get("arm", "?")
        bucket = by_arm.setdefault(
            arm,
            {
                "n": 0,
                "exec_ok": 0,
                "exec_fail": 0,
                "error": 0,
                "timeout": 0,
                "tables_ok": 0,
                "tables_checked": 0,
                "facts_ok": 0,
                "facts_checked": 0,
                "audit_ok": 0,
                "audit_checked": 0,
                "latency_sum": 0.0,
                "latency_n": 0,
            },
        )
        bucket["n"] += 1
        status = record.get("status")
        if status == "timeout":
            bucket["timeout"] += 1
        elif status == "error":
            bucket["error"] += 1
        elif record.get("exec_match") is True:
            bucket["exec_ok"] += 1
        elif record.get("exec_match") is False:
            bucket["exec_fail"] += 1
        latency = record.get("elapsed")
        if isinstance(latency, (int, float)) and status != "timeout":
            bucket["latency_sum"] += float(latency)
            bucket["latency_n"] += 1
        if record.get("tables_checked"):
            bucket["tables_checked"] += 1
            if record.get("tables_ok"):
                bucket["tables_ok"] += 1
        if record.get("facts_checked"):
            bucket["facts_checked"] += 1
            if not record.get("facts_missing"):
                bucket["facts_ok"] += 1
        if record.get("audit_checked"):
            bucket["audit_checked"] += 1
            if record.get("audit_ok"):
                bucket["audit_ok"] += 1
        category = record.get("category", "?")
        cat_bucket = by_arm_category.setdefault(arm, {}).setdefault(
            category, {"n": 0, "exec_ok": 0}
        )
        cat_bucket["n"] += 1
        if record.get("exec_match") is True:
            cat_bucket["exec_ok"] += 1
    for bucket in by_arm.values():
        n = bucket["latency_n"]
        bucket["latency_avg"] = round(bucket["latency_sum"] / n, 1) if n else None
        bucket.pop("latency_sum", None)
        bucket.pop("latency_n", None)
        answered = bucket["exec_ok"] + bucket["exec_fail"]
        bucket["exec_accuracy"] = (
            round(bucket["exec_ok"] / answered, 3) if answered else None
        )
    return {"by_arm": by_arm, "by_arm_category": by_arm_category}


def divergence_table(results: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Per-question side-by-side rows: where the two arms disagree.

    ``results`` must carry ``question_id``/``arm``/``exec_match``. Returns
    one row per question with both arms' outcomes, flagged ``divergent``
    when they differ.
    """
    by_question: dict[str, dict[str, Any]] = {}
    for record in results:
        row = by_question.setdefault(
            record.get("question_id", "?"),
            {"question_id": record.get("question_id", "?"),
             "category": record.get("category", "?"),
             "question": record.get("question", "")},
        )
        arm = record.get("arm", "?")
        row[arm] = record.get("exec_match")
        row[f"{arm}_status"] = record.get("status")
    rows = list(by_question.values())
    for row in rows:
        row["divergent"] = row.get("A") != row.get("B")
    rows.sort(key=lambda r: (not r["divergent"], r["question_id"]))
    return rows


def render_markdown_report(
    meta: dict[str, Any],
    results: Sequence[dict[str, Any]],
) -> str:
    """Human-readable comparison report (the P1-1 deliverable)."""
    summary = summarize(results)
    lines: list[str] = []
    lines.append("# P1-1 双臂 NL2SQL 评测报告")
    lines.append("")
    lines.append(f"- 数据集: `{meta.get('dataset', '?')}`")
    lines.append(f"- 后端: `{meta.get('base_url', '?')}`")
    lines.append(f"- 时间: {meta.get('started_at', '?')} → {meta.get('finished_at', '?')}")
    lines.append(
        f"- 模型: {meta.get('model', '?')}（A 臂 = schema-only，"
        "B 臂 = 本体接地）"
    )
    lines.append("")
    lines.append("## 总分")
    lines.append("")
    lines.append("| 臂 | 题数 | 执行匹配 | 匹配率 | 错误 | 超时 | 表结构校验 | 事实包含 | 审计落库 | 平均时延(s) |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|")
    for arm in sorted(summary["by_arm"]):
        b = summary["by_arm"][arm]
        acc = "—" if b["exec_accuracy"] is None else f"{b['exec_accuracy']:.1%}"
        lines.append(
            f"| {arm} | {b['n']} | {b['exec_ok']} | {acc} | {b['error']} "
            f"| {b['timeout']} | {b['tables_ok']}/{b['tables_checked']} "
            f"| {b['facts_ok']}/{b['facts_checked']} "
            f"| {b['audit_ok']}/{b['audit_checked']} "
            f"| {b['latency_avg'] if b['latency_avg'] is not None else '—'} |"
        )
    lines.append("")
    lines.append("## 分类得分（执行匹配 / 题数）")
    lines.append("")
    categories = sorted(
        {c for per_cat in summary["by_arm_category"].values() for c in per_cat}
    )
    arms = sorted(summary["by_arm_category"])
    lines.append("| category | " + " | ".join(arms) + " |")
    lines.append("|---" * (len(arms) + 1) + "|")
    for category in categories:
        cells = []
        for arm in arms:
            cell = summary["by_arm_category"].get(arm, {}).get(category)
            cells.append(f"{cell['exec_ok']}/{cell['n']}" if cell else "—")
        lines.append(f"| {category} | " + " | ".join(cells) + " |")
    lines.append("")
    lines.append("## 双臂分歧明细")
    lines.append("")
    lines.append("| 题号 | 分类 | A | B | 分歧 |")
    lines.append("|---|---|---|---|---|")
    for row in divergence_table(results):
        lines.append(
            f"| {row['question_id']} | {row['category']} "
            f"| {_mark(row.get('A'))} | {_mark(row.get('B'))} "
            f"| {'⚡' if row['divergent'] else ''} |"
        )
    lines.append("")
    lines.append("## 逐题详情")
    for record in results:
        lines.append("")
        lines.append(
            f"### [{record.get('arm')}] {record.get('question_id')} "
            f"— {record.get('status', '?')}"
        )
        lines.append(f"- 问题: {record.get('question', '')}")
        lines.append(f"- 执行匹配: {_mark(record.get('exec_match'))}"
                     f"（时延 {record.get('elapsed', '?')}s）")
        if record.get("facts_checked"):
            missing = record.get("facts_missing") or []
            lines.append(
                "- 事实包含: " + ("通过" if not missing else f"缺失 {missing}")
            )
        if record.get("tables_checked"):
            lines.append(
                f"- 表结构校验: {'通过' if record.get('tables_ok') else '未通过'}"
            )
        if record.get("audit_checked"):
            lines.append(
                f"- 审计落库: {'通过' if record.get('audit_ok') else '未通过'}"
            )
        agent_sql = record.get("agent_sql")
        if agent_sql:
            lines.append("- 系统 SQL:")
            lines.append("```sql")
            lines.append(agent_sql.strip())
            lines.append("```")
        if record.get("error_detail"):
            lines.append(f"- 错误: `{record['error_detail']}`")
        gold_sql = record.get("gold_sql")
        if gold_sql:
            lines.append("- gold SQL:")
            lines.append("```sql")
            lines.append(gold_sql.strip())
            lines.append("```")
    lines.append("")
    return "\n".join(lines)


def _mark(value: Any) -> str:
    if value is True:
        return "✅"
    if value is False:
        return "❌"
    return "—"


# --------------------------------------------------------------------------
# Verified-query leak guard
# --------------------------------------------------------------------------

#: Punctuation that carries no matching signal in either language.
_LEAK_STRIP = re.compile(r"[\s？?。．.!！，,、；;：:“”\"'‘’（）()\[\]【】]+")


def _leak_norm(text: str) -> str:
    return _LEAK_STRIP.sub("", (text or "").lower())


def leak_check(
    questions: Iterable[str],
    analyses: Iterable[dict[str, Any]],
) -> list[dict[str, str]]:
    """Golden questions must not already exist as saved analyses.

    ``analyses`` rows are ``{"name": ..., "description": ...}`` (the fields
    the semantic index embeds). A violation is any analysis whose normalized
    name or description contains a normalized golden question — or vice
    versa: substring containment in both directions, so a saved query whose
    description merely *embeds* the eval question also counts. Such an
    analysis would be recalled for that question almost verbatim and the
    run would measure copy-paste instead of the grounding arm.

    Returns a list of ``{"question", "analysis", "field"}`` violations;
    empty means the eval set is clean.
    """
    violations: list[dict[str, str]] = []
    haystacks: list[tuple[str, str, str]] = []
    for row in analyses:
        ident = str(row.get("name") or "")
        for field in ("name", "description"):
            norm = _leak_norm(str(row.get(field) or ""))
            if norm:
                haystacks.append((ident or norm, field, norm))
    for question in questions:
        qnorm = _leak_norm(question)
        if not qnorm:
            continue
        for ident, field, norm in haystacks:
            if qnorm in norm or norm in qnorm:
                violations.append(
                    {"question": question, "analysis": ident, "field": field}
                )
    return violations
