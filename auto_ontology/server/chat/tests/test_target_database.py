# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

import pytest
from fastapi import HTTPException

from auto_ontology.server.chat import router

_WWI = {
    "id": "42d62c22-b1c4-4ed7-8173-6aec9e2bd432",
    "name": "wideworldimporters",
}


@pytest.fixture
def catalog_databases(monkeypatch: pytest.MonkeyPatch) -> list:
    """A fetch_databases that honours the zone scope and records it.

    ``zone_ids=[]`` is the deny-all scope of an account in no zone, and the
    real DAL returns no databases for it; anything else here stands for a
    scope that grants the seeded catalog.
    """
    scopes: list = []

    def fake_fetch(zone_ids=None):
        scopes.append(zone_ids)
        return [] if zone_ids == [] else [_WWI]

    monkeypatch.setattr(router.datasources_dal, "fetch_databases", fake_fetch)
    return scopes


def test_resolves_catalog_database_uuid_to_name(catalog_databases: list) -> None:
    assert (
        router._resolve_chat_target_db(
            "42d62c22-b1c4-4ed7-8173-6aec9e2bd432", zone_ids=None
        )
        == "wideworldimporters"
    )
    assert catalog_databases == [None], "an unscoped caller must list unscoped"


def test_resolves_database_name_case_insensitively(
    catalog_databases: list,
) -> None:
    assert (
        router._resolve_chat_target_db("WIDEWORLDIMPORTERS", zone_ids=None)
        == "wideworldimporters"
    )


def test_rejects_unknown_target_database(catalog_databases: list) -> None:
    with pytest.raises(HTTPException) as exc_info:
        router._resolve_chat_target_db("unknown", zone_ids=None)

    assert exc_info.value.status_code == 422
    assert "does not match a catalog database UUID or name" in exc_info.value.detail


def test_forwards_the_zone_scope_to_the_catalog_lookup(
    catalog_databases: list,
) -> None:
    """A scoped caller's zones reach fetch_databases verbatim — the lookup
    may only aim at databases the scope lists."""
    assert (
        router._resolve_chat_target_db("wideworldimporters", zone_ids=["zone-a"])
        == "wideworldimporters"
    )
    assert catalog_databases == [["zone-a"]]


def test_a_deny_all_scope_cannot_aim_at_any_database(
    catalog_databases: list,
) -> None:
    """zone_ids=[] resolves nothing — a 422 like an unknown name, so an
    out-of-scope database is not even confirmed to exist."""
    with pytest.raises(HTTPException) as exc_info:
        router._resolve_chat_target_db(
            "42d62c22-b1c4-4ed7-8173-6aec9e2bd432", zone_ids=[]
        )

    assert exc_info.value.status_code == 422
