// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

export function splitId(id: string, expectedParts: number): string[] {
	const parts = id.split('|');
	if (parts.length !== expectedParts) {
		throw new Error(`无效的 ID：${id}。预期为 ${expectedParts} 个以 '|' 分隔的部分。`);
	}
	return parts;
}
