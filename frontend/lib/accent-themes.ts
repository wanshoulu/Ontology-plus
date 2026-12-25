// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { AccentTheme } from '@/types/theme';

export const DEFAULT_ACCENT: AccentTheme = 'lime';

/**
 * The themes in the order the design lays them out. The colours themselves live
 * in globals.css under `[data-accent='<id>']`, so a card can preview its own.
 */
export const ACCENT_THEMES: readonly { id: AccentTheme; label: string }[] = [
	{ id: 'lime', label: '青柠正好（默认）' },
	{ id: 'grass', label: '草地青青' },
	{ id: 'sushi', label: '寿司爱好者' },
	{ id: 'lagoon', label: '蓝色潟湖' },
	{ id: 'waterfall', label: '瀑布蓝' },
	{ id: 'purple', label: '紫色果酱' },
	{ id: 'lollipop', label: '棒棒糖粉' },
	{ id: 'flamingo', label: '火烈鸟粉' },
	{ id: 'orange', label: '想来点橙？' },
	{ id: 'yellow', label: '黄色加油队' },
	{ id: 'black', label: '一黑到底' },
];

export const isAccentTheme = (v: string | null): v is AccentTheme =>
	ACCENT_THEMES.some((t) => t.id === v);
