// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, IconName } from '@/common/icons';
import { Hint } from '@/common/Hint';
type NavItem = { label: string; href: string; icon: IconName };
type NavSection = { title: string; items: NavItem[] };

const CONNECTIONS_NAV_ITEM: NavItem = {
	label: '连接',
	href: '/settings/connections',
	icon: IconName.Connection,
};
const FILE_MANAGEMENT_NAV_ITEM: NavItem = {
	label: '文件管理',
	href: '/settings/file-management',
	icon: IconName.File,
};
const TAGS_NAV_ITEM: NavItem = { label: '标签', href: '/settings/tags', icon: IconName.Tag };
const RULES_NAV_ITEM: NavItem = {
	label: '规则',
	href: '/settings/rules',
	icon: IconName.Lightning,
};
const SEMANTIC_INPUT_NAV_ITEM: NavItem = {
	label: '语义输入',
	href: '/settings/semantic-input',
	icon: IconName.SemanticFabric,
};
// The route keeps its original `/settings/management` path; only the label changed.
const CONFIGURATION_NAV_ITEM: NavItem = {
	label: '配置',
	href: '/settings/management',
	icon: IconName.Settings,
};
const THEMES_NAV_ITEM: NavItem = {
	label: '主题',
	href: '/settings/themes',
	icon: IconName.Theme,
};
const USERS_NAV_ITEM: NavItem = {
	label: '用户',
	href: '/settings/users',
	icon: IconName.UserManagement,
};
const GROUPS_NAV_ITEM: NavItem = {
	label: '群组',
	href: '/settings/groups',
	icon: IconName.Users,
};
const SSO_NAV_ITEM: NavItem = {
	label: '单点登录',
	href: '/settings/sso',
	icon: IconName.Access,
};
const IMPORT_EXPORT_NAV_ITEM: NavItem = {
	label: '导入 / 导出',
	href: '/settings/import-export',
	icon: IconName.Upload,
};

const rowClassName = (selected: boolean) =>
	`flex items-center gap-1 rounded-lg py-1.5 pl-1 pr-2 text-sm no-underline transition-colors ${
		selected
			? 'bg-action-selected text-action-text'
			: 'text-body hover:bg-action-light-hover hover:text-action-text'
	}`;

export type SettingsNavProps = {
	/** Icon-only rail with a divider between sections, for the collapsed panel. */
	collapsed?: boolean;
};

// The whole Settings section is admin-only (gated in app/settings/layout.tsx),
// so no per-item role checks are needed here.
export const SettingsNav = ({ collapsed = false }: SettingsNavProps) => {
	const pathname = usePathname();

	// The design system's Settings panel: its section names and the order of its rows.
	const sections: NavSection[] = [
		{
			title: '内容设置',
			items: [
				CONNECTIONS_NAV_ITEM,
				FILE_MANAGEMENT_NAV_ITEM,
				TAGS_NAV_ITEM,
				SEMANTIC_INPUT_NAV_ITEM,
				CONFIGURATION_NAV_ITEM,
				RULES_NAV_ITEM,
			],
		},
		{ title: '外观', items: [THEMES_NAV_ITEM] },
		{
			title: '访问与安全',
			items: [USERS_NAV_ITEM, GROUPS_NAV_ITEM, SSO_NAV_ITEM],
		},
		{ title: '数据管理', items: [IMPORT_EXPORT_NAV_ITEM] },
	];

	const isSelected = (item: NavItem) =>
		pathname === item.href || pathname.startsWith(`${item.href}/`);

	if (collapsed) {
		return (
			<nav
				className="flex flex-col items-center gap-3 px-1 pt-4"
				aria-label="设置分区"
			>
				{sections.map((section, index) => (
					<div key={section.title} className="flex w-full flex-col items-center gap-3">
						{index > 0 && (
							<div className="h-px w-full bg-[var(--color-menu-divider)]" />
						)}
						{section.items.map((item) => (
							<Hint key={item.href} text={item.label}>
								<Link
									href={item.href}
									aria-label={item.label}
									aria-current={isSelected(item) ? 'page' : undefined}
									className={`flex h-6 w-6 items-center justify-center rounded ${
										isSelected(item)
											? 'bg-action-selected text-action-text'
											: 'text-body hover:bg-action-light-hover hover:text-action-text'
									}`}
								>
									<Icon name={item.icon} className="h-6 w-6" aria-hidden />
								</Link>
							</Hint>
						))}
					</div>
				))}
			</nav>
		);
	}

	return (
		<nav
			className="flex min-h-0 flex-1 flex-col gap-y-1 overflow-y-auto p-4"
			aria-label="设置分区"
		>
			{sections.map((section) => (
				<div key={section.title} className="flex flex-col gap-y-1">
					<p className="py-1.5 text-xs text-secondary">{section.title}</p>
					{section.items.map((item) => (
						<Link
							key={item.href}
							href={item.href}
							aria-current={isSelected(item) ? 'page' : undefined}
							className={rowClassName(isSelected(item))}
						>
							<Icon name={item.icon} className="h-6 w-6 shrink-0" aria-hidden />
							<span className="whitespace-nowrap">{item.label}</span>
						</Link>
					))}
				</div>
			))}
		</nav>
	);
};
