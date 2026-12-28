# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Two-arm NL2SQL evaluation runner (P1-1).

Runs the golden question set against the *deployed* backend twice — arm A
with ``ontology_grounding_enabled=false`` (schema-only retrieval) and arm B
with ``true`` (ontology-grounded, the product default) — and scores every
answer with a deterministic execution-match verifier plus structural,
fact-containment and audit-trail checks. No LLM judge is involved.

Designed to run *inside the backend container* (repo imports, psycopg and
the gateway secret are all present there)::

    python -m evals.harness --selftest          # infra check, no LLM calls
    python -m evals.harness --arm both          # full A/B run
    python -m evals.harness --arm B --only zh-001,zh-002

The flag flip is a runtime configuration upsert
(``frontend.configurations``); ``is_flag_enabled`` re-reads per call, so no
restart is needed between arms. The harness restores arm B (the product
default) on exit, including on failure.

Results: ``--out results.json`` (raw per-question records + summary) and
``--report report.md`` (the human-readable comparison, the P1-1
deliverable).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import protocol
from .capture import DEFAULT_GOLDEN, DEFAULT_OUT

DEFAULT_BASE_URL = "http://127.0.0.1:3001"
DEFAULT_TARGET_DB = "wideworldimporters"
CHAT_PATH = "/api/chat/completions"
#: Seeded admin account on the evaluation server.
DEFAULT_USER_ID = "b55310da-96ed-4558-82f4-1e5381703142"
#: Where evals/stub/sitecustomize.py expects the scripted tool call. The
#: harness must run inside the backend container to share this path.
STUB_FILE = Path(os.environ.get("CHAT_STUB_TOOL_FILE", "/tmp/chat_stub_tool.json"))


# --------------------------------------------------------------------------
# Connections
# --------------------------------------------------------------------------


def _app_conninfo() -> str:
    from auto_ontology.infra.postgres import get_postgres_connection_string

    return get_postgres_connection_string()


def _connect_app():
    import psycopg

    return psycopg.connect(_app_conninfo())


def _connect_wwi(dbname: str):
    import psycopg

    host = os.environ["POSTGRES_HOST"]
    port = os.environ.get("POSTGRES_PORT", "5432")
    user = os.environ["POSTGRES_USER"]
    password = os.environ["POSTGRES_PASSWORD"]
    return psycopg.connect(
        host=host, port=port, user=user, password=password, dbname=dbname
    )


# --------------------------------------------------------------------------
# Arm switching
# --------------------------------------------------------------------------


def set_arm(arm: str) -> None:
    value = protocol.ARM_VALUES[arm]
    with _connect_app() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                protocol.arm_upsert_sql(), (protocol.GROUNDING_FLAG_KEY, value)
            )
        conn.commit()
    actual = get_arm()
    if actual != value:
        raise RuntimeError(f"arm flip failed: wrote {value!r}, read back {actual!r}")
    print(f"[arm {arm}] {protocol.GROUNDING_FLAG_KEY}={value}", file=sys.stderr)


def get_arm() -> str | None:
    with _connect_app() as conn:
        with conn.cursor() as cursor:
            cursor.execute(protocol.arm_read_sql(), (protocol.GROUNDING_FLAG_KEY,))
            row = cursor.fetchone()
    return row[0] if row else None


# --------------------------------------------------------------------------
# Asking the deployed system
# --------------------------------------------------------------------------


def _gateway_headers(user_id: str) -> dict[str, str]:
    from auto_ontology.infra.gateway_auth import (
        INTERNAL_USER_HEADER,
        gateway_headers,
    )

    # gateway_headers() only mints the HMAC token (the v2 token binds
    # user_id, but the id itself travels in its own header — exactly what
    # frontend/lib/internalIdentity.ts adds on the Next.js hop). Compose
    # both so resolve_internal_user sees the identity.
    return {INTERNAL_USER_HEADER: user_id, **gateway_headers(user_id)}


def ask(
    base_url: str,
    question: str,
    target_db: str,
    user_id: str,
    timeout: float,
) -> dict[str, Any]:
    """One stateless chat-completions call; returns parsed SSE outcome."""
    import requests

    headers = _gateway_headers(user_id)
    headers["content-type"] = "application/json"
    started = time.monotonic()
    try:
        response = requests.post(
            base_url.rstrip("/") + CHAT_PATH,
            json={"question": question, "target_db": target_db},
            headers=headers,
            timeout=timeout,
        )
    except requests.Timeout:
        return {
            "status": "timeout",
            "elapsed": round(time.monotonic() - started, 1),
            "events": [],
            "http": None,
        }
    except requests.RequestException as error:
        return {
            "status": "error",
            "elapsed": round(time.monotonic() - started, 1),
            "events": [],
            "http": None,
            "error_detail": f"{type(error).__name__}: {error}",
        }
    elapsed = round(time.monotonic() - started, 1)
    events = protocol.parse_sse(response.text) if response.ok else []
    outcome: dict[str, Any] = {
        "status": "ok" if response.ok else "error",
        "elapsed": elapsed,
        "http": response.status_code,
        "events": events,
    }
    if not response.ok:
        outcome["error_detail"] = response.text[:400]
    return outcome


def agent_sql_from(outcome: dict[str, Any]) -> str | None:
    """The final SQL the agent answered with.

    Preference order: ``result`` event's ``answer.sql`` → last ``sql`` SSE
    event (the agent emits candidate queries as it validates them; the last
    one is the answer query).
    """
    answer = protocol.result_answer(outcome.get("events") or [])
    if isinstance(answer, dict):
        # The deployed result event carries the final SQL in `sql_code`
        # (observed on the live SSE stream); accept `sql` as an alias.
        sql = answer.get("sql_code") or answer.get("sql")
        if isinstance(sql, str) and sql.strip():
            return sql
    statements = protocol.sql_statements(outcome.get("events") or [])
    return statements[-1] if statements else None


# --------------------------------------------------------------------------
# Verification
# --------------------------------------------------------------------------


def _run_sql(conn, sql: str) -> tuple[list[str], list[tuple[Any, ...]]]:
    with conn.cursor() as cursor:
        cursor.execute(sql)
        columns = [d.name for d in cursor.description or ()]
        rows = cursor.fetchall()
    return columns, rows


def verify_question(
    wwi_conn,
    question: dict[str, Any],
    expected: dict[str, Any] | None,
    agent_sql: str | None,
) -> dict[str, Any]:
    """Deterministic verification of one answered question."""
    result: dict[str, Any] = {}
    gold_sql = question["gold_sql"]

    # Gold rows: sidecar if captured, else execute live.
    if expected and expected.get("results") is not None:
        gold_rows = [tuple(row) for row in expected["results"]]
        result["gold_source"] = "sidecar"
    else:
        try:
            _, gold_raw = _run_sql(wwi_conn, gold_sql)
            gold_rows = protocol.norm_rows(gold_raw)
            result["gold_source"] = "live"
        except Exception as error:  # noqa: BLE001
            wwi_conn.rollback()
            result["exec_match"] = None
            result["error_detail"] = f"gold sql failed: {error}"
            return result

    if not agent_sql:
        result["exec_match"] = False
        result["error_detail"] = "no sql emitted by the agent"
        return result

    try:
        _, agent_raw = _run_sql(wwi_conn, agent_sql)
    except Exception as error:  # noqa: BLE001 - agent SQL may be invalid
        wwi_conn.rollback()
        result["exec_match"] = False
        result["error_detail"] = f"agent sql failed: {error}"
        return result

    ordered = protocol.gold_is_ordered(gold_sql)
    result["exec_match"] = protocol.compare_results(
        gold_rows, agent_raw, ordered=ordered
    )
    result["gold_rows_n"] = len(gold_rows)
    result["agent_rows_n"] = len(agent_raw)
    result["ordered"] = ordered

    required = question.get("require_tables") or []
    if required:
        result["tables_checked"] = True
        result["tables_ok"] = protocol.required_tables_hit(agent_sql, required)
    return result


def check_audit(
    app_conn,
    user_id: str,
    question_text: str,
    expected_db: str = DEFAULT_TARGET_DB,
) -> dict[str, Any]:
    """P0-1 audit trail: the stateless analytics row for this question."""
    sql = (
        "SELECT status, target_db, sql IS NOT NULL, duration_ms "
        "FROM frontend.conversation_analytics "
        "WHERE user_id = %s AND question = %s "
        "ORDER BY question_timestamp DESC LIMIT 1"
    )
    with app_conn.cursor() as cursor:
        cursor.execute(sql, (user_id, question_text))
        row = cursor.fetchone()
    if row is None:
        return {
            "audit_checked": True,
            "audit_ok": False,
            "audit_detail": "no analytics row",
        }
    status, target_db, has_sql, duration = row
    ok = status == "ok" and bool(has_sql) and target_db == expected_db
    return {
        "audit_checked": True,
        "audit_ok": ok,
        "audit_detail": {
            "status": status,
            "target_db": target_db,
            "has_sql": has_sql,
            "duration_ms": duration,
        },
    }


# --------------------------------------------------------------------------
# Runner
# --------------------------------------------------------------------------


def _load_questions(
    golden_path: Path, only: set[str] | None
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    import yaml

    data = yaml.safe_load(golden_path.read_text(encoding="utf-8"))
    questions = list(data["questions"])
    if only:
        questions = [q for q in questions if q["id"] in only]
        missing = only - {q["id"] for q in questions}
        if missing:
            raise SystemExit(f"unknown question ids: {sorted(missing)}")
    return questions, data


def _load_expectations(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    payload = json.loads(path.read_text(encoding="utf-8"))
    return payload.get("questions", {})


def run_arm(
    arm: str,
    questions: list[dict[str, Any]],
    expectations: dict[str, Any],
    *,
    base_url: str,
    user_id: str,
    target_db: str,
    timeout: float,
    skip_audit: bool,
    include_paraphrases: bool,
) -> list[dict[str, Any]]:
    set_arm(arm)
    records: list[dict[str, Any]] = []
    wwi_conn = _connect_wwi(target_db)
    app_conn = None if skip_audit else _connect_app()
    try:
        for index, question in enumerate(questions, start=1):
            prompts = [question["question"]]
            if include_paraphrases:
                prompts.extend(question.get("paraphrases") or [])
            for prompt_index, prompt in enumerate(prompts):
                qid = question["id"]
                if prompt_index:
                    qid = f"{qid}#p{prompt_index}"
                print(
                    f"[{arm} {index}/{len(questions)}] {qid}: {prompt}",
                    file=sys.stderr,
                )
                outcome = ask(base_url, prompt, target_db, user_id, timeout)
                answer = protocol.result_answer(outcome.get("events") or [])
                answer_text = protocol.extract_answer_text(answer)
                agent_sql = agent_sql_from(outcome)
                record: dict[str, Any] = {
                    "question_id": qid,
                    "arm": arm,
                    "category": question.get("category"),
                    "question": prompt,
                    "status": outcome["status"],
                    "elapsed": outcome["elapsed"],
                    "http": outcome.get("http"),
                    "agent_sql": agent_sql,
                    "answer_text": answer_text[:800],
                    "gold_sql": question["gold_sql"],
                }
                if outcome.get("error_detail"):
                    record["error_detail"] = outcome["error_detail"]
                if outcome["status"] == "ok":
                    expected = expectations.get(question["id"])
                    record.update(
                        verify_question(wwi_conn, question, expected, agent_sql)
                    )
                    # Fact containment against the natural-language answer.
                    facts = (expected or {}).get("facts") or []
                    if question.get("facts_mode") == "contains" and facts:
                        record["facts_checked"] = True
                        record["facts_missing"] = protocol.facts_present(
                            answer_text, facts
                        )
                    if app_conn is not None:
                        record.update(check_audit(app_conn, user_id, prompt, target_db))
                else:
                    record["exec_match"] = None
                records.append(record)
    finally:
        wwi_conn.close()
        if app_conn is not None:
            app_conn.close()
    return records


def selftest(base_url: str, user_id: str, target_db: str) -> int:
    """Infrastructure check without any LLM call. Exits 0 when all green."""
    import requests

    failures: list[str] = []

    def check(name: str, ok: bool, detail: str = "") -> None:
        print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", file=sys.stderr)
        if not ok:
            failures.append(name)

    # 1. backend health
    try:
        response = requests.get(base_url.rstrip("/") + "/api/health/live", timeout=10)
        check("backend health", response.status_code == 200, str(response.status_code))
    except Exception as error:  # noqa: BLE001
        check("backend health", False, repr(error))

    # 2. gateway headers build (HMAC v2)
    try:
        headers = _gateway_headers(user_id)
        check(
            "gateway headers",
            bool(headers.get("x-auto-ontology-user-id"))
            and any(k.startswith("x-auto-ontology-gateway") for k in headers),
            ",".join(sorted(headers)),
        )
    except Exception as error:  # noqa: BLE001
        check("gateway headers", False, repr(error))

    # 3. arm flip round-trip, restored afterwards
    try:
        before = get_arm()
        set_arm("A")
        set_arm("B")
        set_arm("A")
        after = get_arm()
        check("arm flip", after == "false", f"before={before} after={after}")
        # Always land on B (the product default), regardless of `before`:
        # a stale A left by a crashed run must not survive the selftest.
        # (set_arm commits inside its own `with conn:` block — a commit
        # after the block would hit an already-closed connection.)
        set_arm("B")
    except Exception as error:  # noqa: BLE001
        check("arm flip", False, repr(error))

    # 4. WWI reachable + gold sidecar present
    try:
        conn = _connect_wwi(target_db)
        _, rows = _run_sql(conn, "SELECT count(*) FROM sales.customers")
        conn.close()
        check("wwi db", rows[0][0] > 0, f"customers={rows[0][0]}")
    except Exception as error:  # noqa: BLE001
        check("wwi db", False, repr(error))
    check(
        "expectations sidecar",
        DEFAULT_OUT.exists(),
        str(DEFAULT_OUT),
    )

    # 5. analytics table readable
    try:
        with _connect_app() as conn, conn.cursor() as cursor:
            cursor.execute("SELECT count(*) FROM frontend.conversation_analytics")
            check("analytics table", cursor.fetchone()[0] >= 0)
    except Exception as error:  # noqa: BLE001
        check("analytics table", False, repr(error))

    print(
        f"SELFTEST {'OK' if not failures else 'FAILED: ' + ','.join(failures)}",
        file=sys.stderr,
    )
    return 0 if not failures else 1


def stub_chain(
    base_url: str,
    user_id: str,
    target_db: str,
    timeout: float,
    golden: Path,
    expectations_path: Path,
    only: set[str] | None,
) -> int:
    """Full-chain self-test with zero LLM quota.

    Requires ``evals/stub/sitecustomize.py`` installed in the backend
    container (see README). Scripts the ReAct model into ``submit``-ing each
    question's gold SQL, then runs the ordinary scoring chain — real HTTP +
    gateway auth + SSE parse + execution match + facts + the P0-1 audit row
    — against the live deployment. Exits 0 only when every check passes.
    """
    failures: list[str] = []

    def check(name: str, ok: bool, detail: str = "") -> None:
        print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}", file=sys.stderr)
        if not ok:
            failures.append(name)

    questions, _ = _load_questions(golden, only)
    if not only:
        # One canned question keeps the chain test fast; take the first of
        # whatever golden set is in play rather than a hard-coded WWI id.
        questions = questions[:1]
    expectations = _load_expectations(expectations_path)
    wwi_conn = _connect_wwi(target_db)
    app_conn = _connect_app()
    try:
        for question in questions:
            qid = question["id"]
            gold_sql = question["gold_sql"]
            facts = (expectations.get(qid) or {}).get("facts") or []
            response_text = " ".join(str(fact) for fact in facts) or "Stubbed."
            # The loop refuses a submit whose tables were never retrieved
            # ("Not in view"), so script one exact-name retrieve per table
            # first. Fanout/empty-result refusals fire once per SQL, so a
            # repeated submit pushes through them.
            calls: list[dict[str, Any]] = [
                {"name": "retrieve", "args": {"query": table}}
                for table in sorted(protocol.tables_in_sql(gold_sql))
            ]
            submit_call = {
                "name": "submit",
                "args": {"sql": gold_sql, "response": response_text},
            }
            calls.extend([submit_call, submit_call])
            STUB_FILE.write_text(
                json.dumps({"calls": calls}, ensure_ascii=False),
                encoding="utf-8",
            )
            try:
                outcome = ask(
                    base_url, question["question"], target_db, user_id, timeout
                )
                check(
                    f"{qid} http",
                    outcome["status"] == "ok",
                    f"http={outcome.get('http')} "
                    f"{str(outcome.get('error_detail'))[:140]}",
                )
                if outcome["status"] != "ok":
                    continue
                agent_sql = agent_sql_from(outcome)
                check(f"{qid} sql present", bool(agent_sql), str(agent_sql)[:140])
                verification = verify_question(
                    wwi_conn, question, expectations.get(qid), agent_sql
                )
                check(
                    f"{qid} exec match",
                    verification.get("exec_match") is True,
                    str(verification.get("error_detail"))[:160],
                )
                answer = protocol.result_answer(outcome.get("events") or [])
                answer_text = protocol.extract_answer_text(answer)
                if question.get("facts_mode") == "contains" and facts:
                    missing = protocol.facts_present(answer_text, facts)
                    check(f"{qid} facts", not missing, f"missing={missing}")
                # The analytics row finalizes around stream end; poll briefly.
                audit: dict[str, Any] = {}
                for _ in range(6):
                    audit = check_audit(
                        app_conn, user_id, question["question"], target_db
                    )
                    if audit.get("audit_ok"):
                        break
                    time.sleep(2)
                check(
                    f"{qid} audit",
                    audit.get("audit_ok") is True,
                    str(audit.get("audit_detail"))[:160],
                )
            finally:
                STUB_FILE.unlink(missing_ok=True)
    finally:
        wwi_conn.close()
        app_conn.close()
    print(
        f"STUB-CHAIN {'OK' if not failures else 'FAILED: ' + ','.join(failures)}",
        file=sys.stderr,
    )
    return 0 if not failures else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arm", choices=["A", "B", "both"], default="both")
    parser.add_argument("--only", default=None, help="comma-separated question ids")
    parser.add_argument(
        "--base-url", default=os.environ.get("EVAL_BASE_URL", DEFAULT_BASE_URL)
    )
    parser.add_argument(
        "--user-id", default=os.environ.get("EVAL_USER_ID", DEFAULT_USER_ID)
    )
    parser.add_argument("--target-db", default=DEFAULT_TARGET_DB)
    parser.add_argument("--timeout", type=float, default=300.0)
    parser.add_argument("--golden", type=Path, default=DEFAULT_GOLDEN)
    parser.add_argument("--expectations", type=Path, default=DEFAULT_OUT)
    # /tmp defaults: the container workdir (/app) is not writable by the
    # runtime user, and results are meant to be copied out anyway.
    parser.add_argument("--out", type=Path, default=Path("/tmp/eval-results.json"))
    parser.add_argument("--report", type=Path, default=Path("/tmp/eval-report.md"))
    parser.add_argument("--skip-audit", action="store_true")
    parser.add_argument(
        "--paraphrases",
        action="store_true",
        help="also score every paraphrase as its own question",
    )
    parser.add_argument(
        "--selftest", action="store_true", help="infra check, no LLM calls"
    )
    parser.add_argument(
        "--stub-chain",
        action="store_true",
        help="full-chain scoring test via the scripted-LLM stub, no quota",
    )
    args = parser.parse_args(argv)

    if args.selftest:
        return selftest(args.base_url, args.user_id, args.target_db)
    if args.stub_chain:
        only = set(args.only.split(",")) if args.only else None
        return stub_chain(
            args.base_url,
            args.user_id,
            args.target_db,
            args.timeout,
            args.golden,
            args.expectations,
            only,
        )

    only = set(args.only.split(",")) if args.only else None
    questions, data = _load_questions(args.golden, only)
    expectations = _load_expectations(args.expectations)
    if not expectations:
        print(
            "WARNING: no expectations sidecar — gold SQL will be executed "
            "live and fact-containment checks are skipped. Run "
            "`python -m evals.capture` first for full scoring.",
            file=sys.stderr,
        )

    arms = ["A", "B"] if args.arm == "both" else [args.arm]
    started_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    all_records: list[dict[str, Any]] = []
    try:
        for arm in arms:
            all_records.extend(
                run_arm(
                    arm,
                    questions,
                    expectations,
                    base_url=args.base_url,
                    user_id=args.user_id,
                    target_db=args.target_db,
                    timeout=args.timeout,
                    skip_audit=args.skip_audit,
                    include_paraphrases=args.paraphrases,
                )
            )
    finally:
        # Always leave the deployment on the product default (arm B).
        try:
            set_arm("B")
        except Exception as error:  # noqa: BLE001
            print(f"WARNING: could not restore arm B: {error}", file=sys.stderr)

    finished_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    meta = {
        "dataset": data.get("dataset"),
        "base_url": args.base_url,
        "model": os.environ.get("DEFAULT_MODELS_MODEL", "?"),
        "started_at": started_at,
        "finished_at": finished_at,
        "arms": arms,
        "questions": len(questions),
    }
    summary = protocol.summarize(all_records)
    args.out.write_text(
        json.dumps(
            {"meta": meta, "summary": summary, "results": all_records},
            ensure_ascii=False,
            indent=2,
            default=str,
        )
        + "\n",
        encoding="utf-8",
    )
    args.report.write_text(
        protocol.render_markdown_report(meta, all_records), encoding="utf-8"
    )
    print(json.dumps(summary["by_arm"], ensure_ascii=False, indent=2))
    print(f"\nwrote {args.out} and {args.report}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
