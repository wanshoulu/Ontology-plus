# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""API route handlers for row filters.

A row filter names a column in a table of one database and the values that
stay visible; the members assigned to it are the accounts and groups it
scopes. Reads are open to any caller (management pages need them), writes
require admin — the same deal zones get.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from auto_ontology.dal import row_filters as dal
from auto_ontology.server.owners import require_admin
from auto_ontology.server.responses import (
    IdResponse,
    RowFilterListResponse,
    RowFilterResponse,
)

router = APIRouter()


class RowFilterCreate(BaseModel):
    name: str
    description: str | None = None
    # Which connection's database the rule speaks about — the connector's
    # database name, not a catalog id, so the rule survives the catalog entry
    # being deleted and re-added.
    database: str
    # Null matches the table however the query qualifies it
    schema_name: str | None = None
    table: str
    column: str
    values: list[Any]
    # Account and group ids the filter scopes
    members: list[str] = []
    # Who owns the filter: a user or group id, or null for nobody. Left out,
    # it is the requesting user.
    owner_id: str | None = None


class RowFilterUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    database: str | None = None
    schema_name: str | None = None  # null matches any schema; left out keeps it
    table: str | None = None
    column: str | None = None
    values: list[Any] | None = None
    members: list[str] | None = None
    owner_id: str | None = None  # null clears the owner; left out keeps it


class RowFilterStatusUpdate(BaseModel):
    enabled: bool


@router.get("/row-filters", response_model=RowFilterListResponse)
def list_row_filters(uid: str = Query(..., description="Requesting user id")) -> dict:
    """Return every row filter to the requesting user."""
    rows = dal.list_row_filters()
    return {"data": rows, "count": len(rows)}


@router.get("/row-filters/{filter_id}", response_model=RowFilterResponse)
def get_row_filter(
    filter_id: str,
    uid: str = Query(..., description="Requesting user id"),
) -> dict:
    """Return one row filter with its members."""
    row = dal.get_row_filter_by_id(filter_id)
    if row is None:
        raise HTTPException(
            status_code=404, detail=f"Row filter {filter_id!r} not found"
        )
    return {"data": row}


@router.post("/row-filters", status_code=201, response_model=RowFilterResponse)
def create_row_filter(body: RowFilterCreate, request: Request) -> dict:
    """Create a row filter.  Requires admin role."""
    caller_id = require_admin(request)
    try:
        row = dal.create_row_filter(
            name=body.name,
            description=body.description,
            database=body.database,
            schema_name=body.schema_name,
            table=body.table,
            column=body.column,
            values=body.values,
            owner_id=(
                (body.owner_id or None)
                if "owner_id" in body.model_fields_set
                else caller_id
            ),
            member_ids=body.members,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"data": row}


@router.patch("/row-filters/{filter_id}", response_model=RowFilterResponse)
def update_row_filter(
    filter_id: str, body: RowFilterUpdate, request: Request
) -> dict:
    """Update filter fields and optionally replace members.  Requires admin role."""
    require_admin(request)
    provided_fields = body.model_fields_set

    if "name" in provided_fields and not (body.name or "").strip():
        raise HTTPException(status_code=400, detail="Row filter name is required")

    field_updates: dict[str, Any] = {
        key: getattr(body, key) for key in provided_fields if key != "members"
    }
    if "description" in provided_fields:
        raw = (body.description or "").strip()
        field_updates["description"] = raw or None
    if "schema_name" in provided_fields:
        raw = (body.schema_name or "").strip()
        field_updates["schema_name"] = raw or None

    try:
        row = dal.update_row_filter(
            filter_id=filter_id,
            updates=field_updates,
            member_ids=body.members if "members" in provided_fields else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if row is None:
        raise HTTPException(
            status_code=404, detail=f"Row filter {filter_id!r} not found"
        )
    return {"data": row}


@router.delete("/row-filters/{filter_id}", response_model=IdResponse)
def delete_row_filter(filter_id: str, request: Request) -> dict:
    """Delete one filter by id.  Requires admin role."""
    require_admin(request)
    if not dal.delete_row_filter(filter_id):
        raise HTTPException(
            status_code=404, detail=f"Row filter {filter_id!r} not found"
        )
    return {"data": {"id": filter_id}}


@router.patch("/row-filters/{filter_id}/status", response_model=RowFilterResponse)
def set_row_filter_status(filter_id: str, body: RowFilterStatusUpdate, request: Request) -> dict:
    """Enable or disable a filter.  Requires admin role.

    Disabling clears the filter's ``enabled`` flag, which immediately stops
    it scoping anyone's reads without deleting it or its members.
    """
    require_admin(request)
    row = dal.set_row_filter_enabled(filter_id, body.enabled)
    if row is None:
        raise HTTPException(
            status_code=404, detail=f"Row filter {filter_id!r} not found"
        )
    return {"data": row}
