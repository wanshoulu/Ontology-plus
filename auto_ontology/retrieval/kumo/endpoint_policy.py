# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Which prediction endpoints the app may talk to by default.

A prediction uploads whole warehouse tables — every row the graph materializer
selects — to whatever URL ``KUMO_RFM_API_URL`` names. An inherited,
copy-pasted or misconfigured URL is therefore a data-exfiltration path, and
the default posture here is: the data does not leave the environment.

Allowed without any opt-in:

* loopback and private-range IP literals (``127.0.0.1``, ``10.x``,
  ``192.168.x``, ``172.16-31.x``, ``::1``, link-local and ULA IPv6);
* ``localhost`` and ``host.docker.internal``;
* dot-free hostnames — Docker Compose service names such as
  ``kumo-local-nim`` resolve only inside the compose network;
* cluster-internal DNS suffixes (``.local``, ``.cluster.local``).

Anything else — a public FQDN such as the NVIDIA SaaS NIM endpoints — is
refused unless the operator opts in explicitly, either globally with
``KUMO_ALLOW_EXTERNAL_ENDPOINT=1`` or per host with a comma-separated
``KUMO_RFM_ALLOWED_HOSTS`` list. Both are read at call time, so tests and
reconfiguration need no reload.

The policy guards the path that carries table rows. It deliberately does not
cover the API-Catalog compatibility gateway
(:mod:`~auto_ontology.retrieval.kumo.catalog_gateway`): that proxy exists to
reach the public Catalog endpoint, is a separate deployment, and is already
gated by an explicit ``NVIDIA_API_KEY`` plus an explicit upstream URL.
"""

from __future__ import annotations

import ipaddress
import os
from urllib.parse import urlsplit

__all__ = [
    "assert_endpoint_allowed",
    "host_is_local_or_private",
]

_LOCAL_NAMES = frozenset({"localhost", "host.docker.internal"})
_LOCAL_SUFFIXES = (".local", ".cluster.local")
_TRUTHY = frozenset({"1", "true", "yes", "on"})


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in _TRUTHY


def _allowed_hosts() -> frozenset[str]:
    raw = os.environ.get("KUMO_RFM_ALLOWED_HOSTS", "")
    return frozenset(
        host.strip().strip(".").lower() for host in raw.split(",") if host.strip()
    )


def host_is_local_or_private(host: str) -> bool:
    """``True`` when ``host`` cannot route table rows onto the public internet.

    ``host`` is a bare hostname or IP literal (no scheme, port or brackets).
    """
    name = host.strip().strip("[").strip("]").rstrip(".").lower()
    if not name:
        return False
    if name in _LOCAL_NAMES:
        return True
    if name.endswith(_LOCAL_SUFFIXES):
        return True
    try:
        address = ipaddress.ip_address(name)
    except ValueError:
        # Not an IP literal: a dot-free name is a compose/service alias and
        # resolves only inside the deployment's own DNS; anything with dots is
        # treated as public unless allow-listed.
        return "." not in name
    return (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_unspecified
    )


def assert_endpoint_allowed(url: str, *, purpose: str) -> None:
    """Raise ``RuntimeError`` unless ``url`` may receive warehouse rows.

    ``purpose`` names the environment variable in every message so the
    operator sees which knob to turn.
    """
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise RuntimeError(
            f"{purpose} must be an http(s) URL; got scheme {parts.scheme!r}"
        )
    host = parts.hostname
    if not host:
        raise RuntimeError(f"{purpose} does not name a host: {url!r}")
    if host_is_local_or_private(host):
        return
    if host.rstrip(".").lower() in _allowed_hosts():
        return
    if _env_flag("KUMO_ALLOW_EXTERNAL_ENDPOINT"):
        return
    raise RuntimeError(
        f"{purpose} points at external host {host!r}. Predictions upload the "
        "rows the graph materializer selects, so external endpoints are "
        "refused by default. Point it at the bundled local inference service "
        "(docker compose -f docker-compose.local-nim.yml up -d), allow this "
        "host with KUMO_RFM_ALLOWED_HOSTS, or opt out of the guard with "
        "KUMO_ALLOW_EXTERNAL_ENDPOINT=1."
    )
