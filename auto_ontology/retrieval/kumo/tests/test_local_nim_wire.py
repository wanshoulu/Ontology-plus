# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for the shim's NIM wire decoder (no sdm/torch/fastapi)."""

from __future__ import annotations

import pytest

from auto_ontology.retrieval.kumo.local_nim import wire
from auto_ontology.retrieval.kumo.local_nim.wire import WireError


def _table(rows, columns=("instance_id", "amount"), fmt="arrays"):
    return {"format": fmt, "columns": list(columns), "rows": [list(r) for r in rows]}


SPEC = {
    "instance_id": {"dtype": "int64", "stype": "ID"},
    "amount": {"dtype": "float64"},
}


class TestDecodeTable:
    def test_schema_spec_is_authoritative(self):
        table = wire.decode_table(
            _table([(1, 2.5), (2, None)]),
            name="instance",
            where="t",
            columns_spec=SPEC,
            primary_key="instance_id",
        )
        assert table.columns == ("instance_id", "amount")
        assert table.dtypes == {"instance_id": "int64", "amount": "float64"}
        assert table.stypes == {"instance_id": "ID"}  # only spec'd stypes
        assert table.data["amount"] == [2.5, None]
        assert table.num_rows == 2
        assert table.primary_key == "instance_id"

    def test_inference_without_spec(self):
        table = wire.decode_table(
            _table([(True, 3, 1.5, ["a"], "2024-01-02T03:04:05.000006Z")],
                   columns=("b", "i", "f", "l", "s")),
            name="instance",
            where="t",
        )
        assert table.dtypes == {
            "b": "bool",
            "i": "int64",
            "f": "float64",
            "l": "stringlist",
            "s": "string",
        }
        assert table.stypes == {}
        # Wire timestamps stay verbatim strings, including the UTC suffix.
        assert table.data["s"] == ["2024-01-02T03:04:05.000006Z"]

    def test_bad_cell_raises(self):
        with pytest.raises(WireError, match="cannot decode"):
            wire.decode_table(
                _table([("not-an-int", 1.0)]),
                name="instance",
                where="t",
                columns_spec=SPEC,
            )

    def test_wrong_format(self):
        with pytest.raises(WireError, match="unsupported table format"):
            wire.decode_table(
                _table([(1, 2.0)], fmt="records"), name="i", where="t"
            )

    def test_row_arity(self):
        with pytest.raises(WireError, match="expected 2"):
            wire.decode_table(
                _table([(1,)]), name="i", where="t", columns_spec=SPEC
            )

    def test_duplicate_columns(self):
        with pytest.raises(WireError, match="duplicate column names"):
            wire.decode_table(
                _table([(1, 2)], columns=("a", "a")), name="i", where="t"
            )

    def test_unknown_dtype_in_spec(self):
        with pytest.raises(WireError, match="unknown wire dtype"):
            wire.decode_table(
                _table([(1, 2.0)]),
                name="i",
                where="t",
                columns_spec={"instance_id": {"dtype": "int32"}},
            )

    def test_column_and_slicing(self):
        table = wire.decode_table(
            _table([(1, 1.0), (2, 2.0), (3, 3.0)]),
            name="i",
            where="t",
            columns_spec=SPEC,
        )
        assert table.column("instance_id", where="t") == [1, 2, 3]
        with pytest.raises(WireError, match="missing"):
            table.column("nope", where="t")
        trimmed = table.without_columns(["amount"])
        assert trimmed.columns == ("instance_id",)
        assert trimmed.data == {"instance_id": [1, 2, 3]}
        sliced = table.slice_rows(1, 3)
        assert sliced.data["amount"] == [2.0, 3.0]


class TestParseTask:
    def test_binary_classification(self):
        task = wire.parse_task(
            {
                "kind": "binary_classification",
                "target": {
                    "column_name": "churned",
                    "dtype": "bool",
                    "classes": ["false", "true"],
                    "positive_class": "true",
                },
                "entity_table_names": ["customers"],
            }
        )
        assert task.is_classification
        assert task.sdm_task == "classification"
        assert task.classes == ("false", "true")
        assert task.positive_class == "true"
        assert task.entity_table_names == ("customers",)
        assert task.target_dtype == "bool"

    def test_regression(self):
        task = wire.parse_task(
            {"kind": "regression", "target": {"column_name": "amount"}}
        )
        assert not task.is_classification
        assert task.sdm_task == "regression"
        assert task.classes is None

    def test_unsupported_kind_is_501_on_sdm_task(self):
        task = wire.parse_task({"kind": "temporal_link_prediction"})
        assert task.kind in ("temporal_link_prediction",)
        assert task.kind not in wire.supported_task_kinds()
        with pytest.raises(WireError) as excinfo:
            _ = task.sdm_task
        assert excinfo.value.status == 501

    def test_missing_target_column_is_none(self):
        task = wire.parse_task({"kind": "regression", "target": {}})
        assert task.target_column is None

    def test_bad_spec_types(self):
        with pytest.raises(WireError, match="task.target"):
            wire.parse_task({"kind": "regression", "target": "oops"})
        with pytest.raises(WireError, match="classes"):
            wire.parse_task(
                {
                    "kind": "regression",
                    "target": {"column_name": "x", "classes": "notalist"},
                }
            )


class TestParseRelationships:
    def test_split_task_links_from_fks(self):
        parsed = wire.parse_relationships(
            [
                {  # task link: no source_table
                    "source_columns": ["entity_ref_customer"],
                    "target_table": "customers",
                    "target_columns": ["customer_id"],
                },
                {  # FK join
                    "source_table": "orders",
                    "source_columns": ["customer_id"],
                    "target_table": "customers",
                    "target_columns": ["customer_id"],
                },
            ]
        )
        assert parsed.task_links == (
            {
                "task_columns": ["entity_ref_customer"],
                "table": "customers",
                "table_columns": ["customer_id"],
            },
        )
        assert parsed.relationships == (
            {
                "left_table": "orders",
                "left_columns": ["customer_id"],
                "right_table": "customers",
                "right_columns": ["customer_id"],
            },
        )

    def test_validation_errors(self):
        with pytest.raises(WireError, match="needs target_table"):
            wire.parse_relationships([{"target_columns": ["a"]}])
        with pytest.raises(WireError, match="task link"):
            wire.parse_relationships([{"target_table": "t", "target_columns": ["a"]}])
        with pytest.raises(WireError, match="relationship"):
            wire.parse_relationships(
                [
                    {
                        "source_table": "s",
                        "target_table": "t",
                        "target_columns": ["a"],
                    }
                ]
            )
        with pytest.raises(WireError, match="expected an object"):
            wire.parse_relationships(["nope"])
