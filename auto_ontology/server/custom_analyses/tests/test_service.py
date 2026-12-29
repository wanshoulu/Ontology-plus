# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Tests for CustomAnalysis write orchestration."""

from __future__ import annotations

import logging
from unittest.mock import MagicMock, patch

from auto_ontology.server.custom_analyses import service


@patch("auto_ontology.server.custom_analyses.service.embed_custom_analyses")
@patch("auto_ontology.server.custom_analyses.service.fetch_database_name_for_analysis")
@patch("auto_ontology.vdb.get_semantic_vdb")
@patch("auto_ontology.utils.get_embed_params")
def test_embed_scopes_the_row_to_the_referenced_database(
    _embed_params: MagicMock,
    _vdb: MagicMock,
    fetch_database: MagicMock,
    embed: MagicMock,
) -> None:
    fetch_database.return_value = "WWI"

    service._embed_analysis("analysis-1")

    assert embed.call_count == 1
    assert embed.call_args.kwargs["database_name"] == "WWI"
    assert embed.call_args.kwargs["analysis_id"] == "analysis-1"


@patch("auto_ontology.server.custom_analyses.service.embed_custom_analyses")
@patch("auto_ontology.server.custom_analyses.service.fetch_database_name_for_analysis")
@patch("auto_ontology.vdb.get_semantic_vdb")
@patch("auto_ontology.utils.get_embed_params")
def test_unresolvable_database_still_embeds_but_warns(
    _embed_params: MagicMock,
    _vdb: MagicMock,
    fetch_database: MagicMock,
    embed: MagicMock,
) -> None:
    fetch_database.return_value = None

    service._embed_analysis("analysis-3")

    assert embed.call_count == 1
    assert embed.call_args.kwargs["database_name"] is None


@patch("auto_ontology.server.custom_analyses.service._embed_analysis")
def test_best_effort_embed_swallows_provider_failures(
    embed: MagicMock, caplog
) -> None:
    """A dead embedding provider degrades recall, it never fails the save."""
    embed.side_effect = RuntimeError("Arrearage.AccessDenied")

    with caplog.at_level(logging.WARNING):
        assert service._embed_analysis_best_effort("analysis-9") is False

    assert "could not be embedded" in caplog.text


@patch("auto_ontology.server.custom_analyses.service._embed_analysis")
def test_best_effort_embed_reports_success(embed: MagicMock) -> None:
    embed.return_value = None

    assert service._embed_analysis_best_effort("analysis-9") is True
    embed.assert_called_once_with("analysis-9")


@patch("auto_ontology.server.custom_analyses.service.get_schemas")
@patch("auto_ontology.server.custom_analyses.service.get_dialects")
@patch("auto_ontology.server.custom_analyses.service._embed_analysis_best_effort")
@patch("auto_ontology.server.custom_analyses.service.fetch_audit")
@patch("auto_ontology.server.custom_analyses.service.record_created")
@patch("auto_ontology.server.custom_analyses.service.write_transaction")
@patch("auto_ontology.server.custom_analyses.service._persist_analysis_with_sql")
@patch("auto_ontology.server.custom_analyses.service.validate_sql")
@patch("auto_ontology.server.custom_analyses.service.find_analysis_by_sql")
@patch("auto_ontology.server.custom_analyses.service.find_analysis_by_name")
def test_create_survives_an_embedding_outage(
    by_name: MagicMock,
    by_sql: MagicMock,
    _validate: MagicMock,
    persist: MagicMock,
    _tx: MagicMock,
    _record: MagicMock,
    _audit: MagicMock,
    embed: MagicMock,
    _dialects: MagicMock,
    _schemas: MagicMock,
) -> None:
    """The write is the source of truth: create returns the row even when the
    embed step (an external API) is down — see _embed_analysis_best_effort."""
    by_name.return_value = None
    by_sql.return_value = None
    persist.return_value = {"id": "a1", "name": "n", "description": "d", "sql": "SELECT 1"}
    _audit.return_value = {}
    embed.return_value = False  # provider outage, degraded not fatal

    row = service.create_custom_analysis("n", "d", "SELECT 1", created_by="u1")

    assert row["id"] == "a1"
    embed.assert_called_once_with("a1")
