# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Who may edit a row through an account role or its owner group."""

from auto_ontology.dal.owners import CATALOG_EDIT, EditSubject
from auto_ontology.server import owners
from auto_ontology.server.owners import can_edit_entity, decide_edit, normalize_owner_id

#: A permission a viewer does not hold, so the tests can tell a granted
#: permission from a role that simply lacks it.
_WITHOUT = "zone:manage"


def test_admin_can_edit() -> None:
    assert decide_edit(role="admin", permission=CATALOG_EDIT)
    assert decide_edit(role="admin", permission=_WITHOUT)


def test_a_viewer_cannot_edit_the_catalog() -> None:
    assert not decide_edit(role="viewer", permission=CATALOG_EDIT)
    assert not decide_edit(role="viewer", permission=_WITHOUT)


def test_a_missing_role_cannot_edit() -> None:
    assert not decide_edit(role=None, permission=CATALOG_EDIT)


def test_viewer_can_edit_row_owned_by_their_admin_group(monkeypatch) -> None:
    monkeypatch.setattr(owners.postgres_dal, "get_user_role", lambda _user_id: "viewer")
    monkeypatch.setattr(
        owners.groups_dal,
        "get_group",
        lambda _group_id: {
            "role": "admin",
            "users": [{"id": "viewer-1"}],
        },
    )

    assert can_edit_entity(
        user_id="viewer-1",
        subject=EditSubject(permission=CATALOG_EDIT, owner_id="group-1"),
    )


def test_viewer_cannot_use_an_admin_group_that_does_not_own_the_row(
    monkeypatch,
) -> None:
    monkeypatch.setattr(owners.postgres_dal, "get_user_role", lambda _user_id: "viewer")
    monkeypatch.setattr(owners.groups_dal, "get_group", lambda _owner_id: None)

    assert not can_edit_entity(
        user_id="viewer-1",
        subject=EditSubject(permission=CATALOG_EDIT, owner_id="another-owner"),
    )


def test_owner_group_must_grant_the_required_permission(monkeypatch) -> None:
    monkeypatch.setattr(owners.postgres_dal, "get_user_role", lambda _user_id: "viewer")
    monkeypatch.setattr(
        owners.groups_dal,
        "get_group",
        lambda _group_id: {
            "role": "viewer",
            "users": [{"id": "viewer-1"}],
        },
    )

    assert not can_edit_entity(
        user_id="viewer-1",
        subject=EditSubject(permission=CATALOG_EDIT, owner_id="group-1"),
    )


def test_blank_owner_id_means_unassigned() -> None:
    assert normalize_owner_id("  ") is None
    assert normalize_owner_id(" user-1 ") == "user-1"
    assert normalize_owner_id(None) is None


# --------------------------------------------------------------------------
# zone_scope_for — who is scoped, and the one mapping that must never flip
# --------------------------------------------------------------------------


def test_zone_scope_an_admin_is_never_scoped(monkeypatch) -> None:
    """The dangerous mapping, pinned: admins are usually in no zone, and the
    DAL reads ``[]`` as deny-all — an admin mapped to their (empty) membership
    would be locked out of the whole catalog. ``None`` must short-circuit
    before membership is ever consulted.
    """
    asked: list[str] = []
    monkeypatch.setattr(owners.postgres_dal, "is_admin", lambda uid: uid == "admin-1")
    monkeypatch.setattr(
        owners.zones_dal,
        "zone_ids_for_user",
        lambda uid: asked.append(uid) or [],
    )

    assert owners.zone_scope_for("admin-1") is None
    assert asked == [], "an admin's zone membership must not even be read"


def test_zone_scope_an_unnamed_caller_is_unscoped(monkeypatch) -> None:
    """Internal service traffic names no user; widening it to [] would break
    the ingestion calls that were unscoped before scoping existed."""
    monkeypatch.setattr(owners.postgres_dal, "is_admin", lambda _uid: False)

    assert owners.zone_scope_for(None) is None
    assert owners.zone_scope_for("") is None


def test_zone_scope_a_member_gets_their_zones(monkeypatch) -> None:
    monkeypatch.setattr(owners.postgres_dal, "is_admin", lambda _uid: False)
    monkeypatch.setattr(
        owners.zones_dal, "zone_ids_for_user", lambda _uid: ["zone-a", "zone-b"]
    )

    assert owners.zone_scope_for("viewer-1") == ["zone-a", "zone-b"]


def test_zone_scope_a_zone_less_account_is_denied_not_widened(monkeypatch) -> None:
    """``[]`` — not ``None``. An account outside every zone sees no catalog
    data; that is the authorization the zone feature exists to express."""
    monkeypatch.setattr(owners.postgres_dal, "is_admin", lambda _uid: False)
    monkeypatch.setattr(owners.zones_dal, "zone_ids_for_user", lambda _uid: [])

    assert owners.zone_scope_for("viewer-nozone") == []
