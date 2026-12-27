# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Capture ground-truth expectations for the golden question set.

Executes every ``gold_sql`` in ``evals/golden/wwi_zh.yaml`` against the
live dataset and writes the machine-generated sidecar
``evals/golden/wwi_zh.expected.json``. The YAML stays hand-written (with
its comments); expectations never live in it — the harness merges the
sidecar at run time.

Run inside the backend container (psycopg + POSTGRES_* env present)::

    python -m evals.capture                # all questions
    python -m evals.capture --only agg-001,top-003

The sidecar records, per question id:

* ``columns``  — gold result column names
* ``results``  — normalised rows (protocol.norm_rows, JSON-safe)
* ``facts``    — for ``facts_mode: contains``: the string form of every
  scalar cell of the first row (numbers de-noised, dates ISO). These must
  appear in the agent's natural-language answer.
* ``captured_at`` — ISO timestamp of the capture run
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from . import protocol

GOLDEN_DIR = Path(__file__).parent / "golden"
DEFAULT_GOLDEN = GOLDEN_DIR / "wwi_zh.yaml"
DEFAULT_OUT = GOLDEN_DIR / "wwi_zh.expected.json"


def _fact_string(value: Any) -> str:
    """Canonical string form of a gold cell for containment checks."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        return _strip_zeros(f"{round(value, 6):f}")
    if isinstance(value, Decimal):
        return _strip_zeros(format(value.normalize(), "f"))
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _strip_zeros(text: str) -> str:
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def _connect_wwi(dbname: str | None):
    import psycopg

    dbname = dbname or os.environ.get("EVAL_WWI_DB", "wideworldimporters")
    host = os.environ["POSTGRES_HOST"]
    port = os.environ.get("POSTGRES_PORT", "5432")
    user = os.environ["POSTGRES_USER"]
    password = os.environ["POSTGRES_PASSWORD"]
    return psycopg.connect(
        host=host, port=port, user=user, password=password, dbname=dbname
    )


def capture(
    golden_path: Path = DEFAULT_GOLDEN,
    out_path: Path = DEFAULT_OUT,
    *,
    dbname: str | None = None,
    only: set[str] | None = None,
) -> dict[str, Any]:
    import yaml

    data = yaml.safe_load(golden_path.read_text(encoding="utf-8"))
    questions = data["questions"]
    captured: dict[str, Any] = {}
    failures: list[str] = []
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")

    with _connect_wwi(dbname) as conn:
        for question in questions:
            qid = question["id"]
            if only and qid not in only:
                continue
            gold_sql = question["gold_sql"]
            with conn.cursor() as cursor:
                try:
                    cursor.execute(gold_sql)
                except Exception as error:  # noqa: BLE001 - report per question
                    failures.append(f"{qid}: {error}")
                    conn.rollback()
                    continue
                columns = [d.name for d in cursor.description or ()]
                rows = cursor.fetchall()
            norm = protocol.norm_rows(rows)
            entry: dict[str, Any] = {
                "columns": columns,
                "results": [list(row) for row in norm],
                "captured_at": now,
            }
            if question.get("facts_mode") == "contains" and norm:
                entry["facts"] = [
                    _fact_string(cell) for cell in norm[0] if cell is not None
                ]
            captured[qid] = entry
            print(f"captured {qid}: {len(norm)} rows", file=sys.stderr)

    payload = {
        "version": data.get("version", 1),
        "dataset": data.get("dataset", "wideworldimporters"),
        "database": data.get("database", dbname or "wideworldimporters"),
        "captured_at": now,
        "questions": captured,
    }
    out_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    if failures:
        print("GOLD SQL FAILURES:", file=sys.stderr)
        for line in failures:
            print(" ", line, file=sys.stderr)
    print(
        f"wrote {out_path} ({len(captured)} questions, {len(failures)} failures)",
        file=sys.stderr,
    )
    return payload


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--golden", type=Path, default=DEFAULT_GOLDEN)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--db", default=None, help="WWI database name")
    parser.add_argument("--only", default=None, help="comma-separated question ids")
    args = parser.parse_args(argv)
    only = set(args.only.split(",")) if args.only else None
    payload = capture(args.golden, args.out, dbname=args.db, only=only)
    return 0 if payload["questions"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
