// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

const UNITS: [limit: number, seconds: number, unit: string][] = [
	[60, 1, '秒'],
	[3600, 60, '分钟'],
	[86400, 3600, '小时'],
	[604800, 86400, '天'],
	[2592000, 604800, '周'],
	[31536000, 2592000, '个月'],
];

/**
 * How long ago a moment was, as a card says it: "23 hours ago", "1 week ago", "2 years ago".
 * "Never" when there is no moment, which is what an object nobody has edited shows.
 */
export const timeAgo = (iso: string | null | undefined, now: Date = new Date()): string => {
	if (iso == null || iso === '') return '从未';
	const then = new Date(iso).getTime();
	if (Number.isNaN(then)) return '从未';
	const elapsed = Math.max(0, Math.floor((now.getTime() - then) / 1000));
	if (elapsed < 60) return '刚刚';
	for (const [limit, seconds, unit] of UNITS) {
		if (elapsed < limit) {
			const count = Math.floor(elapsed / seconds);
			return `${count}${unit}前`;
		}
	}
	const years = Math.floor(elapsed / 31536000);
	return `${years}年前`;
};
