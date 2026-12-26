# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""The endpoint policy keeps prediction rows inside the environment by default."""

import sys
import types

import pytest

from auto_ontology.retrieval.kumo import predictor
from auto_ontology.retrieval.kumo.endpoint_policy import (
    assert_endpoint_allowed,
    host_is_local_or_private,
)


@pytest.fixture(autouse=True)
def _clean_opt_in_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every test starts from the default posture: no opt-in, no allow-list."""
    monkeypatch.delenv("KUMO_ALLOW_EXTERNAL_ENDPOINT", raising=False)
    monkeypatch.delenv("KUMO_RFM_ALLOWED_HOSTS", raising=False)


@pytest.mark.parametrize(
    "host",
    [
        "localhost",
        "host.docker.internal",
        "127.0.0.1",
        "::1",
        "0.0.0.0",
        "10.0.0.5",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.1.1",
        "169.254.169.254",
        "fc00::1",
        "fe80::1",
        # Dot-free names are compose/service aliases.
        "kumo-local-nim",
        "nim",
        "backend",
        # Cluster-internal DNS.
        "printer.local",
        "kumo.auto-ontology.svc.cluster.local",
    ],
)
def test_local_and_private_hosts_are_allowed(host: str) -> None:
    assert host_is_local_or_private(host)


@pytest.mark.parametrize(
    "host",
    [
        "ai.api.nvidia.com",
        "integrate.api.nvidia.com",
        "example.com",
        "example.com.",
        "8.8.8.8",
        "172.32.0.1",  # just outside the private 172.16/12 range
        "kumo.internal.example.com",
    ],
)
def test_public_hosts_are_refused(host: str) -> None:
    assert not host_is_local_or_private(host)


def test_private_urls_pass_the_assertion() -> None:
    assert_endpoint_allowed("http://127.0.0.1:9100", purpose="KUMO_RFM_API_URL")
    assert_endpoint_allowed("http://kumo-local-nim:8000", purpose="KUMO_RFM_API_URL")


def test_public_url_is_refused_with_actionable_message() -> None:
    with pytest.raises(RuntimeError) as excinfo:
        assert_endpoint_allowed(
            "https://ai.api.nvidia.com/v1/structured-data/x",
            purpose="KUMO_RFM_API_URL",
        )
    message = str(excinfo.value)
    assert "KUMO_RFM_API_URL" in message
    assert "ai.api.nvidia.com" in message
    assert "KUMO_ALLOW_EXTERNAL_ENDPOINT" in message
    assert "KUMO_RFM_ALLOWED_HOSTS" in message


def test_global_opt_in_allows_public_urls(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("KUMO_ALLOW_EXTERNAL_ENDPOINT", "1")
    assert_endpoint_allowed(
        "https://ai.api.nvidia.com/v1/x", purpose="KUMO_RFM_API_URL"
    )


@pytest.mark.parametrize("value", ["true", "TRUE", "yes", "on"])
def test_opt_in_accepts_common_truthy_spellings(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    monkeypatch.setenv("KUMO_ALLOW_EXTERNAL_ENDPOINT", value)
    assert_endpoint_allowed("https://nim.example.com", purpose="KUMO_RFM_API_URL")


def test_allow_list_is_per_host(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("KUMO_RFM_ALLOWED_HOSTS", "ai.api.nvidia.com, corp.example")
    assert_endpoint_allowed(
        "https://ai.api.nvidia.com/v1/x", purpose="KUMO_RFM_API_URL"
    )
    with pytest.raises(RuntimeError):
        assert_endpoint_allowed("https://other.example.com", purpose="KUMO_RFM_API_URL")


@pytest.mark.parametrize(
    "url",
    ["ftp://localhost/x", "file:///etc/passwd", "not-a-url", "//no-scheme"],
)
def test_non_http_schemes_are_refused(url: str) -> None:
    with pytest.raises(RuntimeError, match="http"):
        assert_endpoint_allowed(url, purpose="KUMO_RFM_API_URL")


def test_ensure_init_refuses_external_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    """The predictor applies the policy before a client is ever constructed."""
    monkeypatch.setattr(predictor, "_client", None)
    monkeypatch.setenv(
        "KUMO_RFM_API_URL", "https://integrate.api.nvidia.com/v1/x/y"
    )
    with pytest.raises(RuntimeError, match="KUMO_ALLOW_EXTERNAL_ENDPOINT"):
        predictor._ensure_init()
    assert predictor._client is None


def test_ensure_init_allows_local_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    stub = types.ModuleType("kumo_relational_client")

    class _StubClient:
        def __init__(self, url: str, api_key: str | None = None) -> None:
            self.url = url
            self.api_key = api_key

    stub.RelationalClient = _StubClient  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "kumo_relational_client", stub)
    monkeypatch.setattr(predictor, "_client", None)
    monkeypatch.setenv("KUMO_RFM_API_URL", "http://kumo-local-nim:8000")
    monkeypatch.setenv("KUMO_RFM_API_KEY", "")

    client = predictor._ensure_init()

    assert isinstance(client, _StubClient)
    assert client.url == "http://kumo-local-nim:8000"
    assert client.api_key is None
