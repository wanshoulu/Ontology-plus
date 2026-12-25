// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { Icon, IconName } from '@/common/icons';
import { Tag } from '@/common/Tag';
import { SettingsSection } from '@/components/settings/SettingsSection';

export type EnvConnectionsSectionProps = {
	/** Reduced to `scheme://user:***` by the backend — never a raw credential. */
	connectionStrings: string[];
	error?: string | null;
};

const HINT =
	'这些连接来自 CONNECTION_STRINGS 环境变量。如需添加、更改或移除连接，请更新部署配置。密码已隐藏。';

export const EnvConnectionsSection = ({
	connectionStrings,
	error = null,
}: EnvConnectionsSectionProps) => (
	<SettingsSection
		title="连接串"
		hint={HINT}
		action={<Tag label="由部署方管理" />}
		bodyClassName="flex flex-col gap-3"
	>
		{error ? (
			<p className="text-sm text-secondary">无法加载连接串。{error}</p>
		) : connectionStrings.length === 0 ? (
			<p className="text-sm text-secondary">未配置任何连接串。</p>
		) : (
			<ul className="flex w-full flex-col gap-3">
				{connectionStrings.map((connectionString, index) => (
					<li
						key={`${index}:${connectionString}`}
						className="flex items-center gap-2 rounded-lg border border-divider bg-surface-default px-4 py-3"
					>
						<Icon name={IconName.Database} className="h-6 w-6 shrink-0 text-body" />
						<code className="min-w-0 flex-1 font-mono text-sm break-all text-heading select-all">
							{connectionString}
						</code>
					</li>
				))}
			</ul>
		)}
	</SettingsSection>
);
