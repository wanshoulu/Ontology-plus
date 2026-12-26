# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""FastAPI service speaking the Kumo Relational NIM wire protocol.

Endpoints mirror the public NIM surface the vendored engine client uses:

* ``GET  /v1/health/ready`` — 200 ``{"status": "ready"}`` once ``sdm`` and
  ``torch`` import, else 503. The client's ``authenticate()`` accepts this
  exact body.
* ``GET  /v1/models`` — the ``{"object": "list", "data": [...]}`` envelope
  with one ``kumo-relational`` entry (also consumed by ``authenticate()``).
* ``POST /v1/predictions`` — one-shot stateless prediction over the full
  ``task/schema/context/predict`` payload.
* ``POST /v1/sessions`` — pin ``task/schema/context`` in process memory.
* ``POST /v1/sessions/{session_id}/predictions`` — predict against a pinned
  session with just ``predict`` (+ optional ``output``/``inference``).
* ``DELETE /v1/sessions/{session_id}`` — always 204, even for unknown ids.

Sessions live in an LRU dict behind a lock; there is deliberately no
persistence — the engine treats a session as a cache and falls back to the
stateless endpoint when a session disappears (404 is in its
``_SESSION_UNSUPPORTED_STATUS`` set, so it retries statelessly).

Run with ``python -m auto_ontology.retrieval.kumo.local_nim`` (see
``__main__.py``) or serve ``create_app()`` from any ASGI server.
"""

from __future__ import annotations

import logging
import os
import threading
import uuid
from collections import OrderedDict
from typing import Any, Callable, Mapping

from fastapi import FastAPI, Request, Response

from . import __version__
from .sdm_runner import MODEL_ID, SDMRunner, SDMUnavailableError
from .wire import WireError

__all__ = ["create_app"]

logger = logging.getLogger(__name__)

_DEFAULT_MAX_SESSIONS = 16


class _UnknownSession(WireError):
    """A session id the shim does not (or no longer) know.

    404 is one of the engine client's session-unsupported statuses, so a
    missing/evicted session makes the vendored engine retry the request
    statelessly instead of failing it.
    """

    def __init__(self, session_id: str) -> None:
        super().__init__(
            f"unknown session {session_id!r}",
            status=404,
        )


def _max_sessions() -> int:
    raw = os.environ.get("KUMO_LOCAL_NIM_MAX_SESSIONS", "").strip()
    if not raw:
        return _DEFAULT_MAX_SESSIONS
    try:
        value = int(raw)
    except ValueError:
        logger.warning(
            "Ignoring non-integer KUMO_LOCAL_NIM_MAX_SESSIONS=%r", raw
        )
        return _DEFAULT_MAX_SESSIONS
    return value if value > 0 else _DEFAULT_MAX_SESSIONS


def _problem(status: int, message: str, error_type: str, **extra: Any) -> Any:
    from fastapi.responses import JSONResponse

    body: dict[str, Any] = {"error": {"message": message, "type": error_type, **extra}}
    return JSONResponse(status_code=status, content=body)


def create_app(runner: SDMRunner | None = None) -> Any:
    """Build the shim ASGI app.

    ``fastapi`` is imported at module scope on purpose: with
    ``from __future__ import annotations`` the endpoint signatures are
    strings resolved against this module's globals, and a closure-local
    ``Request`` import would leave the deployment FastAPI fork treating
    ``request`` as a required body field (every POST then 422s).
    """
    active_runner = runner or SDMRunner()
    app = FastAPI(
        title="Auto Ontology local Kumo Relational shim",
        version=__version__,
        docs_url=None,
        redoc_url=None,
    )
    sessions: OrderedDict[str, dict[str, Any]] = OrderedDict()
    sessions_lock = threading.Lock()
    max_sessions = _max_sessions()

    async def _json_body(request: Request) -> Mapping[str, Any]:
        try:
            body = await request.json()
        except Exception as error:  # noqa: BLE001 - any parse failure
            raise WireError(f"request body is not valid JSON: {error}") from error
        if not isinstance(body, Mapping):
            raise WireError("request body must be a JSON object")
        return body

    async def _guarded(
        request: Request, action: Callable[[Mapping[str, Any]], Any]
    ) -> Any:
        """Parse the body and run ``action`` with uniform error mapping."""
        try:
            body = await _json_body(request)
            return action(body)
        except WireError as error:
            return _problem(
                error.status,
                str(error),
                "invalid_request_error",
                invalid_params=error.invalid_params,
            )
        except SDMUnavailableError as error:
            return _problem(503, str(error), "unavailable")
        except (ValueError, KeyError) as error:
            # The engine rejects structurally-valid payloads for reasons only
            # it can see (missing related tables, an unknown dtype, a target
            # column absent from the context tensor, ...). Those are the
            # caller's request being unprocessable, not a shim fault, so they
            # surface as 422 with the engine's own message instead of a
            # misleading 500.
            return _problem(
                422, f"{type(error).__name__}: {error}", "unprocessable_request"
            )
        except Exception as error:  # noqa: BLE001 - protocol surface is 500
            logger.exception("local Kumo Relational shim failed a request")
            return _problem(
                500, f"{type(error).__name__}: {error}", "internal_error"
            )

    @app.get("/v1/health/ready")
    def health_ready() -> Any:
        try:
            active_runner.ensure_loaded()
        except SDMUnavailableError as error:
            return _problem(503, str(error), "unavailable")
        return {"status": "ready"}

    @app.get("/v1/models")
    def models() -> dict[str, Any]:
        return {
            "object": "list",
            "data": [
                {
                    "id": MODEL_ID,
                    "object": "model",
                    "created": 0,
                    "owned_by": "auto-ontology",
                }
            ],
        }

    @app.post("/v1/predictions")
    async def predictions(request: Request) -> Any:
        return await _guarded(request, active_runner.run)

    def _store_session(body: Mapping[str, Any]) -> str:
        for key in ("task", "schema", "context"):
            if not isinstance(body.get(key), Mapping):
                raise WireError(
                    f"session create requires {key!r} as an object"
                )
        session_id = uuid.uuid4().hex
        with sessions_lock:
            sessions[session_id] = {
                key: body[key] for key in ("task", "schema", "context")
            }
            while len(sessions) > max_sessions:
                evicted, _ = sessions.popitem(last=False)
                logger.info("Evicted LRU session %s", evicted)
        return session_id

    @app.post("/v1/sessions")
    async def create_session(request: Request) -> Any:
        return await _guarded(
            request, lambda body: {"session_id": _store_session(body)}
        )

    @app.post("/v1/sessions/{session_id}/predictions")
    async def session_predictions(session_id: str, request: Request) -> Any:
        def _run(body: Mapping[str, Any]) -> Any:
            with sessions_lock:
                stored = sessions.get(session_id)
                if stored is None:
                    raise _UnknownSession(session_id)
                sessions.move_to_end(session_id)
                merged: dict[str, Any] = dict(stored)
            for key in ("model", "predict", "output", "inference"):
                if key in body:
                    merged[key] = body[key]
            return active_runner.run(merged)

        return await _guarded(request, _run)

    @app.delete("/v1/sessions/{session_id}", status_code=204)
    def delete_session(session_id: str):
        # No return annotation on purpose: the deployment FastAPI fork treats
        # any resolvable annotation on a 204 route as a response body and
        # refuses to build the app. Returning a bare Response stays valid in
        # every FastAPI version.
        with sessions_lock:
            sessions.pop(session_id, None)
        return Response(status_code=204)

    return app
