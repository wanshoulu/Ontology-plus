# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Inject row filters into the SQL a chat turn issues.

A row filter is a rule from ``dal.row_filters``: within one database, rows of
one table are visible only where a column's value is in a fixed list. This
module enforces it by rewriting the statement — the allowed values are
AND-ed into the ``WHERE`` clause of every ``SELECT`` scope that reads the
table. Enforcement happens inside :func:`auto_ontology.retrieval.text_to_sql.chat_sql.execute_chat_sql`,
the single chokepoint all agent SQL passes through, so every caller —
exploration, the submitted answer, sibling counts, db probes — gets it.

Three decisions shape the rewrite:

**The condition goes on the nearest enclosing ``SELECT``, not the ``JOIN``.**
Every reference to the table is found through ``find_all(exp.Table)`` — which
walks CTEs and subqueries too — and AND-ed into whatever ``SELECT`` scope
reads it, qualified with the reference's own alias. A CTE's *definition* is
filtered; a reference *to* a CTE is left alone (see ``_visible_cte_names``).
Consequence accepted for v1: filtering a ``LEFT JOIN``'s right side in the
``WHERE`` turns it effectively inner — the semantics are "rows you may not
see behave as if they were not there", which is what a row filter means.

**A rewrite that cannot happen is an error, not a pass-through.** When a rule
exists for the statement, a statement sqlglot cannot parse, or a table
reference outside any ``SELECT`` scope, raises — running it unscoped would be
the one outcome a row filter must never produce. Statements with no matching
table pass through byte-identical, so unaffected queries keep whatever
dialect quirks their text has (``_sanitize_sql_for_dialect`` exists because
regeneration is not always identity).

**Values are JSON scalars.** Strings become string literals, numbers numeric
literals, booleans true/false; an empty list means "no allowed value exists"
and denies every row (``FALSE``). Nulls are rejected at the DAL; here they
would mean the opposite of what they say.
"""

from __future__ import annotations

from typing import Any

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError


class RowFilterError(ValueError):
    """A row filter applies to this statement but could not be applied to it."""


def _visible_cte_names(table: exp.Table) -> set[str]:
    """The CTE names a reference at *table*'s position would resolve to.

    A ``WITH`` keeps its CTEs in the ``with`` arg of the ``SELECT`` (or
    ``UNION``) it prefixes, not in the parent chain, so the names are read
    off every enclosing scope that carries one — which covers a reference at
    that scope or anywhere under it. The one wrinkle is the CTE whose body
    the reference sits inside: its own name is visible there only when its
    ``WITH`` is ``RECURSIVE`` (for everyone else a same-named reference means
    the base table, which must be filtered).

    Scoping by enclosing scopes is what keeps this honest: a CTE defined in
    a subquery cannot shadow a base table referenced outside it, so those
    outer references are still filtered.
    """
    ancestors: list[exp.Expression] = []
    ancestor_ctes: set[int] = set()
    node: exp.Expression | None = table.parent
    while node is not None:
        ancestors.append(node)
        if isinstance(node, exp.CTE):
            ancestor_ctes.add(id(node))
        node = node.parent

    names: set[str] = set()
    for node in ancestors:
        # sqlglot names the arg "with_" to dodge the Python keyword
        with_ = node.args.get("with_")
        if not isinstance(with_, exp.With):
            continue
        recursive = bool(with_.args.get("recursive"))
        for cte in with_.expressions:
            if id(cte) in ancestor_ctes and not recursive:
                continue
            names.add(cte.alias_or_name.lower())
    return names


def _nearest_select(table: exp.Table) -> exp.Select:
    """The ``SELECT`` scope that reads *table*.

    The walk stops at the innermost enclosing ``SELECT`` — a union operand, a
    subquery or a CTE body each count as their own scope — so a table is
    always filtered where it is read, never one scope up. ``None`` cannot
    happen for read-only SQL (every table reference sits in some ``SELECT``)
    and is an error rather than an unscoped run when it somehow does.
    """
    node: exp.Expression | None = table.parent
    while node is not None and not isinstance(node, exp.Select):
        node = node.parent
    if node is None:
        raise RowFilterError(
            f"row filter cannot rewrite {table.sql()}: it is read outside a SELECT scope"
        )
    return node


def _literal(value: Any) -> exp.Expression:
    if isinstance(value, bool):
        return exp.true() if value else exp.false()
    if isinstance(value, (int, float)):
        return exp.Literal.number(value)
    if value is None:
        # The DAL rejects nulls; treat one that slipped through as "matches
        # nothing" rather than a literal that would mean the same thing.
        return exp.null()
    return exp.Literal.string(str(value))


def _condition(rule: dict[str, Any], table: exp.Table) -> exp.Expression:
    """``<reference>.<column> IN (values...)`` for one rule on one reference.

    The column is qualified with the alias the query itself uses for the
    reference — the alias when there is one, the table name when not — so a
    rewritten query stays nameable under self-joins. The qualifier identifier
    is the query's own node, preserving its quoting and case; the column
    identifier is quoted unless it is a plain lowercase word, where quoting
    would only make the generated SQL noisier.
    """
    alias = table.args.get("alias")
    qualifier = alias.this if alias is not None else table.this
    column = str(rule["column"])
    reference = exp.Column(
        this=exp.to_identifier(column, quoted=not column.islower()),
        table=qualifier.copy(),
    )
    values = rule.get("values") or []
    if not values:
        # A rule with no allowed values allows no rows at all.
        return exp.false()
    return exp.In(this=reference, expressions=[_literal(v) for v in values])


def _matches(rule: dict[str, Any], table: exp.Table) -> bool:
    """Whether *rule* governs the base table *table* refers to.

    Names compare case-insensitively: the rule is written against the
    catalog's spelling, the query against whatever the agent produced. A rule
    with no ``schema`` matches the table however the query qualifies it; a
    rule with one matches only that schema (``table.db`` is sqlglot's name
    for the part just before the table name).
    """
    if str(rule["table"]).lower() != table.name.lower():
        return False
    schema = rule.get("schema")
    if schema is not None and str(schema).lower() != (table.db or "").lower():
        return False
    return True


def apply_row_filters(
    sql: str, dialect: str | None, filters: list[dict[str, Any]]
) -> str:
    """Rewrite *sql* so the filtered tables only yield allowed rows.

    *filters* are the rules for this connector's database, in the shape
    ``dal.row_filters.row_filters_for`` returns. Statements that no rule
    touches are returned untouched — regenerated SQL is not always
    identical SQL, so nothing is rewritten that does not need to be.
    """
    if not filters:
        return sql
    try:
        statements = sqlglot.parse(sql, read=dialect)
    except SqlglotError as exc:
        raise RowFilterError(
            f"row filter applies to this statement but it could not be parsed: {exc}"
        ) from exc
    if not statements or any(
        statement is None or isinstance(statement, exp.Command) for statement in statements
    ):
        raise RowFilterError(
            "row filter applies to this statement but it cannot be rewritten"
        )

    changed = False
    for statement in statements:
        for table in list(statement.find_all(exp.Table)):
            if not any(_matches(rule, table) for rule in filters):
                continue
            if table.name.lower() in _visible_cte_names(table):
                continue
            scope = _nearest_select(table)
            for rule in filters:
                if _matches(rule, table):
                    scope.where(_condition(rule, table), copy=False)
                    changed = True

    if not changed:
        return sql
    return ";\n".join(statement.sql(dialect=dialect) for statement in statements)
