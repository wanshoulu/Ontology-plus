// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Checkbox } from '@/common/Checkbox';
import { Button } from '@/common/Button';
import { Size, ButtonTheme } from '@/enums/button';
import { Icon, IconName } from '@/common/icons';
import { PopoverMenu } from '@/common/PopoverMenu';
import { Text } from '@/common/Text';
import { TextVariant } from '@/enums/text';
import { ConnectionType } from '@/enums/connection';
import type { Connection } from '@/types/connection';

export type ConnectionInfoCardProps = {
	connection: Connection;
	onEdit?: (connection: Connection) => void;
	onDelete?: (databaseName: string) => void;
	onSsoFederationChange?: (databaseName: string, enabled: boolean) => void;
	/** Disables the toggle while its request is in flight. */
	ssoFederationPending?: boolean;
	disabled?: boolean;
};

export const ConnectionInfoCard = ({
	connection,
	onEdit,
	onDelete,
	onSsoFederationChange,
	ssoFederationPending = false,
	disabled = false,
}: ConnectionInfoCardProps) => {
	const menuItems = [
		...(onEdit == null
			? []
			: [
					{
						label: '编辑',
						icon: <Icon name={IconName.Pencil} className="h-6 w-6" />,
						onClick: () => onEdit(connection),
					},
				]),
		...(onDelete == null
			? []
			: [
					{
						label: '移除',
						icon: <Icon name={IconName.Trash} className="h-6 w-6" />,
						onClick: () => onDelete(connection.database_name),
						danger: true,
					},
				]),
	];
	const menuDisabled = disabled || menuItems.length === 0;
	// Only Databricks supports authenticating as the signed-in user.
	const databricks =
		connection.connection.type === ConnectionType.DATABRICKS ? connection.connection : null;
	const showSsoFederation = databricks != null && onSsoFederationChange != null;
	const ssoFederationOn = databricks?.sso_federation === true;

	return (
		<article className="flex h-fit flex-col rounded-lg border border-divider bg-surface-default">
			<header className="flex w-full items-center justify-between gap-2 px-4 py-4">
				<div className="flex min-w-0 items-center gap-1">
					<Icon name={IconName.Database} className="h-6 w-6 shrink-0 text-body" />
					<Text
						as="h3"
						text={connection.database_name}
						variant={TextVariant.Subheading}
					/>
				</div>
				<div className="relative shrink-0">
					{menuDisabled ? (
						<Icon name={IconName.DotsVertical} className="h-6 w-6 text-disabled" />
					) : (
						<PopoverMenu
							className="relative"
							items={menuItems}
							trigger={({ toggle }) => (
								<Button
									theme={ButtonTheme.IconNeutral}
									size={Size.SMALL}
									iconOnly
									type="button"
									onClick={toggle}
									aria-label={`${connection.database_name} 的操作`}
								>
									<Icon name={IconName.DotsVertical} className="h-6 w-6" />
								</Button>
							)}
						/>
					)}
				</div>
			</header>
			{showSsoFederation && (
				<div className="border-t border-divider px-4 py-3">
					<label className="flex cursor-pointer items-start gap-2">
						<Checkbox
							checked={ssoFederationOn}
							disabled={disabled || ssoFederationPending}
							onChange={(checked) =>
								onSsoFederationChange(connection.database_name, checked)
							}
							data-testid={`sso-federation-${connection.database_name}`}
							aria-label="SSO 联合"
						/>
						<span className="min-w-0">
							<span className="block text-xs font-semibold text-heading">
								以登录用户身份认证
							</span>
							<span className="block text-xs text-secondary">
								{ssoFederationOn
									? '对话将以每个用户自己的 Databricks 权限运行 SQL。'
									: '对话将使用此连接存储的访问令牌运行 SQL。'}
							</span>
						</span>
					</label>
				</div>
			)}
		</article>
	);
};
