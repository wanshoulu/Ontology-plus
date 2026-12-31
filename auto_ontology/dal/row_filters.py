# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Row filter CRUD.

A row filter is one rule: within a named database, rows of a named table are
visible only where a named column's value is in a fixed list. Storage lives
here; enforcement lives in ``retrieval.text_to_sql.row_filtering``, and the
handoff between the two is :func:`row_filters_for` — the execution-shaped
dicts that module rewrites SQL with.

Three conventions carry over from ``dal.zones`` wholesale:

**Members are the grant.** A filter with no member scopes nobody. Membership
is direct (``member_id`` is the account id) or through a group the account
belongs to, and a disabled filter scopes nobody while staying administrable.

**A supplied member list is the complete membership, not a delta.** ``None``
leaves it alone; an empty list clears it — collapsing the two would silently
strip grants on a metadata-only edit.

**Names are unique case-insensitively on the trimmed name.** Enforced with a
unique index (``uq_row_filter_name_lower``) rather than a ``UNIQUE`` column,
as ``user_group`` does it; the application still checks first so callers get
a ``ValueError`` instead of a database error.
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError

from auto_ontology.dal import schema as s
from auto_ontology.dal.session import store, write_transaction

logger = logging.getLogger(__name__)

#: What a value in ``allowed_values`` may be: anything SQL can state as a
#: literal. Null is excluded on purpose — ``NULL IN (...)`` matches nothing,
#: so a null value cannot mean "this row is allowed" and can only be a typo.
_SCALAR = (str, int, float, bool)


def _validate_values(values: Any) -> list[Any]:
    if not isinstance(values, list) or not values:
        raise ValueError("values must be a non-empty list")
    for value in values:
        if not isinstance(value, _SCALAR):
            raise ValueError(f"values must be strings, numbers or booleans, got {value!r}")
    return list(values)


def _require_name(name: Any) -> str:
    normalized = (name or "").strip()
    if normalized == "":
        raise ValueError("Row filter name is required")
    return normalized


def _name_exists(name: str, *, exclude_id: str | None = None) -> bool:
    statement = select(s.row_filter.c.id).where(
        func.lower(func.trim(s.row_filter.c.name)) == name.strip().lower()
    )
    if exclude_id is not None:
        statement = statement.where(s.row_filter.c.id != exclude_id)
    return bool(store().query_read(statement))


def _filter_row(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row.get("description"),
        "enabled": row["enabled"],
        "owner_id": row.get("owner_id"),
        "database": row["database"],
        "schema_name": row.get("schema_name"),
        "table": row["table_name"],
        "column": row["column_name"],
        "values": row.get("allowed_values", []),
    }


_COLUMNS = (
    s.row_filter.c.id,
    s.row_filter.c.name,
    s.row_filter.c.description,
    s.row_filter.c.enabled,
    s.row_filter.c.owner_id,
    s.row_filter.c.database,
    s.row_filter.c.schema_name,
    s.row_filter.c.table_name,
    s.row_filter.c.column_name,
    s.row_filter.c.allowed_values,
)


def _members_by_filter(filter_ids: list[str] | None = None) -> dict[str, list[str]]:
    """The account and group ids assigned to each filter, in a stable order."""
    query = select(
        s.row_filter__member.c.filter_id, s.row_filter__member.c.member_id
    ).order_by(s.row_filter__member.c.filter_id, s.row_filter__member.c.member_id)
    if filter_ids is not None:
        query = query.where(s.row_filter__member.c.filter_id.in_(filter_ids))
    members: dict[str, list[str]] = {}
    for row in store().query_read(query):
        members.setdefault(row["filter_id"], []).append(row["member_id"])
    return members


def row_filters_for(user_id: str) -> list[dict[str, Any]]:
    """The enabled row filters that scope this account's SQL reads.

    Membership is direct or through a group, as zone membership resolves, and
    disabled filters are skipped — they stay manageable but scope nothing.

    The dicts are execution-shaped (``database``/``schema``/``table``/
    ``column``/``values``): the shape ``retrieval.text_to_sql.row_filtering``
    consumes. An empty result means the account holds no rules; an admin is
    exempted one layer up (``server.owners.row_scope_for``), never here.
    """
    statement = (
        select(
            s.row_filter.c.database,
            s.row_filter.c.schema_name,
            s.row_filter.c.table_name,
            s.row_filter.c.column_name,
            s.row_filter.c.allowed_values,
        )
        .select_from(
            s.row_filter__member.join(
                s.row_filter, s.row_filter.c.id == s.row_filter__member.c.filter_id
            )
        )
        .where(s.row_filter.c.enabled.is_(True))
        .where(
            or_(
                s.row_filter__member.c.member_id == user_id,
                s.row_filter__member.c.member_id.in_(
                    select(s.user_group__member.c.group_id).where(
                        s.user_group__member.c.user_id == user_id
                    )
                ),
            )
        )
        # A distinct *method*, not the distinct() function: the function form
        # takes exactly one expression, and five columns crashed the first
        # real query (an account in one filter via both itself and a group
        # matched twice without it).
        .distinct()
    )
    return [
        {
            "database": row["database"],
            "schema": row["schema_name"],
            "table": row["table_name"],
            "column": row["column_name"],
            "values": row["allowed_values"],
        }
        for row in store().query_read(statement)
    ]


def list_row_filters() -> list[dict[str, Any]]:
    """Every row filter, enabled or not, with its members."""
    rows = store().query_read(select(*_COLUMNS).order_by(s.row_filter.c.name))
    members = _members_by_filter()
    return [
        _filter_row(row) | {"members": members.get(row["id"], [])} for row in rows
    ]


def get_row_filter_by_id(filter_id: str) -> dict[str, Any] | None:
    rows = store().query_read(
        select(*_COLUMNS).where(s.row_filter.c.id == filter_id)
    )
    if not rows:
        return None
    members = _members_by_filter([filter_id])
    return _filter_row(rows[0]) | {"members": members.get(filter_id, [])}


def _set_members(filter_id: str, member_ids: list[str]) -> list[str]:
    """Replace a filter's members with *member_ids*, de-duplicated, order kept."""
    ordered = list(dict.fromkeys(m for m in member_ids if m))
    store().query_write(
        s.row_filter__member.delete().where(
            s.row_filter__member.c.filter_id == filter_id
        )
    )
    for member_id in ordered:
        store().query_write(
            s.row_filter__member.insert().values(
                filter_id=filter_id, member_id=member_id
            )
        )
    return ordered


def create_row_filter(
    *,
    name: str,
    description: str | None,
    database: str,
    schema_name: str | None,
    table: str,
    column: str,
    values: list[Any],
    owner_id: str | None = None,
    member_ids: list[str] | None = None,
) -> dict[str, Any]:
    """Create a row filter. Raises ``ValueError`` on a duplicate name."""
    normalized_name = _require_name(name)
    database = (database or "").strip()
    table = (table or "").strip()
    column = (column or "").strip()
    if not database or not table or not column:
        raise ValueError("database, table and column are required")
    allowed = _validate_values(values)
    if _name_exists(normalized_name):
        raise ValueError(f"Row filter with name {normalized_name!r} already exists")

    try:
        with write_transaction():
            rows = store().query_write(
                s.row_filter.insert()
                .values(
                    name=normalized_name,
                    description=description,
                    database=database,
                    schema_name=schema_name,
                    table_name=table,
                    column_name=column,
                    allowed_values=allowed,
                    owner_id=owner_id,
                )
                .returning(*_COLUMNS)
            )
            row = _filter_row(rows[0]) | {"members": []}
            if member_ids:
                row["members"] = _set_members(row["id"], member_ids)
    except IntegrityError as exc:  # two admins raced the name check
        raise ValueError(
            f"Row filter with name {normalized_name!r} already exists"
        ) from exc
    return row


def update_row_filter(
    *,
    filter_id: str,
    updates: dict[str, Any],
    member_ids: list[str] | None = None,
) -> dict[str, Any] | None:
    """Update a filter's fields and/or replace its members. ``None`` if absent.

    ``updates`` may carry ``name``, ``description``, ``database``,
    ``schema_name``, ``table``, ``column`` and ``values`` — already validated
    by the caller or validated here for the fields that cannot pass through
    unexamined.
    """
    with write_transaction():
        locked = store().query_read(
            select(s.row_filter.c.id).where(s.row_filter.c.id == filter_id).with_for_update()
        )
        if not locked:
            return None

        if "name" in updates:
            updates["name"] = _require_name(updates["name"])
            if _name_exists(updates["name"], exclude_id=filter_id):
                raise ValueError(
                    f"Row filter with name {updates['name']!r} already exists"
                )
        if "values" in updates:
            updates["values"] = _validate_values(updates["values"])
        for field in ("database", "table", "column"):
            if field in updates and not (updates[field] or "").strip():
                raise ValueError(f"{field} is required")

        fields = {
            key: value
            for key, value in updates.items()
            if key
            in {"name", "description", "database", "schema_name", "table", "column", "values", "owner_id"}
        }
        column_map = {
            "table": "table_name",
            "column": "column_name",
            "values": "allowed_values",
        }
        if fields:
            store().query_write(
                s.row_filter.update()
                .where(s.row_filter.c.id == filter_id)
                .values(**{column_map.get(k, k): v for k, v in fields.items()})
            )

        # None leaves the members alone; an empty list clears them.
        if member_ids is not None:
            _set_members(filter_id, member_ids)

    return get_row_filter_by_id(filter_id)


def delete_row_filter(filter_id: str) -> bool:
    """Delete a filter. Its members go with it (cascade). Returns whether it existed."""
    with write_transaction():
        rows = store().query_write(
            s.row_filter.delete()
            .where(s.row_filter.c.id == filter_id)
            .returning(s.row_filter.c.id)
        )
    return bool(rows)


def set_row_filter_enabled(filter_id: str, enabled: bool) -> dict[str, Any] | None:
    """Enable or disable a filter; a disabled one scopes nobody."""
    with write_transaction():
        rows = store().query_write(
            s.row_filter.update()
            .where(s.row_filter.c.id == filter_id)
            .values(enabled=enabled)
            .returning(*_COLUMNS)
        )
    if not rows:
        return None
    members = _members_by_filter([filter_id])
    return _filter_row(rows[0]) | {"members": members.get(filter_id, [])}
