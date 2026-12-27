# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""``ontology_grounding_enabled``: the schema-only arm switch for evaluation.

When off, the react agent may still search physical tables and columns, but
no term, column/SQL attribute, certified definition or saved custom analysis
reaches it — neither through ``retrieve`` nor through the information view,
which resolves its search labels through the same ``resolve_kinds``. When on
(the registry default), nothing changes.
"""

from __future__ import annotations

from auto_ontology.catalog.constants import Labels
from auto_ontology.infra.feature_flags import get_flag
from auto_ontology.retrieval.text_to_sql.react import catalog, information
from auto_ontology.semantic.constants import (
    LABEL_COLUMN_ATTRIBUTE,
    LABEL_SQL_ATTRIBUTE,
    LABEL_TERM,
)

ENV = "ONTOLOGY_GROUNDING_ENABLED"


class TestRegistry:
    def test_flag_is_registered_and_on_by_default(self):
        flag = get_flag("ontology_grounding_enabled")
        assert flag.default is True
        assert flag.env == ENV


class TestResolveKinds:
    def test_schema_only_when_disabled(self, monkeypatch):
        monkeypatch.setenv(ENV, "0")
        assert catalog.resolve_kinds(None) == [Labels.TABLE, Labels.COLUMN]
        assert catalog.resolve_kinds(
            ["term", "attribute", "definition", "analysis"]
        ) == [Labels.TABLE, Labels.COLUMN]

    def test_unknown_kinds_fall_back_to_physical_when_disabled(self, monkeypatch):
        monkeypatch.setenv(ENV, "0")
        assert catalog.resolve_kinds(["nonsense"]) == [Labels.TABLE, Labels.COLUMN]

    def test_semantic_labels_survive_when_enabled(self, monkeypatch):
        monkeypatch.setenv(ENV, "1")
        assert catalog.resolve_kinds(["term"]) == [LABEL_TERM]
        labels = catalog.resolve_kinds(None)
        assert LABEL_TERM in labels
        assert LABEL_COLUMN_ATTRIBUTE in labels
        assert LABEL_SQL_ATTRIBUTE in labels


class TestListAll:
    def test_never_lists_terms_when_disabled(self, monkeypatch):
        monkeypatch.setenv(ENV, "0")

        def no_terms(ctx):
            raise AssertionError("terms leaked into the schema-only arm")

        monkeypatch.setattr(information, "_database_terms", no_terms)
        monkeypatch.setattr(information, "_schema_ids", lambda ctx: [])
        assert information._list_all(None, ["term"]) == "No tables found."
