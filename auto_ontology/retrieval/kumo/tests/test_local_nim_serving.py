# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""HTTP-level tests for the shim service with a fake runner.

The fake never touches sdm/torch; it records payloads and returns canned
responses or raises the errors the service must map onto the wire protocol.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from auto_ontology.retrieval.kumo.local_nim.sdm_runner import (
    MODEL_ID,
    SDMUnavailableError,
)
from auto_ontology.retrieval.kumo.local_nim.serving import create_app
from auto_ontology.retrieval.kumo.local_nim.wire import WireError


class FakeRunner:
    def __init__(self, *, unavailable=False, error=None):
        self.unavailable = unavailable
        self.error = error
        self.payloads: list[dict] = []
        self.ensure_loaded_calls = 0

    def ensure_loaded(self):
        self.ensure_loaded_calls += 1
        if self.unavailable:
            raise SDMUnavailableError("sdm/torch missing (simulated)")

    def run(self, payload):
        self.ensure_loaded()
        self.payloads.append(dict(payload))
        if self.error is not None:
            raise self.error
        predict = payload["predict"]["instance_table"]
        ids = [row[0] for row in predict["rows"]]
        return {
            "id": "resp-1",
            "model": MODEL_ID,
            "predictions": [
                {
                    "id": str(value),
                    "row_index": index,
                    "prediction": "true",
                    "probabilities": {"false": 0.25, "true": 0.75},
                }
                for index, value in enumerate(ids)
            ],
            "metadata": {"task_kind": "binary_classification"},
        }


TASK = {
    "kind": "binary_classification",
    "target": {
        "column_name": "churned",
        "dtype": "bool",
        "classes": ["false", "true"],
    },
}
SCHEMA = {
    "instance_table": {
        "columns": {
            "instance_id": {"dtype": "int64", "stype": "ID"},
            "churned": {"dtype": "bool", "stype": "categorical"},
        },
        "primary_key": "instance_id",
    },
    "related_tables": {},
    "relationships": [],
}


def _instance_table(rows):
    return {
        "format": "arrays",
        "columns": ["instance_id", "churned"],
        "rows": rows,
    }


CONTEXT = {"instance_table": _instance_table([[1, True], [2, False]])}
PREDICT = {"instance_table": _instance_table([[10, None], [11, None]])}


@pytest.fixture()
def client():
    runner = FakeRunner()
    with TestClient(create_app(runner)) as test_client:
        test_client.runner = runner  # type: ignore[attr-defined]
        yield test_client


class TestHealthAndModels:
    def test_health_ready(self, client):
        response = client.get("/v1/health/ready")
        assert response.status_code == 200
        assert response.json() == {"status": "ready"}
        assert client.runner.ensure_loaded_calls == 1

    def test_health_unavailable_is_503(self):
        runner = FakeRunner(unavailable=True)
        with TestClient(create_app(runner)) as test_client:
            response = test_client.get("/v1/health/ready")
        assert response.status_code == 503
        assert response.json()["error"]["type"] == "unavailable"

    def test_models_envelope(self, client):
        response = client.get("/v1/models")
        assert response.status_code == 200
        body = response.json()
        assert body["object"] == "list"
        assert body["data"][0]["id"] == MODEL_ID


class TestStatelessPredictions:
    def test_happy_path(self, client):
        response = client.post(
            "/v1/predictions",
            json={
                "model": MODEL_ID,
                "task": TASK,
                "schema": SCHEMA,
                "context": CONTEXT,
                "predict": PREDICT,
            },
        )
        assert response.status_code == 200
        body = response.json()
        assert body["model"] == MODEL_ID
        assert [item["id"] for item in body["predictions"]] == ["10", "11"]
        assert [item["row_index"] for item in body["predictions"]] == [0, 1]
        assert body["predictions"][0]["probabilities"] == {
            "false": 0.25,
            "true": 0.75,
        }

    def test_bad_json_is_400(self, client):
        response = client.post(
            "/v1/predictions",
            content=b"{not json",
            headers={"content-type": "application/json"},
        )
        assert response.status_code == 400
        assert (
            response.json()["error"]["type"] == "invalid_request_error"
        )

    def test_json_array_body_is_400(self, client):
        response = client.post("/v1/predictions", json=[1, 2])
        assert response.status_code == 400

    def test_wire_error_maps_501(self):
        runner = FakeRunner(
            error=WireError("task kind 'ranking' is not supported", status=501)
        )
        with TestClient(create_app(runner)) as test_client:
            response = test_client.post(
                "/v1/predictions",
                json={
                    "task": TASK,
                    "schema": SCHEMA,
                    "context": CONTEXT,
                    "predict": PREDICT,
                },
            )
        assert response.status_code == 501
        assert "not supported" in response.json()["error"]["message"]

    def test_unexpected_error_maps_500(self):
        runner = FakeRunner(error=RuntimeError("boom"))
        with TestClient(create_app(runner)) as test_client:
            response = test_client.post(
                "/v1/predictions",
                json={
                    "task": TASK,
                    "schema": SCHEMA,
                    "context": CONTEXT,
                    "predict": PREDICT,
                },
            )
        assert response.status_code == 500
        body = response.json()
        assert body["error"]["type"] == "internal_error"
        assert "boom" in body["error"]["message"]

    def test_engine_value_error_maps_422(self):
        # The vendored engine rejects single-table payloads (and similar
        # structurally-valid-but-unprocessable requests) with a bare
        # ValueError; the shim must surface that as a 422 problem, not a 500.
        runner = FakeRunner(
            error=ValueError("'_KumoRelational' requires related tables")
        )
        with TestClient(create_app(runner)) as test_client:
            response = test_client.post(
                "/v1/predictions",
                json={
                    "task": TASK,
                    "schema": SCHEMA,
                    "context": CONTEXT,
                    "predict": PREDICT,
                },
            )
        assert response.status_code == 422
        body = response.json()
        assert body["error"]["type"] == "unprocessable_request"
        assert "requires related tables" in body["error"]["message"]

    def test_engine_key_error_maps_422(self):
        runner = FakeRunner(error=KeyError("missing_column"))
        with TestClient(create_app(runner)) as test_client:
            response = test_client.post(
                "/v1/predictions",
                json={
                    "task": TASK,
                    "schema": SCHEMA,
                    "context": CONTEXT,
                    "predict": PREDICT,
                },
            )
        assert response.status_code == 422
        body = response.json()
        assert body["error"]["type"] == "unprocessable_request"
        assert "missing_column" in body["error"]["message"]

    def test_unavailable_runner_maps_503(self):
        runner = FakeRunner(unavailable=True)
        with TestClient(create_app(runner)) as test_client:
            response = test_client.post(
                "/v1/predictions",
                json={
                    "task": TASK,
                    "schema": SCHEMA,
                    "context": CONTEXT,
                    "predict": PREDICT,
                },
            )
        assert response.status_code == 503


class TestSessions:
    def test_create_requires_sections(self, client):
        response = client.post("/v1/sessions", json={"task": TASK})
        assert response.status_code == 400
        assert "schema" in response.json()["error"]["message"]

    def test_session_lifecycle(self, client):
        created = client.post(
            "/v1/sessions",
            json={"task": TASK, "schema": SCHEMA, "context": CONTEXT},
        )
        assert created.status_code == 200
        session_id = created.json()["session_id"]
        assert session_id

        response = client.post(
            f"/v1/sessions/{session_id}/predictions",
            json={"predict": PREDICT, "output": {"fields": ["prediction"]}},
        )
        assert response.status_code == 200
        # The runner saw the merged payload: session context + request predict.
        payload = client.runner.payloads[-1]
        assert payload["task"] == TASK
        assert payload["schema"] == SCHEMA
        assert payload["context"] == CONTEXT
        assert payload["predict"] == PREDICT
        assert payload["output"] == {"fields": ["prediction"]}

        deleted = client.delete(f"/v1/sessions/{session_id}")
        assert deleted.status_code == 204
        assert deleted.content == b""
        # DELETE is idempotent, and the session is gone afterwards.
        assert client.delete(f"/v1/sessions/{session_id}").status_code == 204
        gone = client.post(
            f"/v1/sessions/{session_id}/predictions", json={"predict": PREDICT}
        )
        assert gone.status_code == 404

    def test_unknown_session_is_404(self, client):
        response = client.post(
            "/v1/sessions/does-not-exist/predictions",
            json={"predict": PREDICT},
        )
        assert response.status_code == 404
        assert response.json()["error"]["type"] == "invalid_request_error"

    def test_lru_eviction(self, monkeypatch):
        monkeypatch.setenv("KUMO_LOCAL_NIM_MAX_SESSIONS", "2")
        runner = FakeRunner()
        with TestClient(create_app(runner)) as test_client:
            ids = []
            for _ in range(3):
                created = test_client.post(
                    "/v1/sessions",
                    json={
                        "task": TASK,
                        "schema": SCHEMA,
                        "context": CONTEXT,
                    },
                )
                ids.append(created.json()["session_id"])
            # Oldest session was evicted; the two newer ones survive.
            evicted = test_client.post(
                f"/v1/sessions/{ids[0]}/predictions",
                json={"predict": PREDICT},
            )
            assert evicted.status_code == 404
            alive = test_client.post(
                f"/v1/sessions/{ids[2]}/predictions",
                json={"predict": PREDICT},
            )
            assert alive.status_code == 200

    def test_session_predict_bad_json_is_400(self, client):
        created = client.post(
            "/v1/sessions",
            json={"task": TASK, "schema": SCHEMA, "context": CONTEXT},
        )
        session_id = created.json()["session_id"]
        response = client.post(
            f"/v1/sessions/{session_id}/predictions",
            content=b"nope",
            headers={"content-type": "application/json"},
        )
        assert response.status_code == 400
