// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import { timeAgo } from './relativeTime';

const NOW = new Date('2026-06-15T12:00:00Z');
const ago = (seconds: number): string => new Date(NOW.getTime() - seconds * 1000).toISOString();

describe('timeAgo', () => {
	it('says Never when nothing was ever saved', () => {
		expect(timeAgo(null, NOW)).toBe('从未');
		expect(timeAgo('not a date', NOW)).toBe('从未');
	});

	it('counts in the largest whole unit', () => {
		expect(timeAgo(ago(30), NOW)).toBe('刚刚');
		expect(timeAgo(ago(5 * 60), NOW)).toBe('5分钟前');
		expect(timeAgo(ago(3600), NOW)).toBe('1小时前');
		expect(timeAgo(ago(23 * 3600), NOW)).toBe('23小时前');
		expect(timeAgo(ago(7 * 86400), NOW)).toBe('1周前');
		expect(timeAgo(ago(70 * 86400), NOW)).toBe('2个月前');
		expect(timeAgo(ago(2 * 31536000), NOW)).toBe('2年前');
	});
});
