# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""``has_secret`` tells a missing secret from a Vault that could not answer."""

from __future__ import annotations

from unittest.mock import MagicMock

import hvac
import pytest

from auto_ontology.connectors import vault


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    client = MagicMock()
    monkeypatch.setattr(vault, "is_vault_configured", lambda: True)
    monkeypatch.setattr(vault, "get_client", lambda: client)
    return client


def test_a_stored_secret_is_found(client: MagicMock) -> None:
    client.secrets.kv.v1.read_secret.return_value = {"data": {"connection": "{}"}}

    assert vault.has_secret("sales")


def test_a_missing_secret_is_not(client: MagicMock) -> None:
    client.secrets.kv.v1.read_secret.side_effect = hvac.exceptions.InvalidPath()

    assert not vault.has_secret("sales")


def test_a_failed_lookup_raises_instead_of_reading_as_missing(
    client: MagicMock,
) -> None:
    client.secrets.kv.v1.read_secret.side_effect = hvac.exceptions.VaultDown()

    with pytest.raises(hvac.exceptions.VaultDown):
        vault.has_secret("sales")


def test_a_login_that_finds_no_path_is_not_a_missing_secret(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def login() -> MagicMock:
        raise hvac.exceptions.InvalidPath()

    monkeypatch.setattr(vault, "is_vault_configured", lambda: True)
    monkeypatch.setattr(vault, "get_client", login)

    with pytest.raises(hvac.exceptions.InvalidPath):
        vault.has_secret("sales")


def test_without_vault_nothing_is_stored(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(vault, "is_vault_configured", lambda: False)

    assert not vault.has_secret("sales")


# --- VAULT_REQUIRED: the fail-closed switch ---------------------------------


def test_require_vault_is_a_no_op_when_not_asked_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unset VAULT_REQUIRED keeps the historical optional-Vault behaviour."""

    monkeypatch.delenv("VAULT_REQUIRED", raising=False)
    monkeypatch.setattr(vault, "is_vault_configured", lambda: False)

    vault.require_vault()  # must not raise


@pytest.mark.parametrize("value", ["0", "false", "NO", "off", "", "  "])
def test_falsy_values_leave_vault_optional(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    monkeypatch.setenv("VAULT_REQUIRED", value)
    monkeypatch.setattr(vault, "is_vault_configured", lambda: False)

    assert not vault.vault_required()
    vault.require_vault()  # must not raise


@pytest.mark.parametrize("value", ["1", "true", "YES", "on"])
def test_require_vault_refuses_an_unconfigured_vault(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    """A deployment that demands Vault must not boot — or persist plaintext —
    with a partially configured or absent one."""

    monkeypatch.setenv("VAULT_REQUIRED", value)
    monkeypatch.setattr(vault, "is_vault_configured", lambda: False)

    assert vault.vault_required()
    with pytest.raises(RuntimeError, match="VAULT_REQUIRED"):
        vault.require_vault()


def test_require_vault_passes_when_vault_is_configured(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("VAULT_REQUIRED", "1")
    monkeypatch.setattr(vault, "is_vault_configured", lambda: True)

    vault.require_vault()  # must not raise
