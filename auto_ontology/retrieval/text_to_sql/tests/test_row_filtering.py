# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Row-filter injection: which statements get rewritten, and how.

These tests exercise :func:`apply_row_filters` as a pure string-to-string
rewrite — no database, no connector — mirroring the guarantees its module
docstring makes: filtered tables read only allowed rows, untouched
statements come back byte-identical, and a statement a rule applies to but
cannot be rewritten is an error rather than an unscoped run.
"""

from __future__ import annotations

import sqlglot
import pytest
from sqlglot import exp

from auto_ontology.retrieval.text_to_sql.row_filtering import (
    RowFilterError,
    apply_row_filters,
)


def _rule(**overrides):
    rule = {
        "database": "db",
        "schema": None,
        "table": "orders",
        "column": "region",
        "values": ["east", "west"],
    }
    rule.update(overrides)
    return rule


def _ins(parsed: exp.Expression) -> list[exp.In]:
    """Every ``IN`` node of the statement, for asserting on the rewrite."""
    return list(parsed.find_all(exp.In))


def test_no_filters_returns_input_unchanged() -> None:
    sql = "SELECT  *\nFROM   orders"
    assert apply_row_filters(sql, None, []) == sql


def test_unmatched_table_returns_input_byte_identical() -> None:
    # Regenerating this would normalize the casing and spacing; not doing so
    # is the guarantee under test.
    sql = "SeLeCt  *\nFrOm   customers"
    assert apply_row_filters(sql, None, [_rule()]) == sql


def test_simple_select_gets_where() -> None:
    out = apply_row_filters("SELECT * FROM orders", None, [_rule()])
    parsed = sqlglot.parse_one(out)
    assert [node.this.name for node in _ins(parsed)] == ["region"]
    assert [lit.this for lit in _ins(parsed)[0].expressions] == ["east", "west"]


def test_existing_where_is_anded() -> None:
    out = apply_row_filters(
        "SELECT * FROM orders WHERE amount > 10", None, [_rule()]
    )
    parsed = sqlglot.parse_one(out)
    where = parsed.args["where"].this
    assert isinstance(where, exp.And)
    assert where.find(exp.GT) is not None  # the original predicate survived
    assert _ins(parsed)[0].this.name == "region"  # AND-ed, not replaced


def test_join_uses_the_querys_own_alias() -> None:
    out = apply_row_filters(
        "SELECT c.name FROM customers c JOIN orders o ON o.customer_id = c.id",
        None,
        [_rule()],
    )
    node = _ins(sqlglot.parse_one(out))[0]
    assert node.this.table == "o"
    assert node.this.name == "region"


def test_self_join_qualifies_each_reference_separately() -> None:
    out = apply_row_filters(
        "SELECT a.id FROM orders a JOIN orders b ON a.id = b.parent_id",
        None,
        [_rule()],
    )
    nodes = _ins(sqlglot.parse_one(out))
    assert sorted(node.this.table for node in nodes) == ["a", "b"]


def test_subquery_filtered_in_its_own_scope() -> None:
    out = apply_row_filters(
        "SELECT * FROM (SELECT * FROM orders) sub", None, [_rule()]
    )
    nodes = _ins(sqlglot.parse_one(out))
    assert [node.this.name for node in nodes] == ["region"]


def test_union_filters_both_operands() -> None:
    out = apply_row_filters(
        "SELECT id FROM orders UNION ALL SELECT id FROM orders",
        None,
        [_rule()],
    )
    nodes = _ins(sqlglot.parse_one(out))
    assert len(nodes) == 2
    assert all(node.this.name == "region" for node in nodes)


def test_cte_definition_filtered_reference_not() -> None:
    out = apply_row_filters(
        "WITH recent AS (SELECT * FROM orders) SELECT * FROM recent",
        None,
        [_rule()],
    )
    nodes = _ins(sqlglot.parse_one(out))
    # The base table inside the CTE body is filtered; the outer reference to
    # the CTE name is a different thing and must not be.
    assert [node.this.name for node in nodes] == ["region"]
    assert all(node.this.table == "orders" for node in nodes)


def test_cte_in_subquery_does_not_shadow_outer_reference() -> None:
    out = apply_row_filters(
        "SELECT * FROM orders WHERE id IN"
        " (WITH orders AS (SELECT 1) SELECT * FROM orders)",
        None,
        [_rule()],
    )
    nodes = [
        node
        for node in _ins(sqlglot.parse_one(out))
        if node.this.name == "region"
    ]
    # Outer reference filtered; inner one reads the CTE and is left alone.
    assert [node.this.table for node in nodes] == ["orders"]


def test_schema_rule_matches_only_that_qualifier() -> None:
    rule = _rule(schema="sales")
    unmatched = apply_row_filters("SELECT * FROM orders", None, [rule])
    assert unmatched == "SELECT * FROM orders"

    matched = apply_row_filters("SELECT * FROM sales.orders", None, [rule])
    assert _ins(sqlglot.parse_one(matched))[0].this.name == "region"


def test_table_name_comparison_is_case_insensitive() -> None:
    out = apply_row_filters("SELECT * FROM Orders", None, [_rule()])
    assert _ins(sqlglot.parse_one(out))[0].this.name == "region"


def test_numeric_values_stay_numeric_literals() -> None:
    out = apply_row_filters(
        "SELECT * FROM orders", None, [_rule(column="tenant_id", values=[3, 7])]
    )
    node = _ins(sqlglot.parse_one(out))[0]
    assert [lit.this for lit in node.expressions] == ["3", "7"]
    assert all(lit.is_number for lit in node.expressions)


def test_boolean_values_become_true_false() -> None:
    out = apply_row_filters(
        "SELECT * FROM orders", None, [_rule(column="active", values=[True])]
    )
    node = _ins(sqlglot.parse_one(out))[0]
    assert [type(lit) for lit in node.expressions] == [exp.Boolean]


def test_empty_values_deny_every_row() -> None:
    out = apply_row_filters("SELECT * FROM orders", None, [_rule(values=[])])
    assert any(
        isinstance(node, exp.Boolean) and node.this is False
        for node in sqlglot.parse_one(out).find_all(exp.Boolean)
    )


def test_two_rules_on_one_table_stack_with_and() -> None:
    out = apply_row_filters(
        "SELECT * FROM orders",
        None,
        [_rule(column="region", values=["east"]), _rule(column="tenant_id", values=[3])],
    )
    parsed = sqlglot.parse_one(out)
    where = parsed.args["where"].this
    assert isinstance(where, exp.And)
    assert {node.this.name for node in _ins(parsed)} == {"region", "tenant_id"}


def test_two_tables_each_get_their_own_rule() -> None:
    out = apply_row_filters(
        "SELECT * FROM orders o JOIN invoices i ON i.order_id = o.id",
        None,
        [_rule(), _rule(table="invoices", column="status", values=["paid"])],
    )
    parsed = sqlglot.parse_one(out)
    assert {node.this.name for node in _ins(parsed)} == {"region", "status"}


def test_multiple_statements_each_filtered() -> None:
    out = apply_row_filters(
        "SELECT * FROM orders; SELECT count(*) FROM orders", None, [_rule()]
    )
    statements = [s for s in sqlglot.parse(out) if s is not None]
    assert len(statements) == 2
    assert all(_ins(statement) for statement in statements)


def test_sqlite_dialect_round_trip() -> None:
    out = apply_row_filters("SELECT * FROM orders", "sqlite", [_rule()])
    assert _ins(sqlglot.parse_one(out, read="sqlite"))[0].this.name == "region"


def test_unparseable_statement_raises() -> None:
    with pytest.raises(RowFilterError):
        apply_row_filters("SELECT * FRM orders(", None, [_rule()])


def test_opaque_command_raises() -> None:
    # sqlglot falls back to a Command node for statements it cannot model,
    # which the rewrite refuses to touch rather than run unscoped.
    with pytest.raises(RowFilterError):
        apply_row_filters("EXEC my_proc", "postgres", [_rule()])


def test_table_outside_any_select_raises() -> None:
    # Read-only SQL never sees this; it guards the rewrite's assumption that
    # every table reference sits in some SELECT scope.
    with pytest.raises(RowFilterError):
        apply_row_filters("INSERT INTO orders VALUES (1)", None, [_rule()])
