# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""Local Kumo Relational NIM shim backed by the open-source SDM model.

The vendored engine talks to ``KUMO_RFM_API_URL`` with the NVIDIA NIM wire
protocol (sessions + correlated predictions). This package speaks the same
protocol but serves it from ``sdm.models.KumoRelational`` (KumoRFM-2) in
process, so prediction runs without the closed NIM container.
"""

__all__ = ["__version__"]

__version__ = "0.1.0"
