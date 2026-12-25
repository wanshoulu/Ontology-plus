// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Checkbox } from '@/common/Checkbox';

import { EmptyState } from '@/common/EmptyState';
import { IconName } from '@/common/icons';
import { EmptyStateVariant } from '@/enums/emptyState';

export type ConnectionSelectDataStepProps = {
	availableDatabases: string[];
	selectedDatabases: string[];
	onSelectionChange: (databases: string[]) => void;
};

export const ConnectionSelectDataStep = ({
	availableDatabases,
	selectedDatabases,
	onSelectionChange,
}: ConnectionSelectDataStepProps) => {
	if (availableDatabases.length === 0) {
		return (
			<EmptyState
				variant={EmptyStateVariant.Borderless}
				icon={IconName.Database}
				title="没有可选择的数据库"
				description="未在此连接中发现任何数据库。你仍然可以创建连接，稍后再运行摄取。"
				className="min-h-[360px]"
			/>
		);
	}

	const toggle = (name: string, checked: boolean) => {
		if (checked) {
			onSelectionChange([...selectedDatabases, name]);
		} else {
			onSelectionChange(selectedDatabases.filter((d) => d !== name));
		}
	};

	return (
		<div className="flex flex-col gap-2 p-2">
			<p className="text-sm text-body dark:text-secondary">
				选择要纳入目录的数据库或模式。
			</p>
			<ul className="flex max-h-[360px] flex-col gap-1 overflow-y-auto rounded-lg border border-divider p-2">
				{availableDatabases.map((name) => (
					<li key={name}>
						<label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-action-light-hover">
							<Checkbox
								checked={selectedDatabases.includes(name)}
								onChange={(checked) => toggle(name, checked)}
								aria-label={name}
							/>
							<span className="text-sm text-heading">{name}</span>
						</label>
					</li>
				))}
			</ul>
		</div>
	);
};
