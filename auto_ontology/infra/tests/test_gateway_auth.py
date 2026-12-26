# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

from __future__ import annotations

import time

import pytest
from fastapi import FastAPI, WebSocket
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from auto_ontology.infra.gateway_auth import (
    GATEWAY_TOKEN_HEADER,
    INTERNAL_USER_HEADER,
    GatewayAuthMiddleware,
    gateway_headers,
    gateway_token,
    gateway_token_v2,
    require_gateway_secret,
    verify_gateway_token,
)


@pytest.fixture
def secret(monkeypatch: pytest.MonkeyPatch) -> str:
    monkeypatch.setenv("AUTH_SECRET", "a-long-test-secret")
    return "a-long-test-secret"


@pytest.fixture
def client(secret: str) -> TestClient:
    app = FastAPI()
    app.add_middleware(GatewayAuthMiddleware, exempt_paths=("/health",))

    @app.get("/health")
    def health() -> dict:
        return {"status": "ok"}

    @app.get("/data")
    def data() -> dict:
        return {"ok": True}

    @app.websocket("/socket")
    async def socket(websocket: WebSocket) -> None:
        await websocket.accept()
        await websocket.send_text("hello")
        await websocket.close()

    @app.post("/write")
    def write() -> dict:
        return {"written": True}

    return TestClient(app)


def test_token_is_derived_not_the_secret(secret: str) -> None:
    token = gateway_token()
    assert token is not None
    assert token != secret
    assert secret not in token
    assert gateway_token() == token


def test_token_changes_with_the_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AUTH_SECRET", "one")
    first = gateway_token()
    monkeypatch.setenv("AUTH_SECRET", "two")
    assert gateway_token() != first


def test_no_secret_means_no_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AUTH_SECRET", raising=False)
    assert gateway_token() is None
    assert gateway_headers() == {}
    with pytest.raises(RuntimeError, match="AUTH_SECRET"):
        require_gateway_secret()


def test_blank_secret_is_treated_as_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AUTH_SECRET", "   ")
    assert gateway_token() is None


def test_request_without_a_token_is_refused(client: TestClient) -> None:
    response = client.get("/data")
    assert response.status_code == 401
    assert response.json() == {"detail": "Gateway authentication required"}


def test_write_without_a_token_is_refused_even_with_a_user_header(
    client: TestClient,
) -> None:
    response = client.post("/write", headers={"x-auto-ontology-user-id": "admin-1"})
    assert response.status_code == 401


def test_wrong_token_is_refused(client: TestClient) -> None:
    response = client.get("/data", headers={GATEWAY_TOKEN_HEADER: "nope"})
    assert response.status_code == 401


def test_secret_itself_is_not_accepted_as_the_token(
    client: TestClient, secret: str
) -> None:
    response = client.get("/data", headers={GATEWAY_TOKEN_HEADER: secret})
    assert response.status_code == 401


def test_non_ascii_token_is_refused_not_an_error(client: TestClient) -> None:
    response = client.get(
        "/data", headers={GATEWAY_TOKEN_HEADER.encode(): "é".encode("latin-1")}
    )
    assert response.status_code == 401


def test_valid_token_passes(client: TestClient) -> None:
    response = client.get("/data", headers=gateway_headers())
    assert response.status_code == 200
    assert client.post("/write", headers=gateway_headers()).status_code == 200


def test_health_paths_need_no_token(client: TestClient) -> None:
    assert client.get("/health").status_code == 200


def test_exemption_is_exact(client: TestClient) -> None:
    assert client.get("/health/extra").status_code == 401


def test_secret_unset_at_request_time_refuses_everything(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = gateway_headers()
    monkeypatch.delenv("AUTH_SECRET")
    assert client.get("/data", headers=headers).status_code == 401


def test_token_matches_the_frontend_derivation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The same vector is asserted in frontend/lib/server/gatewayAuth.test.ts.
    monkeypatch.setenv("AUTH_SECRET", "a-long-test-secret")
    assert (
        gateway_token()
        == "1c25e07888233181080913d6a290a98c88f17ace4cf8b4360fb4a20bf7d88fc1"
    )


def test_v2_token_matches_the_frontend_derivation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The same vector is asserted in frontend/lib/server/gatewayAuth.test.ts.
    # If either side changes the v2 message layout, both tests fail together.
    monkeypatch.setenv("AUTH_SECRET", "a-long-test-secret")
    assert (
        gateway_token_v2("user-1", now=1767140000) == "v2.1767140000."
        "c0494880275d7d72c54647b2ac78f50ff92ec9e829704eb74bd1975a2e60bf99"
    )


def test_v2_token_passes_with_its_user(client: TestClient) -> None:
    token = gateway_token_v2("user-1")
    assert token is not None
    response = client.get(
        "/data",
        headers={GATEWAY_TOKEN_HEADER: token, INTERNAL_USER_HEADER: "user-1"},
    )
    assert response.status_code == 200


def test_v2_token_for_another_user_is_refused(client: TestClient) -> None:
    # The whole point of v2: a token leaked from one user's request does not
    # authenticate a request that claims to be someone else.
    token = gateway_token_v2("user-1")
    assert token is not None
    response = client.get(
        "/data",
        headers={GATEWAY_TOKEN_HEADER: token, INTERNAL_USER_HEADER: "user-2"},
    )
    assert response.status_code == 401


def test_anonymous_v2_token_is_refused_when_a_user_header_rides_along(
    client: TestClient,
) -> None:
    token = gateway_token_v2()
    assert token is not None
    response = client.get(
        "/data",
        headers={GATEWAY_TOKEN_HEADER: token, INTERNAL_USER_HEADER: "user-1"},
    )
    assert response.status_code == 401


def test_v2_token_expires(client: TestClient) -> None:
    stale = gateway_token_v2("user-1", now=int(time.time()) - 3000)
    assert stale is not None
    response = client.get(
        "/data",
        headers={GATEWAY_TOKEN_HEADER: stale, INTERNAL_USER_HEADER: "user-1"},
    )
    assert response.status_code == 401


def test_v2_skew_window_is_configurable(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("GATEWAY_TOKEN_MAX_SKEW_SECONDS", "7200")
    stale = gateway_token_v2("user-1", now=int(time.time()) - 3000)
    assert stale is not None
    response = client.get(
        "/data",
        headers={GATEWAY_TOKEN_HEADER: stale, INTERNAL_USER_HEADER: "user-1"},
    )
    assert response.status_code == 200


def test_malformed_v2_tokens_are_refused_not_errors(client: TestClient) -> None:
    for bad in ("v2.", "v2.nots-an-int.deadbeef", "v2.1767140000", "v2..", "v2.1.2.3"):
        response = client.get("/data", headers={GATEWAY_TOKEN_HEADER: bad})
        assert response.status_code == 401, bad


def test_legacy_token_is_refused_once_the_switch_is_off(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("GATEWAY_ALLOW_LEGACY_TOKEN", "0")
    legacy = gateway_token()
    assert legacy is not None
    assert (
        client.get("/data", headers={GATEWAY_TOKEN_HEADER: legacy}).status_code == 401
    )
    # v2 still passes — the switch only retires the constant token.
    assert client.get("/data", headers=gateway_headers()).status_code == 200


def test_verify_rejects_without_a_secret(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("AUTH_SECRET", raising=False)
    assert verify_gateway_token("v2.1767140000.abcd", "") is False
    assert verify_gateway_token("", "") is False


def test_verify_honors_the_now_override(secret: str) -> None:
    token = gateway_token_v2("user-1", now=1767140000)
    assert token is not None
    assert verify_gateway_token(token, "user-1", now=1767140000) is True
    assert verify_gateway_token(token, "user-1", now=1767140000 + 301) is False
    assert verify_gateway_token(token, "user-1", now=1767140000 - 301) is False
    assert verify_gateway_token(token, "", now=1767140000) is False


def test_websocket_without_a_token_is_refused_before_it_is_accepted(
    client: TestClient,
) -> None:
    with pytest.raises(WebSocketDisconnect) as refused:
        with client.websocket_connect("/socket"):
            pass
    assert refused.value.code == 1008


def test_websocket_with_the_token_connects(client: TestClient) -> None:
    with client.websocket_connect("/socket", headers=gateway_headers()) as socket:
        assert socket.receive_text() == "hello"


def test_websocket_is_not_covered_by_the_http_exemption(client: TestClient) -> None:
    # `/health` is only an HTTP route here, so an exempted socket would be closed
    # by Starlette with 1000 (unmatched route). 1008 is the gate's own refusal.
    with pytest.raises(WebSocketDisconnect) as refused:
        with client.websocket_connect("/health"):
            pass
    assert refused.value.code == 1008


def test_only_ascii_whitespace_is_trimmed_from_the_secret(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # U+FEFF is trimmed by JavaScript but not by this side, so it must not be
    # trimmed here either, or the two would derive different keys.
    monkeypatch.setenv("AUTH_SECRET", "secret")
    plain = gateway_token()
    monkeypatch.setenv("AUTH_SECRET", " \t secret\r\n")
    assert gateway_token() == plain
    monkeypatch.setenv("AUTH_SECRET", "\ufeffsecret")
    assert gateway_token() != plain
