# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Leak guard: golden questions must not exist as saved analyses.

The Verified Query Repository recalls saved CustomAnalyses by embedding
similarity, so a saved analysis whose name/description *is* an eval question
would hand the agent the gold answer — the run would measure copy-paste,
not the grounding arm. Run this before trusting any eval report:

    python -m evals.check_leak_guard                 # both shipped goldens
    python -m evals.check_leak_guard --golden evals/golden/bank_corp_zh.yaml

Exit code 1 on any violation (prints question / analysis / field rows),
0 when clean. Needs the catalog DB reachable (POSTGRES_* env), and PyYAML —
i.e. run inside the backend container, like capture/harness.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Any

from . import protocol

GOLDEN_DIR = Path(__file__).parent / "golden"
DEFAULT_GOLDENS = [GOLDEN_DIR / "wwi_zh.yaml", GOLDEN_DIR / "bank_corp_zh.yaml"]


def _connect_catalog():
    import psycopg

    return psycopg.connect(
        host=os.environ["POSTGRES_HOST"],
        port=os.environ.get("POSTGRES_PORT", "5432"),
        user=os.environ["POSTGRES_USER"],
        password=os.environ["POSTGRES_PASSWORD"],
        dbname=os.environ.get("POSTGRES_DATABASE", "auto_ontology"),
    )


def _fetch_analyses(conn) -> list[dict[str, Any]]:
    with conn.cursor() as cursor:
        cursor.execute(
            "SELECT name, COALESCE(description, '') FROM public.custom_analysis"
        )
        return [
            {"name": name, "description": description}
            for name, description in cursor.fetchall()
        ]


def _golden_questions(path: Path) -> list[str]:
    import yaml

    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    return [q["question"] for q in data.get("questions", [])]


def check(paths: list[Path]) -> list[dict[str, str]]:
    with _connect_catalog() as conn:
        analyses = _fetch_analyses(conn)
    violations: list[dict[str, str]] = []
    for path in paths:
        if not path.exists():
            print(f"skip missing golden: {path}", file=sys.stderr)
            continue
        questions = _golden_questions(path)
        found = protocol.leak_check(questions, analyses)
        print(
            f"{path.name}: {len(questions)} questions vs {len(analyses)} "
            f"saved analyses -> {len(found)} violations",
            file=sys.stderr,
        )
        for row in found:
            violations.append({"golden": path.name, **row})
    return violations


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--golden",
        type=Path,
        action="append",
        default=None,
        help="golden yaml to check (repeatable; default: both shipped sets)",
    )
    args = parser.parse_args(argv)
    violations = check(args.golden or DEFAULT_GOLDENS)
    for row in violations:
        print(
            f"LEAK [{row['golden']}] question={row['question']!r} "
            f"analysis={row['analysis']!r} field={row['field']}",
            file=sys.stderr,
        )
    if violations:
        print(f"{len(violations)} leak(s): eval results would be inflated", file=sys.stderr)
        return 1
    print("leak guard: clean", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
