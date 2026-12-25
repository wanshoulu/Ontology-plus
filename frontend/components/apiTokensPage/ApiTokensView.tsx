// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Dropdown, TextInput } from '@/common/Input';
import { useCallback, useEffect, useState } from 'react';
import { apiTokensApi, type ApiToken } from '@/api/apiTokens';
import type { ResponseWithError } from '@/api/types';
import { Button, CopyButton } from '@/common/Button';
import { formatDate } from '@/common/date';
import { Hint } from '@/common/Hint';
import { Icon, IconName } from '@/common/icons';
import { ConfirmModal } from '@/common/modal';
import { ModalCreateNewItem } from '@/common/modal/ModalCreateNewItem';
import { PopoverMenu } from '@/common/PopoverMenu';
import { Table } from '@/common/Table';
import { Text } from '@/common/Text';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { TextVariant } from '@/enums/text';
import { Toast } from '@/common/Toast';
import { ButtonTheme, Size } from '@/enums/button';
import { ToastVariant } from '@/enums/toast';
import type { TableColumn } from '@/types/table';

// `undefined` days = never expires, which is what an unattended script wants.
const EXPIRY_OPTIONS: { label: string; days?: number }[] = [
	{ label: '永不' },
	{ label: '30 天', days: 30 },
	{ label: '90 天', days: 90 },
	{ label: '1 年', days: 365 },
];

const isExpired = (token: ApiToken): boolean =>
	token.expires_at != null && new Date(token.expires_at).getTime() <= Date.now();

/**
 * Self-service API tokens for scripting. The plaintext token exists only in the
 * creation response, so it is surfaced once in a dismissible panel and never
 * refetched — the list can only ever show the leading characters.
 */
export const ApiTokensView = () => {
	const [tokens, setTokens] = useState<ApiToken[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	const [creating, setCreating] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);
	const [name, setName] = useState('');
	const [expiryIndex, setExpiryIndex] = useState(0);
	const [createError, setCreateError] = useState<string | null>(null);
	const [freshToken, setFreshToken] = useState<string | null>(null);

	const [revoking, setRevoking] = useState<ApiToken | null>(null);
	const [revokeBusy, setRevokeBusy] = useState(false);
	const [revokeError, setRevokeError] = useState<string | null>(null);

	const applyList = useCallback((res: ResponseWithError<ApiToken[]>) => {
		if (res.error) {
			setError(res.message ?? '加载 API 令牌失败。');
			return;
		}
		setError(null);
		setTokens(res);
	}, []);

	const refresh = useCallback(async () => applyList(await apiTokensApi.list()), [applyList]);

	useEffect(() => {
		let cancelled = false;
		void apiTokensApi.list().then((res) => {
			if (cancelled) return;
			applyList(res);
			setLoading(false);
		});
		return () => {
			cancelled = true;
		};
	}, [applyList]);

	const openCreate = () => {
		setName('');
		setExpiryIndex(0);
		setCreateError(null);
		setCreateOpen(true);
	};

	const handleCreate = async () => {
		const trimmed = name.trim();
		if (!trimmed) {
			setCreateError('请为令牌命名，便于日后识别。');
			return;
		}

		setCreating(true);
		setCreateError(null);
		const res = await apiTokensApi.create(trimmed, EXPIRY_OPTIONS[expiryIndex].days);
		setCreating(false);

		if (res.error) {
			setCreateError(res.message ?? '创建令牌失败。');
			return;
		}

		setCreateOpen(false);
		setFreshToken(res.token);
		await refresh();
	};

	const handleRevoke = async () => {
		if (!revoking) return;
		setRevokeBusy(true);
		setRevokeError(null);
		const res = await apiTokensApi.revoke(revoking.id);
		setRevokeBusy(false);

		if (res.error) {
			setRevokeError(res.message ?? '吊销令牌失败。');
			return;
		}

		setRevoking(null);
		await refresh();
	};

	const columns: TableColumn<ApiToken>[] = [
		{
			key: 'name',
			header: '名称',
			truncate: true,
			cell: (token) => (
				<span className="font-semibold text-heading">{token.name ?? '未命名'}</span>
			),
		},
		{
			key: 'start',
			header: '令牌',
			width: 'w-44',
			nowrap: true,
			// The key is only shown once, when it is created; the list keeps just its first characters.
			cell: (token) =>
				token.start ? (
					<Hint text={`${token.start}… 完整密钥仅在创建时显示一次。`}>
						<code className="text-xs text-secondary">{token.start}…</code>
					</Hint>
				) : (
					<code className="text-xs text-secondary">—</code>
				),
		},
		{
			key: 'created_at',
			header: '创建时间',
			width: 'w-32',
			nowrap: true,
			cell: (token) => formatDate(token.created_at),
		},
		{
			key: 'last_request',
			header: '最近使用',
			width: 'w-32',
			nowrap: true,
			cell: (token) => (token.last_request ? formatDate(token.last_request) : '从未使用'),
		},
		{
			key: 'expires_at',
			header: '到期时间',
			width: 'w-32',
			nowrap: true,
			cell: (token) => {
				if (!token.expires_at) return '永不到期';
				return (
					<span className={isExpired(token) ? 'text-error-text' : undefined}>
						{formatDate(token.expires_at)}
					</span>
				);
			},
		},
		{
			key: 'actions',
			header: <span className="sr-only">操作</span>,
			width: 'w-px',
			nowrap: true,
			// Hugs its button: tighter side padding than the other columns.
			headerClassName: 'px-2!',
			className: 'px-2!',
			cell: (token) => (
				// The AO "System / Menu more" menu, as on the Tags page.
				<span role="presentation" className="flex justify-end">
					<PopoverMenu
						items={[
							{
								label: '吊销令牌',
								icon: <Icon name={IconName.Trash} className="h-6 w-6" />,
								onClick: () => {
									setRevokeError(null);
									setRevoking(token);
								},
								danger: true,
							},
						]}
						trigger={({ toggle }) => (
							<Button
								theme={ButtonTheme.Icon}
								size={Size.SMALL}
								iconOnly
								type="button"
								onClick={toggle}
								aria-label={`${token.name ?? '令牌'} 的操作`}
							>
								<Icon name={IconName.DotsVertical} className="h-6 w-6" />
							</Button>
						)}
					/>
				</span>
			),
		},
	];

	return (
		<main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-surface-system p-10">
			<div className="mx-auto w-full max-w-[900px] space-y-5">
				<div className="flex items-center gap-3">
					<Icon name={IconName.Key} className="h-6 w-6 shrink-0 text-body" />
					<Text as="h1" variant={TextVariant.PageTitle}>
						API 令牌
					</Text>
				</div>

				<SettingsSection
					title="API 令牌"
					hint="在脚本中调用 Auto Ontology API 而无需登录。令牌代表你本人：它能做的事与你的账号完全一致，不多也不少。"
					bodyClassName="flex flex-col gap-5"
					action={
						<Button
							theme={ButtonTheme.Primary}
							size={Size.REGULAR}
							iconPosition="left"
							type="button"
							onClick={openCreate}
						>
							<Icon name={IconName.Key} className="h-6 w-6" />
							新建令牌
						</Button>
					}
				>
					{freshToken ? (
						<div className="rounded-lg border border-action/40 bg-action-light-hover p-4">
							<div className="flex items-start justify-between gap-3">
								<div className="min-w-0">
									<h2 className="text-sm font-semibold text-heading">
										请立即复制你的令牌
									</h2>
									<p className="mt-1 text-xs text-body dark:text-secondary">
										Auto Ontology 只保存它的哈希值，因此这是它唯一
										一次可以被显示。请将其作为{' '}
										<code>x-api-key</code> 请求头发送。
									</p>
								</div>
								<Button
									theme={ButtonTheme.Outline}
									size={Size.REGULAR}
									onClick={() => setFreshToken(null)}
								>
									完成
								</Button>
							</div>
							<div className="group mt-3 flex items-center gap-2 rounded-md bg-surface-code px-3 py-2">
								<code className="min-w-0 flex-1 truncate text-xs text-light">
									{freshToken}
								</code>
								<CopyButton text={freshToken} className="opacity-100" />
							</div>
						</div>
					) : null}

					{loading ? <p className="text-sm text-secondary">加载中…</p> : null}

					{!loading ? (
						<Table
							columns={columns}
							rows={tokens}
							rowKey={(token) => token.id}
							emptyMessage="暂无 API 令牌"
							emptyIcon={IconName.Key}
						/>
					) : null}
				</SettingsSection>
			</div>

			<ModalCreateNewItem
				open={createOpen}
				onClose={() => setCreateOpen(false)}
				error={createError}
				icon={IconName.Key}
				title="新建 API 令牌"
				submitLabel={creating ? '创建中…' : '创建令牌'}
				canSubmit={!creating}
				submitting={creating}
				onSubmit={handleCreate}
			>
				<label className="block space-y-1">
					<span className="block text-sm font-semibold text-body">名称</span>
					<TextInput
						value={name}
						maxLength={64}
						placeholder="每日报表脚本"
						onChange={(event) => setName(event.target.value)}
					/>
				</label>

				<label className="block space-y-1">
					<span className="block text-sm font-semibold text-body">到期时间</span>
					<Dropdown
						value={expiryIndex}
						options={EXPIRY_OPTIONS.map((option, index) => ({
							value: index,
							label: option.label,
						}))}
						onChange={setExpiryIndex}
					/>
				</label>
			</ModalCreateNewItem>

			<ConfirmModal
				open={revoking !== null}
				title="吊销令牌"
				message={
					<>
						任何使用 <strong>{revoking?.name ?? '此令牌'}</strong> 的脚本都将立即
						停止工作。此操作无法撤销。
					</>
				}
				confirmLabel="吊销"
				confirming={revokeBusy}
				error={revokeError}
				onConfirm={handleRevoke}
				onCancel={() => setRevoking(null)}
			/>

			<Toast
				open={error !== null}
				message={error ?? ''}
				variant={ToastVariant.Error}
				onClose={() => setError(null)}
			/>
		</main>
	);
};
