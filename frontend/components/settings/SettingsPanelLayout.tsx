// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { type ReactNode } from 'react';
import { SidePanelLayout } from '@/common/SidePanelLayout';
import { SettingsNav } from '@/components/settings/SettingsNav';

type SettingsPanelLayoutProps = {
	children: ReactNode;
};

export const SettingsPanelLayout = ({ children }: SettingsPanelLayoutProps) => (
	<SidePanelLayout
		panelAriaLabel="设置分区"
		expandAriaLabel="展开设置菜单"
		collapseAriaLabel="收起设置菜单"
		panel={<SettingsNav />}
		collapsedPanel={<SettingsNav collapsed />}
		expandedWidthClass="w-[200px]"
		collapsedWidthClass="w-[33px]"
	>
		{/* The design system's System background behind every settings page. */}
		<div className="flex h-full min-h-0 min-w-0 flex-col bg-surface-system">{children}</div>
	</SidePanelLayout>
);
