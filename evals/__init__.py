# SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""P1-1 two-arm NL2SQL evaluation harness.

See ``evals/README.md`` for the full workflow. Modules:

* :mod:`evals.protocol` — stdlib-only pure functions (SSE parsing, row
  normalisation, result comparison, report rendering). Unit-testable
  anywhere.
* :mod:`evals.capture` — executes every ``gold_sql`` against the live
  dataset and writes the machine-generated expectations sidecar
  (``evals/golden/wwi_zh.expected.json``).
* :mod:`evals.harness` — the runner CLI. Sends each golden question to the
  deployed backend with real gateway-signed identity, flips the
  ``ontology_grounding_enabled`` flag between arms, verifies answers with a
  deterministic execution-match verifier (no LLM judge), checks the P0-1
  audit trail, and renders the comparison report.
"""
