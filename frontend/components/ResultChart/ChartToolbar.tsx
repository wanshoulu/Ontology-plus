// SPDX-FileCopyrightText: Copyright (c) 2025-2026, NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Hint } from '@/common/Hint';
import type { FC } from 'react';
import { Button } from '@/common/Button';
import { ButtonTheme, Size } from '@/enums/button';
import { downloadCsv } from './export-csv';
import type { ChartSpec } from './types';
import { Icon, IconName } from '@/common/icons';

/** Per-chart actions: reveal the underlying rows, or export them as CSV. */
export const ChartToolbar: FC<{
	spec: ChartSpec;
	dataOpen: boolean;
	dataId: string;
	onToggleData: () => void;
}> = ({ spec, dataOpen, dataId, onToggleData }) => (
	<div className="result-chart-toolbar">
		<Button
			theme={ButtonTheme.Secondary}
			size={Size.SMALL}
			iconPosition="left"
			aria-expanded={dataOpen}
			aria-controls={dataOpen ? dataId : undefined}
			onClick={onToggleData}
		>
			{dataOpen ? (
				<Icon name={IconName.ChevronUp} className="h-6 w-6" />
			) : (
				<Icon name={IconName.ChevronDown} className="h-6 w-6" />
			)}
			{dataOpen ? '隐藏数据' : '显示数据'}
		</Button>
		<div className="ml-auto">
			<Hint text="将图表数据下载为 CSV">
				<Button
					theme={ButtonTheme.Secondary}
					size={Size.SMALL}
					iconPosition="left"
					onClick={() => downloadCsv(spec)}
				>
					<Icon name={IconName.Download} className="h-6 w-6" />
					CSV
				</Button>
			</Hint>
		</div>
	</div>
);
