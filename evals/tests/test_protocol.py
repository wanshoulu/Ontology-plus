# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Offline unit tests for evals.protocol — stdlib only, no I/O."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal


from evals import protocol


class TestParseSse:
    def test_parses_data_lines_and_done(self):
        body = (
            'data: {"type":"sql","sql":"SELECT 1"}\n'
            "\n"
            'data: {"type":"result","answer":{"text":"一","sql":"SELECT 1"}}\n'
            "data: [DONE]\n"
        )
        events = protocol.parse_sse(body)
        assert events[0] == {"type": "sql", "sql": "SELECT 1"}
        assert protocol.result_answer(events)["text"] == "一"
        assert protocol.is_done(events)
        assert protocol.sql_statements(events) == ["SELECT 1"]

    def test_ignores_comments_and_bad_json(self):
        body = ": keepalive\nevent: ping\ndata: {broken\ndata: [DONE]\n"
        events = protocol.parse_sse(body)
        assert events == [{"__raw__": "{broken"}, {"__done__": True}]

    def test_error_message(self):
        events = protocol.parse_sse('data: {"type":"error","message":"boom"}\n')
        assert protocol.error_message(events) == "boom"
        assert protocol.error_message([{"type": "sql"}]) is None

    def test_extract_answer_text_prefers_text_key(self):
        assert protocol.extract_answer_text({"text": "答案", "sql": "x"}) == "答案"
        assert protocol.extract_answer_text(None) == ""
        # No known key: JSON dump so facts can still match embedded values.
        dumped = protocol.extract_answer_text({"count": 663})
        assert "663" in dumped


class TestComparison:
    def test_decimal_and_float_normalise_equal(self):
        gold = [[Decimal("663.000000"), date(2016, 1, 1)]]
        agent = [[663.0, "2016-01-01"]]
        assert protocol.compare_results(gold, agent, ordered=False)

    def test_multiset_ignores_row_order(self):
        gold = [[1, "a"], [2, "b"]]
        agent = [[2, "b"], [1, "a"]]
        assert protocol.compare_results(gold, agent, ordered=False)
        assert not protocol.compare_results(gold, agent, ordered=True)

    def test_ordered_requires_exact_sequence(self):
        gold = [[3], [1], [2]]
        assert protocol.compare_results(gold, [[3], [1], [2]], ordered=True)
        assert not protocol.compare_results(gold, [[1], [2], [3]], ordered=True)

    def test_gold_is_ordered_detects_order_by(self):
        assert protocol.gold_is_ordered("SELECT 1 ORDER BY x DESC LIMIT 5")
        assert protocol.gold_is_ordered("select 1 order\nby 1")
        assert not protocol.gold_is_ordered("SELECT 1")

    def test_datetime_normalises_to_iso(self):
        assert protocol.norm_scalar(datetime(2016, 5, 1, 10, 0)) == (
            "2016-05-01T10:00:00"
        )
        assert protocol.norm_scalar(None) is None
        assert protocol.norm_scalar(True) is True

    # -- M1 column-semantics decision: strict positional match ------------

    def test_extra_column_fails(self):
        # Genie rule: "returned columns nobody asked for" is Bad, even when
        # every gold column is present with the right values.
        gold = [[1, "a"]]
        agent = [[1, "a", "extra"]]
        assert not protocol.compare_results(gold, agent, ordered=False)

    def test_missing_column_fails(self):
        gold = [[1, "a"]]
        assert not protocol.compare_results(gold, [[1]], ordered=False)

    def test_permuted_columns_fail(self):
        # Positional comparison: same values, swapped order is a different
        # answer shape and must not pass.
        gold = [[1, "a"]]
        assert not protocol.compare_results(gold, [["a", 1]], ordered=False)

    def test_row_count_difference_fails(self):
        gold = [[1], [2]]
        assert not protocol.compare_results(gold, [[1], [2], [3]], ordered=False)
        assert not protocol.compare_results(gold, [[1]], ordered=False)

    def test_numeric_tolerance_within_six_places(self):
        gold = [[1.0000004]]
        assert protocol.compare_results(gold, [[1.0]], ordered=False)
        assert not protocol.compare_results([[1.001]], [[1.0]], ordered=False)


class TestRequireTables:
    def test_qualified_names_detected(self):
        sql = (
            "SELECT count(*) FROM website.customers c "
            "JOIN sales.customers sc ON sc.customerid = c.customerid"
        )
        tables = protocol.tables_in_sql(sql)
        assert {"website.customers", "sales.customers"} <= tables
        assert protocol.required_tables_hit(sql, ["website.customers"])
        assert not protocol.required_tables_hit(sql, ["sales.customers_archive"])

    def test_empty_requirement_always_hits(self):
        assert protocol.required_tables_hit("SELECT 1", [])

    def test_malformed_sql_falls_back_without_crash(self):
        # sqlglot raises on true garbage; the regex fallback keeps the
        # harness alive instead of crashing on malformed agent SQL.
        tables = protocol.tables_in_sql("))) definitely not sql (((")
        assert isinstance(tables, set)
        assert "website.customers" in protocol._regex_tables(
            "select * from website.customers x"
        )


class TestFacts:
    def test_substring_case_insensitive_and_separator_tolerant(self):
        text = "共有 66,300 个客户，总额 23664729.29 元。"
        assert protocol.facts_present(text, ["66300", "23664729.29"]) == []
        assert protocol.facts_present(text, ["999"]) == ["999"]

    def test_missing_fact_reported(self):
        assert protocol.facts_present("New York 有 3 个", ["3"]) == []
        assert protocol.facts_present("", ["3"]) == ["3"]


class TestArmSql:
    def test_upsert_targets_flag_key_with_conflict(self):
        sql = protocol.arm_upsert_sql()
        assert "frontend.configurations" in sql
        assert "ON CONFLICT (key)" in sql
        assert protocol.ARM_VALUES == {"A": "false", "B": "true"}
        assert protocol.GROUNDING_FLAG_KEY == "ontology_grounding_enabled"


class TestReporting:
    def _records(self):
        return [
            {"question_id": "q1", "arm": "A", "category": "agg", "status": "ok",
             "exec_match": True, "elapsed": 10.0},
            {"question_id": "q1", "arm": "B", "category": "agg", "status": "ok",
             "exec_match": False, "elapsed": 12.5,
             "facts_checked": True, "facts_missing": [],
             "tables_checked": True, "tables_ok": True,
             "audit_checked": True, "audit_ok": True},
            {"question_id": "q2", "arm": "A", "category": "zh",
             "status": "timeout", "exec_match": None},
            {"question_id": "q2", "arm": "B", "category": "zh", "status": "ok",
             "exec_match": True, "elapsed": 8.0},
            {"question_id": "q3", "arm": "A", "category": "agg", "status": "ok",
             "exec_match": True, "elapsed": 9.0},
            {"question_id": "q3", "arm": "B", "category": "agg", "status": "ok",
             "exec_match": True, "elapsed": 9.5},
        ]

    def test_summarize_counts_and_accuracy(self):
        summary = protocol.summarize(self._records())
        a = summary["by_arm"]["A"]
        b = summary["by_arm"]["B"]
        assert a["n"] == 3 and a["exec_ok"] == 2 and a["timeout"] == 1
        assert a["exec_accuracy"] == 1.0  # timeouts excluded from denominator
        assert b["exec_accuracy"] == 0.667  # summarize rounds to 3 places
        assert b["facts_ok"] == 1 and b["audit_ok"] == 1
        assert a["latency_avg"] == 9.5

    def test_divergence_flags_disagreements_first(self):
        rows = protocol.divergence_table(self._records())
        # q1 (True vs False) and q2 (timeout vs True) both diverge and sort
        # ahead of the agreeing q3, ordered by question id.
        assert rows[0]["question_id"] == "q1" and rows[0]["divergent"]
        assert rows[0]["A"] is True and rows[0]["B"] is False
        assert rows[1]["question_id"] == "q2" and rows[1]["divergent"]
        assert rows[2]["question_id"] == "q3" and not rows[2]["divergent"]

    def test_render_markdown_report_contains_sections(self):
        report = protocol.render_markdown_report(
            {"dataset": "wwi", "base_url": "http://x", "started_at": "t0",
             "finished_at": "t1", "model": "qwen-plus"},
            self._records(),
        )
        assert "# P1-1 双臂 NL2SQL 评测报告" in report
        assert "## 总分" in report and "## 双臂分歧明细" in report
        assert "q1" in report and "✅" in report and "❌" in report


class TestLeakCheck:
    def test_clean_set_has_no_violations(self):
        analyses = [
            {"name": "月度营收汇总", "description": "按月统计各产品线收入"},
            {"name": "top customers", "description": "revenue ranking query"},
        ]
        assert protocol.leak_check(["各城市有多少客户？"], analyses) == []

    def test_exact_question_saved_as_analysis_is_a_leak(self):
        analyses = [{"name": "各城市有多少客户", "description": ""}]
        found = protocol.leak_check(["各城市有多少客户？"], analyses)
        assert len(found) == 1
        assert found[0]["field"] == "name"
        assert found[0]["analysis"] == "各城市有多少客户"

    def test_question_embedded_in_description_is_a_leak(self):
        # Punctuation/case-insensitive containment, both directions: the
        # description *contains* the question even with extra wrapper text.
        analyses = [
            {"name": "sales helper", "description": "Run: how many customers are there? (WWI)"},
        ]
        found = protocol.leak_check(["How many customers are there?"], analyses)
        assert len(found) == 1 and found[0]["field"] == "description"

    def test_analysis_name_inside_question_is_a_leak(self):
        # Reverse containment: a terse saved name fully inside the question
        # (note: substring, not fuzzy — "逾期借据" matches only when literally
        # contained, e.g. not through "逾期的借据").
        analyses = [{"name": "逾期借据", "description": None}]
        found = protocol.leak_check(["现在逾期借据有多少笔？"], analyses)
        assert len(found) == 1 and found[0]["field"] == "name"

    def test_blank_inputs_are_skipped(self):
        analyses = [{"name": "", "description": "   "}, {"name": None, "description": None}]
        assert protocol.leak_check(["", "   ", "真实问题"], analyses) == []

    def test_every_hit_is_reported(self):
        analyses = [
            {"name": "各城市有多少客户", "description": "各城市有多少客户数"},
        ]
        found = protocol.leak_check(["各城市有多少客户？"], analyses)
        assert len(found) == 2  # name and description each flagged
