# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Eval-only LLM stub: full-chain chat self-test without any LLM quota.

Installed into the *backend container's* site-packages (see
``evals/README.md``), this patches ``auto_ontology.utils.llm_invoke`` at
interpreter start — before the app imports the factories — so that
``get_llm_client`` / ``get_non_reasoning_llm_client`` return a scripted
tool-calling model **while the stub file exists**, and behave exactly as
stock otherwise.

Stub file: ``$CHAT_STUB_TOOL_FILE`` (default ``/tmp/chat_stub_tool.json``)::

    {"name": "submit", "args": {"sql": "SELECT ...", "response": "..."}}

Every model call answers with that one tool call. The eval harness writes
the file per question (the gold SQL), exercises the real chain — HTTP →
gateway auth → ReAct loop → submit validation → SQL execution → SSE →
analytics audit → harness scoring — and deletes it afterwards.

Scope and safety:

* Only the backend container is patched; the ingestion service (semantic
  compilation) keeps calling the real provider.
* No repository runtime code changes: deleting this file from
  site-packages and restarting restores stock behaviour.
* The stub is inert unless the file exists, so a patched-but-idle
  deployment behaves normally.
* The answer-synthesis / evidence-conflict / requirements LLM side-calls
  stay out of the way: synthesis defaults off
  (``TEXT_TO_SQL_REACT_ANSWER_SYNTHESIS``), and the conflict check only
  runs on episodes that carried evidence — a bare scripted ``submit``
  retrieves nothing, so the ReAct model call is the only touchpoint.
"""

from __future__ import annotations

import itertools
import json
import os
import sys
from pathlib import Path

_STUB_ENV = "CHAT_STUB_TOOL_FILE"
_DEFAULT_STUB_PATH = "/tmp/chat_stub_tool.json"
_call_ids = itertools.count(1)


def _stub_path() -> Path:
    return Path(os.environ.get(_STUB_ENV) or _DEFAULT_STUB_PATH)


def _install() -> None:
    try:
        from langchain_core.language_models import BaseChatModel
        from langchain_core.messages import AIMessage
        from langchain_core.outputs import ChatGeneration, ChatResult
    except Exception:  # pragma: no cover - langchain missing: nothing to patch
        import traceback

        print("[eval-stub] langchain import failed:", file=sys.stderr)
        traceback.print_exc()
        return
    try:
        from auto_ontology.utils import llm_invoke
    except ModuleNotFoundError:
        # At interpreter start the app directory is not on sys.path yet
        # (uvicorn adds the workdir later). Add it — the same directory the
        # server process itself runs from — and retry once.
        for candidate in (os.getcwd(), "/app"):
            if candidate and candidate not in sys.path:
                sys.path.append(candidate)
        try:
            from auto_ontology.utils import llm_invoke
        except Exception:  # pragma: no cover - app not importable here
            import traceback

            print("[eval-stub] llm_invoke import failed:", file=sys.stderr)
            traceback.print_exc()
            return
    except Exception:  # pragma: no cover - app not importable here
        import traceback

        print("[eval-stub] llm_invoke import failed:", file=sys.stderr)
        traceback.print_exc()
        return

    class _StubToolModel(BaseChatModel):
        """Answers every call with the tool call scripted in the stub file."""

        @property
        def _llm_type(self) -> str:
            return "eval-stub"

        def bind_tools(self, tools, **kwargs):  # noqa: ANN001, ANN201
            # The ReAct loop binds its tool schemas; the scripted answer is
            # the same regardless, so binding is a no-op passthrough.
            return self

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):  # noqa: ANN001, ANN201
            # Echo the incoming trajectory tail: when the loop refuses a
            # scripted submit, the refusal observation is the last message —
            # printing it is the only way to see WHY from docker logs.
            tail = messages[-1:] if messages else []
            for index, message in enumerate(tail):
                content = repr(str(getattr(message, "content", message))[:1200])
                print(
                    f"[eval-stub] msg[-{len(tail) - index}] "
                    f"{type(message).__name__}: {content}",
                    file=sys.stderr,
                )
            spec = json.loads(_stub_path().read_text(encoding="utf-8"))
            # Script format: {"calls": [{name, args}, ...]} replays one call
            # per model turn (indexed by how many AIMessages the episode
            # already contains), repeating the last entry once the script is
            # exhausted. A bare {name, args} object is a one-call script.
            if isinstance(spec, dict) and isinstance(spec.get("calls"), list):
                calls = [c for c in spec["calls"] if isinstance(c, dict)]
            else:
                calls = [spec]
            if not calls:
                raise ValueError(f"{_stub_path()}: empty call script")
            turn = sum(1 for m in messages if isinstance(m, AIMessage))
            call_spec = calls[min(turn, len(calls) - 1)]
            name = call_spec.get("name") or "submit"
            args = call_spec.get("args")
            if not isinstance(args, dict):
                raise ValueError(
                    f"{_stub_path()}: expected {{'name': ..., 'args': {{...}}}}"
                )
            message = AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": name,
                        "args": args,
                        "id": f"eval-stub-{next(_call_ids)}",
                        "type": "tool_call",
                    }
                ],
            )
            return ChatResult(generations=[ChatGeneration(message=message)])

    def _stub_active() -> bool:
        return _stub_path().exists()

    for factory_name in ("get_llm_client", "get_non_reasoning_llm_client"):
        original = getattr(llm_invoke, factory_name, None)
        if original is None or getattr(original, "_eval_stub_wrapped", False):
            continue

        def _wrapper(_original=original):
            def wrapped(*args, **kwargs):
                if _stub_active():
                    return _StubToolModel()
                return _original(*args, **kwargs)

            wrapped._eval_stub_wrapped = True
            return wrapped

        setattr(llm_invoke, factory_name, _wrapper())

    print(
        f"[eval-stub] llm_invoke factories patched; stub file {_stub_path()} "
        "(inactive until it exists)",
        file=sys.stderr,
    )


_install()
