# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Prove that a request to a backend service came from the trusted gateway.

The Next.js app is the only authenticated entry point. It tells the backend
who the caller is in ``x-auto-ontology-user-id``, and that header means
nothing on its own: anyone who can reach the port can write it. This module
adds the missing proof. Every request must also carry a token that only the
services holding ``AUTH_SECRET`` can compute, and a request without it is
refused before any route runs.

The token is not ``AUTH_SECRET`` itself. It is an HMAC of a fixed label keyed
by the secret, so a leaked token does not leak the session signing key, and
the two uses of the one secret stay separate. The frontend derives it the
same way in ``frontend/lib/server/gatewayAuth.ts``.

Token versions
--------------
``v2`` (current) — ``v2.<unix-seconds>.<hmac>``, keyed over the label, the
timestamp and the user-id header value of the same request. A v2 token is
only valid for a short window around its timestamp and only for the user it
was minted for, so one leaked token no longer opens the whole API forever.

``v1`` (legacy) — a single constant hex string for the whole deployment.
Still accepted during the migration (``GATEWAY_ALLOW_LEGACY_TOKEN``, on by
default) and rejected outright once that is set to ``0``/``false``/``no``/
``off``. The frontend emits v2 only, so flipping the switch needs no other
change once both services are redeployed.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import time
from collections.abc import Iterable

from starlette.types import ASGIApp, Receive, Scope, Send

logger = logging.getLogger(__name__)

GATEWAY_TOKEN_HEADER = "x-auto-ontology-gateway-token"

# The header carrying the caller's user id, bound into every v2 token. Must
# match ``INTERNAL_USER_HEADER`` in ``auto_ontology/server/identity.py`` and
# ``frontend/lib/internalIdentity.ts``.
INTERNAL_USER_HEADER = "x-auto-ontology-user-id"

# Only ASCII whitespace is trimmed from the secret. ``str.strip()`` and
# JavaScript's ``trim()`` disagree about other characters (U+FEFF, the
# \x1c-\x1f separators), and a secret that trimmed differently on each side
# would give each a different key. Must match ``SECRET_PADDING`` in the frontend.
_SECRET_PADDING = " \t\r\n"

# Changing the label rotates every token without touching AUTH_SECRET. It must
# match ``LABEL`` in the frontend module.
_LABEL = b"auto-ontology-gateway-v1"

_LABEL_V2 = b"auto-ontology-gateway-v2"
_V2_PREFIX = "v2."

# How far a v2 token's timestamp may sit from this clock, in seconds. The
# frontend and both services share the host clock in practice, so the window
# only has to absorb process pauses; it is an env knob so an operator with a
# genuinely skewed deployment can widen it instead of disabling checks.
_MAX_SKEW_ENV = "GATEWAY_TOKEN_MAX_SKEW_SECONDS"
_DEFAULT_MAX_SKEW = 300

# Set to 0/false/no/off to stop accepting the legacy constant token.
_ALLOW_LEGACY_ENV = "GATEWAY_ALLOW_LEGACY_TOKEN"
_FALSY = frozenset({"0", "false", "no", "off"})


def _trimmed_secret() -> str:
    """``AUTH_SECRET`` with the ASCII padding both sides agree to strip."""
    return (os.environ.get("AUTH_SECRET") or "").strip(_SECRET_PADDING)


def _hmac_hex(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def _max_skew_seconds() -> int:
    raw = os.environ.get(_MAX_SKEW_ENV) or ""
    try:
        parsed = int(raw)
    except ValueError:
        return _DEFAULT_MAX_SKEW
    return parsed if parsed > 0 else _DEFAULT_MAX_SKEW


def _legacy_allowed() -> bool:
    return (os.environ.get(_ALLOW_LEGACY_ENV) or "").strip().lower() not in _FALSY


def gateway_token() -> str | None:
    """The legacy constant token, or ``None`` when ``AUTH_SECRET`` is unset.

    New traffic carries ``gateway_token_v2``; this stays exported because the
    pinned cross-language test vector and ``require_gateway_secret`` are about
    the v1 derivation, and a deployment still mid-migration may send it.
    """
    secret = _trimmed_secret()
    if not secret:
        return None
    return _hmac_hex(secret, _LABEL)


def gateway_token_v2(user_id: str = "", *, now: int | None = None) -> str | None:
    """Mint a short-lived token bound to one user id, or ``None`` with no secret.

    ``user_id`` must be the exact value this caller sends in the user-id
    header of the same request — the receiving side re-derives the token from
    that header, so a token minted for one user is useless for another.
    ``now`` overrides the clock for tests.
    """
    secret = _trimmed_secret()
    if not secret:
        return None
    ts = str(int(time.time() if now is None else now))
    message = _LABEL_V2 + b"." + ts.encode() + b"." + (user_id or "").encode("utf-8")
    return f"{_V2_PREFIX}{ts}.{_hmac_hex(secret, message)}"


def gateway_headers(user_id: str | None = None) -> dict[str, str]:
    """Headers a service sends to prove it is part of the deployment.

    Sends a v2 token; pass the ``user_id`` this request will carry in its
    user-id header so the token is bound to it (service-to-service calls that
    send no identity pass nothing and get an anonymous token).
    """
    token = gateway_token_v2(user_id or "")
    return {GATEWAY_TOKEN_HEADER: token} if token else {}


def require_gateway_secret() -> None:
    """Refuse to start a service that could not tell who is allowed to call it."""
    if gateway_token() is None:
        raise RuntimeError(
            "AUTH_SECRET is not set. The backend authenticates the gateway with a "
            "key derived from it, so without it every request would be refused."
        )


def verify_gateway_token(
    supplied: str, user_id: str, *, now: float | None = None
) -> bool:
    """Whether ``supplied`` is a valid token for this request.

    A ``v2.`` token must carry an integer timestamp within the skew window of
    ``now`` and an HMAC over label, timestamp and ``user_id`` — the value of
    the user-id header on the very request being authenticated. Anything else
    is checked as the legacy constant, which ``GATEWAY_ALLOW_LEGACY_TOKEN``
    can switch off. Every comparison is constant-time; a malformed token is
    simply ``False``, never an exception.
    """
    secret = _trimmed_secret()
    if not secret or not supplied:
        return False

    if supplied.startswith(_V2_PREFIX):
        body = supplied[len(_V2_PREFIX) :]
        ts_str, _, signature = body.partition(".")
        if not ts_str or not signature:
            return False
        try:
            ts = int(ts_str)
        except ValueError:
            return False
        clock = time.time() if now is None else now
        if abs(clock - ts) > _max_skew_seconds():
            return False
        message = (
            _LABEL_V2 + b"." + ts_str.encode() + b"." + (user_id or "").encode("utf-8")
        )
        return hmac.compare_digest(
            signature.encode(), _hmac_hex(secret, message).encode()
        )

    if not _legacy_allowed():
        return False
    return hmac.compare_digest(supplied.encode(), _hmac_hex(secret, _LABEL).encode())


class GatewayAuthMiddleware:
    """Answer 401 to any HTTP request that lacks the gateway token.

    A WebSocket connection is held to the same rule and refused before it is
    accepted, so a socket route added later is not open by default. Only the
    lifespan scope passes untouched.

    Written against the raw ASGI interface rather than ``BaseHTTPMiddleware``
    so streamed responses (chat) pass through untouched. *exempt_paths* are
    matched exactly, for HTTP only; they are the liveness and readiness
    probes, which carry no credentials and return nothing but a status.

    For v2 tokens the user-id header is read from the same request and bound
    into the check: a token is only valid for the identity it travels with.
    The header itself is still trusted only because the token now travels
    with it — spoofing the identity means forging the HMAC.
    """

    def __init__(self, app: ASGIApp, exempt_paths: Iterable[str] = ()) -> None:
        self.app = app
        self.exempt_paths = frozenset(exempt_paths)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        kind = scope["type"]
        if kind not in ("http", "websocket") or (
            kind == "http" and scope["path"] in self.exempt_paths
        ):
            await self.app(scope, receive, send)
            return

        supplied = ""
        user_id = ""
        token_name = GATEWAY_TOKEN_HEADER.encode()
        user_name = INTERNAL_USER_HEADER.encode()
        for name, value in scope["headers"]:
            # ASGI lowercases header names, so these literals match.
            if name == token_name:
                supplied = value.decode("latin-1")
            elif name == user_name:
                user_id = value.decode("latin-1").strip()

        # verify_gateway_token compares as bytes, so a non-ASCII header cannot
        # raise. No secret set refuses everything.
        if verify_gateway_token(supplied, user_id):
            await self.app(scope, receive, send)
            return

        logger.warning(
            "Refused %s %s: missing or invalid gateway token",
            scope.get("method", "WEBSOCKET"),
            scope["path"],
        )
        if kind == "websocket":
            # Closing before accepting is answered as an HTTP 403 handshake.
            await send({"type": "websocket.close", "code": 1008})
            return
        body = json.dumps({"detail": "Gateway authentication required"}).encode()
        await send(
            {
                "type": "http.response.start",
                "status": 401,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
