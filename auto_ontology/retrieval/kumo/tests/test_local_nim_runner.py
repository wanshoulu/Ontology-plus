# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Unit tests for the SDM adapter: pure helpers, request validation and an
end-to-end ``run()`` against a stubbed SDM (no torch/sdm import needed)."""

from __future__ import annotations

from types import SimpleNamespace

import pandas as pd
import pytest

from auto_ontology.retrieval.kumo.local_nim import wire
from auto_ontology.retrieval.kumo.local_nim.sdm_runner import (
    MODEL_ID,
    SDMRunner,
    SDMUnavailableError,
    canonical_label,
    sdm_stype_for,
    strip_timestamp_z,
)
from auto_ontology.retrieval.kumo.local_nim.wire import WireError


class TestStypeMapping:
    @pytest.mark.parametrize(
        ("dtype", "override", "expected"),
        [
            ("int64", "ID", "id"),
            ("int64", "id", "id"),
            ("string", "timestamp", "datetime"),
            ("string", "text", "categorical"),
            ("float64", "numerical", "numerical"),
            ("string", "categorical", "categorical"),
            # No SDM equivalent -> column gets dropped.
            ("string", "multicategorical", None),
            ("string", "sequence", None),
            ("string", "unsupported", None),
            # No stype in the schema: fall back to the wire dtype.
            ("bool", None, "categorical"),
            ("int64", None, "numerical"),
            ("float32", None, "numerical"),
            ("float64", None, "numerical"),
            ("string", None, "categorical"),
            ("timestamp[us]", None, "datetime"),
            ("stringlist", None, None),
            ("", None, None),
        ],
    )
    def test_sdm_stype_for(self, dtype, override, expected):
        assert sdm_stype_for(dtype, override) == expected

    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            ("2024-01-02T03:04:05.000006Z", "2024-01-02T03:04:05.000006"),
            ("2024-01-02T03:04:05z", "2024-01-02T03:04:05"),
            ("2024-01-02T03:04:05", "2024-01-02T03:04:05"),
            ("", ""),
            (None, None),
            (5, 5),
        ],
    )
    def test_strip_timestamp_z(self, value, expected):
        assert strip_timestamp_z(value) == expected

    def test_canonical_label(self):
        classes = ("false", "true")
        assert canonical_label("True", classes) == "true"
        assert canonical_label("False", classes) == "false"
        assert canonical_label("true", classes) == "true"
        assert canonical_label("TRUE", classes) == "true"
        assert canonical_label("True", None) == "True"
        assert canonical_label("mystery", classes) == "mystery"
        exact = ("A", "a")
        assert canonical_label("A", exact) == "A"  # exact match wins


# -- stubbed SDM ----------------------------------------------------------


class _FakeTensor:
    def __init__(self, data):
        self.data = dict(data)

    @classmethod
    def from_columns(cls, data, stypes=None):
        return cls(data)

    def drop_columns(self, names):
        drop = set(names)
        return _FakeTensor(
            {k: v for k, v in self.data.items() if k not in drop}
        )

    def __getitem__(self, key):
        if isinstance(key, tuple) and len(key) == 2 and key[0] == slice(None):
            return list(self.data[key[1]])
        raise AssertionError(f"unexpected tensor index {key!r}")


def _stubbed_runner(frame, captured, **kwargs):
    runner = SDMRunner(seed=7, **kwargs)
    runner._loaded = True
    runner._torch = SimpleNamespace(
        manual_seed=lambda seed: None,
        Generator=lambda: SimpleNamespace(manual_seed=lambda seed: None),
    )
    runner._table_tensor = _FakeTensor
    runner._related_tables = lambda tables, relationships, task_links: (
        SimpleNamespace(
            tables=tables, relationships=relationships, task_links=task_links
        )
    )

    class _Output:
        def to_pandas(self):
            return frame

    def factory(task, pretrained):
        captured["init"] = {"task": task, "pretrained": pretrained}

        def model(**call):
            if (
                "num_estimators" in call
                and captured.get("reject_num_estimators")
            ):
                raise TypeError("unexpected keyword 'num_estimators'")
            captured["call"] = call
            return _Output()

        return model

    runner._kumo_relational = factory
    return runner


INSTANCE_SPEC = {
    "instance_id": {"dtype": "int64", "stype": "ID"},
    "entity_ref_customer": {"dtype": "int64", "stype": "ID"},
    "churned": {"dtype": "bool", "stype": "categorical"},
}
INSTANCE_COLUMNS = ["instance_id", "entity_ref_customer", "churned"]
BINARY_TASK = {
    "kind": "binary_classification",
    "target": {
        "column_name": "churned",
        "dtype": "bool",
        "classes": ["false", "true"],
        "positive_class": "true",
    },
    "entity_table_names": ["customers"],
}


def _payload(ctx_rows, qry_rows, task=None, **extra):
    body = {
        "model": MODEL_ID,
        "task": task or BINARY_TASK,
        "schema": {
            "instance_table": {
                "columns": INSTANCE_SPEC,
                "primary_key": "instance_id",
            },
            "related_tables": {},
            "relationships": [],
        },
        "context": {
            "instance_table": {
                "format": "arrays",
                "columns": INSTANCE_COLUMNS,
                "rows": ctx_rows,
            },
            "related_tables": {},
        },
        "predict": {
            "instance_table": {
                "format": "arrays",
                "columns": INSTANCE_COLUMNS,
                "rows": qry_rows,
            },
            "related_tables": {},
        },
    }
    body.update(extra)
    return body


CTX_ROWS = [[1, 10, True], [2, 10, False], [3, 11, True]]
QRY_ROWS = [[100, 10, None], [101, 11, None]]


class TestRunClassification:
    def test_end_to_end_binary(self):
        captured: dict = {}
        frame = pd.DataFrame({"False": [0.9, 0.2], "True": [0.1, 0.8]})
        runner = _stubbed_runner(frame, captured)
        response = runner.run(_payload(CTX_ROWS, QRY_ROWS))

        assert response["model"] == MODEL_ID
        assert response["metadata"] == {
            "task_kind": "binary_classification"
        }
        assert captured["init"]["task"] == "classification"
        predictions = response["predictions"]
        assert [item["id"] for item in predictions] == ["100", "101"]
        assert [item["row_index"] for item in predictions] == [0, 1]
        assert predictions[0]["prediction"] == "false"
        assert predictions[1]["prediction"] == "true"
        assert predictions[0]["probabilities"] == pytest.approx(
            {"false": 0.9, "true": 0.1}
        )
        assert predictions[1]["probabilities"] == pytest.approx(
            {"false": 0.2, "true": 0.8}
        )
        # The query tensor never sees the target column.
        call = captured["call"]
        assert set(call["x_query"].data) == {
            "instance_id",
            "entity_ref_customer",
        }
        assert set(call["x_context"].data) == {
            "instance_id",
            "entity_ref_customer",
        }
        assert call["y_context"] == [True, False, True]
        assert call["num_hops"] == 1

    def test_non_finite_probability_is_internal_error(self):
        captured: dict = {}
        frame = pd.DataFrame(
            {"False": [float("nan"), 0.2], "True": [0.1, 0.8]}
        )
        runner = _stubbed_runner(frame, captured)
        with pytest.raises(RuntimeError, match="non-finite"):
            runner.run(_payload(CTX_ROWS, QRY_ROWS))

    def test_row_count_mismatch_is_internal_error(self):
        captured: dict = {}
        frame = pd.DataFrame({"False": [0.9], "True": [0.1]})
        runner = _stubbed_runner(frame, captured)
        with pytest.raises(RuntimeError, match="rows"):
            runner.run(_payload(CTX_ROWS, QRY_ROWS))

    def test_fields_are_respected(self):
        captured: dict = {}
        frame = pd.DataFrame({"False": [0.9, 0.2], "True": [0.1, 0.8]})
        runner = _stubbed_runner(frame, captured)
        response = runner.run(
            _payload(
                CTX_ROWS,
                QRY_ROWS,
                output={"fields": ["prediction"]},
            )
        )
        item = response["predictions"][0]
        assert "probabilities" not in item
        assert item["prediction"] == "false"


class TestRunRegression:
    REGRESSION_TASK = {
        "kind": "regression",
        "target": {"column_name": "churned", "dtype": "float64"},
    }
    REGRESSION_SPEC = dict(INSTANCE_SPEC)
    REGRESSION_SPEC["churned"] = {"dtype": "float64", "stype": "numerical"}

    def _regression_payload(self, **extra):
        payload = _payload(
            [[1, 10, 1.5], [2, 11, 2.5]],
            [[100, 10, None]],
            task=self.REGRESSION_TASK,
            **extra,
        )
        payload["schema"]["instance_table"]["columns"] = self.REGRESSION_SPEC
        return payload

    def test_quantiles_fields(self):
        captured: dict = {}
        frame = pd.DataFrame({"q100": [1.0], "q500": [2.0], "q900": [3.0]})
        runner = _stubbed_runner(frame, captured)
        response = runner.run(
            self._regression_payload(output={"fields": ["quantiles"]})
        )
        assert captured["init"]["task"] == "regression"
        assert response["metadata"] == {
            "task_kind": "regression",
            "output_type": "quantiles",
        }
        item = response["predictions"][0]
        assert item["prediction"] == 2.0  # q500 = median
        assert item["quantiles"] == {"q100": 1.0, "q500": 2.0, "q900": 3.0}

    def test_default_fields_median(self):
        captured: dict = {}
        frame = pd.DataFrame({"q100": [1.0], "q500": [2.0], "q900": [3.0]})
        runner = _stubbed_runner(frame, captured)
        response = runner.run(self._regression_payload())
        assert response["metadata"]["output_type"] == "median"
        item = response["predictions"][0]
        assert item["prediction"] == 2.0
        assert "quantiles" not in item

    def test_num_estimators_passthrough_and_clamp(self):
        captured: dict = {}
        frame = pd.DataFrame({"q500": [2.0]})
        runner = _stubbed_runner(frame, captured)
        runner.run(
            self._regression_payload(
                inference={
                    "inference_config": {"kind": "regression", "num_estimators": 5}
                }
            )
        )
        assert captured["call"]["num_estimators"] == 5

        captured.clear()
        runner.run(
            self._regression_payload(
                inference={"inference_config": {"num_estimators": 500}}
            )
        )
        assert captured["call"]["num_estimators"] == 64  # clamped

    def test_num_estimators_typeerror_falls_back(self):
        captured: dict = {"reject_num_estimators": True}
        frame = pd.DataFrame({"q500": [2.0]})
        runner = _stubbed_runner(frame, captured)
        response = runner.run(
            self._regression_payload(
                inference={"inference_config": {"num_estimators": 3}}
            )
        )
        assert response["predictions"][0]["prediction"] == 2.0
        assert "num_estimators" not in captured["call"]


class TestRunRelatedTables:
    CUSTOMER_SPEC = {
        "customer_id": {"dtype": "int64", "stype": "ID"},
        "signup": {"dtype": "timestamp[us]", "stype": "timestamp"},
        "segment": {"dtype": "string"},
    }

    def _payload_with_related(self):
        payload = _payload(CTX_ROWS, QRY_ROWS)
        customers = {
            "format": "arrays",
            "columns": ["customer_id", "signup", "segment"],
            "rows": [
                [10, "2020-01-01T00:00:00.000000Z", "gold"],
                [11, "2021-06-01T00:00:00.000000Z", "silver"],
            ],
        }
        payload["schema"]["related_tables"] = {
            "customers": {"columns": self.CUSTOMER_SPEC}
        }
        payload["schema"]["relationships"] = [
            {
                "source_columns": ["entity_ref_customer"],
                "target_table": "customers",
                "target_columns": ["customer_id"],
            }
        ]
        payload["context"]["related_tables"] = {"customers": customers}
        payload["predict"]["related_tables"] = {"customers": customers}
        return payload

    def test_related_tables_reach_sdm(self):
        captured: dict = {}
        frame = pd.DataFrame({"False": [0.9, 0.2], "True": [0.1, 0.8]})
        runner = _stubbed_runner(frame, captured)
        runner.run(self._payload_with_related())
        call = captured["call"]
        rt = call["related_context_tables"]
        assert set(rt.tables) == {"customers"}
        tensor = rt.tables["customers"]
        # Timestamps lose the wire's trailing Z before SDM parses them.
        assert tensor.data["signup"] == [
            "2020-01-01T00:00:00.000000",
            "2021-06-01T00:00:00.000000",
        ]
        assert rt.task_links == (
            {
                "task_columns": ("entity_ref_customer",),
                "table": "customers",
                "table_columns": ("customer_id",),
            },
        )
        assert rt.relationships == ()
        assert call["related_query_tables"] is not None


class TestRunValidation:
    def test_payload_must_be_mapping(self):
        runner = _stubbed_runner(pd.DataFrame(), {})
        with pytest.raises(WireError):
            runner.run(["not", "a", "mapping"])

    def test_missing_sections(self):
        runner = _stubbed_runner(pd.DataFrame(), {})
        for section in ("task", "schema", "context", "predict"):
            payload = _payload(CTX_ROWS, QRY_ROWS)
            del payload[section]
            with pytest.raises(WireError, match=section):
                runner.run(payload)

    def test_unsupported_kind_is_501(self):
        runner = _stubbed_runner(pd.DataFrame(), {})
        payload = _payload(CTX_ROWS, QRY_ROWS, task={"kind": "ranking"})
        with pytest.raises(WireError) as excinfo:
            runner.run(payload)
        assert excinfo.value.status == 501

    def test_missing_target_column(self):
        runner = _stubbed_runner(pd.DataFrame(), {})
        payload = _payload(
            CTX_ROWS, QRY_ROWS, task={"kind": "regression", "target": {}}
        )
        with pytest.raises(WireError, match="column_name"):
            runner.run(payload)

    def test_target_not_decodable(self):
        runner = _stubbed_runner(pd.DataFrame(), {})
        payload = _payload(CTX_ROWS, QRY_ROWS)
        payload["task"] = dict(BINARY_TASK)
        payload["task"]["target"] = dict(BINARY_TASK["target"])
        payload["task"]["target"]["column_name"] = "ghost"
        with pytest.raises(WireError, match="target column"):
            runner.run(payload)

    def test_asymmetric_related_tables(self):
        runner = _stubbed_runner(pd.DataFrame(), {})
        payload = _payload(CTX_ROWS, QRY_ROWS)
        payload["context"]["related_tables"] = {
            "customers": {
                "format": "arrays",
                "columns": ["customer_id"],
                "rows": [[10]],
            }
        }
        with pytest.raises(WireError, match="pair"):
            runner.run(payload)

    def test_ensure_loaded_raises_when_sdm_missing(self, monkeypatch):
        runner = SDMRunner()
        import builtins

        real_import = builtins.__import__

        def broken_import(name, *args, **kwargs):
            if name == "torch" or name.startswith("sdm"):
                raise ImportError("simulated missing dependency")
            return real_import(name, *args, **kwargs)

        monkeypatch.setattr(builtins, "__import__", broken_import)
        with pytest.raises(SDMUnavailableError, match="not importable"):
            runner.ensure_loaded()


class TestOutputFieldsAndEstimators:
    def test_output_fields_defaults(self):
        task = wire.parse_task(BINARY_TASK)
        assert SDMRunner._output_fields({}, task) == frozenset(
            {"prediction", "probabilities"}
        )
        regression = wire.parse_task(
            {"kind": "regression", "target": {"column_name": "x"}}
        )
        assert SDMRunner._output_fields({}, regression) == frozenset(
            {"prediction"}
        )
        assert SDMRunner._output_fields(
            {"output": {"fields": ["prediction", "embeddings"]}}, task
        ) == frozenset({"prediction", "embeddings"})

    def test_num_estimators_units(self):
        runner = SDMRunner()
        assert runner._num_estimators_for({}) is None
        assert (
            runner._num_estimators_for(
                {"inference": {"inference_config": {"num_estimators": 7}}}
            )
            == 7
        )
        assert (
            runner._num_estimators_for(
                {"inference": {"inference_config": {"num_estimators": "9"}}}
            )
            == 9
        )
        # bools are ints in Python but not estimator counts.
        assert (
            runner._num_estimators_for(
                {"inference": {"inference_config": {"num_estimators": True}}}
            )
            is None
        )
        assert (
            runner._num_estimators_for(
                {"inference": {"inference_config": {"num_estimators": 0}}}
            )
            == 1
        )
