# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Entrypoint: ``python -m auto_ontology.retrieval.kumo.local_nim``.

Fails fast when ``sdm``/``torch`` cannot be imported, then serves the shim
with uvicorn (single worker — sessions live in process memory).
"""

from __future__ import annotations

import argparse
import logging
import os


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description="Serve the local Kumo Relational NIM shim (SDM-backed)."
    )
    parser.add_argument(
        "--host",
        default=os.environ.get("KUMO_LOCAL_NIM_HOST", "0.0.0.0"),
        help="Bind address (default: %(default)s, env KUMO_LOCAL_NIM_HOST).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("KUMO_LOCAL_NIM_PORT", "8000")),
        help="Bind port (default: %(default)s, env KUMO_LOCAL_NIM_PORT).",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=os.environ.get("KUMO_LOCAL_NIM_LOG_LEVEL", "INFO"),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )

    from .sdm_runner import SDMRunner
    from .serving import create_app

    runner = SDMRunner()
    # Fail fast: without SDM the service could only ever answer 503, and a
    # compose healthcheck loop is a worse signal than a crashed container.
    runner.ensure_loaded()

    import uvicorn

    uvicorn.run(create_app(runner), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
