# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

from auto_ontology.retrieval.kumo.catalog_gateway import catalog_payload, create_app
from fastapi.testclient import TestClient


def test_catalog_payload_removes_only_reserved_inference_config() -> None:
    body = {
        "model": "kumo-relational",
        "inference": {
            "run_mode": "fast",
            "use_prediction_time": False,
            "inference_config": {"num_estimators": 1},
        },
    }

    assert catalog_payload(body) == {
        "model": "kumo-relational",
        "inference": {
            "run_mode": "fast",
            "use_prediction_time": False,
        },
    }


def test_gateway_advertises_the_relational_model() -> None:
    paths = {route.path for route in create_app().routes}

    assert "/v1/health/ready" in paths
    assert "/v1/models" in paths
    assert "/v1/sessions" in paths
    assert "/v1/predictions" in paths


def test_predictions_without_upstream_returns_a_problem_document(
    monkeypatch,
) -> None:
    """No hardcoded upstream: an unset URL is a 503 problem document."""
    monkeypatch.setenv("NVIDIA_API_KEY", "test-key")
    monkeypatch.delenv("KUMO_CATALOG_UPSTREAM_URL", raising=False)

    response = TestClient(create_app()).post(
        "/v1/predictions", json={"model": "kumo-relational"}
    )

    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["status"] == 503
    assert "KUMO_CATALOG_UPSTREAM_URL" in body["detail"]


def test_predictions_without_api_key_still_503(monkeypatch) -> None:
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)

    response = TestClient(create_app()).post(
        "/v1/predictions", json={"model": "kumo-relational"}
    )

    assert response.status_code == 503
