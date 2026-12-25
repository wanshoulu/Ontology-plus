// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { TextInput, Textarea } from '@/common/Input';
import { SettingsSection } from '@/components/settings/SettingsSection';
import { StickyPageHeader } from '@/common/StickyPageHeader';
import { Text } from '@/common/Text';
import { TextVariant } from '@/enums/text';
import { useCallback, useEffect, useState } from 'react';
import { Icon, IconName } from '@/common/icons';
import { SkeletonBlock, SkeletonTable } from '@/common/Skeleton';
import { ProductSpinner, Spinner } from '@/common/Spinner';
import { Table, TABLE_CARD_CONTAINER_CLASSNAME } from '@/common/Table';
import type { TableColumn } from '@/types/table';
import { Button } from '@/common/Button';
import { EmptyState } from '@/common/EmptyState';
import { Size, ButtonTheme } from '@/enums/button';
import { EmptyStateVariant } from '@/enums/emptyState';
import { ModalCreateNewItem, ConfirmModal } from '@/common/modal';
import { PopoverMenu } from '@/common/PopoverMenu';
import { acronymsApi, promptsApi, type Acronym, type Prompt } from '@/api/settings';
import { promptsAfterFailedCreate } from '@/lib/customPrompts';
import { SkeletonVariant } from '@/enums/skeleton';

type CustomPromptsSectionProps = {
	title: string;
	subtitle: string;
	prompts: Prompt[];
	loading: boolean;
	/** Each resolves true when the write went through, so the editor stays open on false. */
	onCreate: (content: string) => Promise<boolean>;
	onUpdate: (id: string, content: string) => Promise<boolean>;
	onDelete: (id: string) => Promise<boolean>;
};

const acronymColumns = (
	onEdit: (a: Acronym) => void,
	onDelete: (a: Acronym) => void,
): TableColumn<Acronym>[] => [
	{
		key: 'name',
		header: '名称',
		width: 'w-56',
		className: 'font-semibold',
		cell: (acronym) => acronym.name,
	},
	{
		key: 'description',
		header: '描述',
		className: 'wrap-anywhere',
		cell: (acronym) => acronym.description,
	},
	{
		key: 'actions',
		header: <span className="sr-only">操作</span>,
		width: 'w-px',
		nowrap: true,
		// Hugs its button: tighter side padding than the other columns.
		headerClassName: 'px-2!',
		className: 'px-2!',
		cell: (acronym) => (
			<div className="flex justify-end">
				<PopoverMenu
					items={[
						{
							label: '编辑',
							icon: <Icon name={IconName.Pencil} className="h-6 w-6" />,
							onClick: () => onEdit(acronym),
						},
						{
							label: '删除',
							icon: <Icon name={IconName.Trash} className="h-6 w-6" />,
							onClick: () => onDelete(acronym),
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
						>
							<Icon name={IconName.DotsVertical} className="h-6 w-6" />
						</Button>
					)}
				/>
			</div>
		),
	},
];

const AcronymsSection = ({ onLoaded }: { onLoaded: () => void }) => {
	const [acronyms, setAcronyms] = useState<Acronym[]>([]);
	const [loading, setLoading] = useState(true);
	const [modalOpen, setModalOpen] = useState(false);
	const [editingAcronym, setEditingAcronym] = useState<Acronym | null>(null);
	const [confirmDelete, setConfirmDelete] = useState<Acronym | null>(null);
	const [name, setName] = useState('');
	const [description, setDescription] = useState('');
	// The last answer from the name check, keyed by the name it was asked about.
	const [nameCheck, setNameCheck] = useState<{ name: string; exists: boolean } | null>(null);

	const isEditing = editingAcronym !== null;

	// A name is only checked when there is one and it is not the acronym's own.
	const trimmedName = name.trim();
	const needsNameCheck =
		trimmedName !== '' && !(isEditing && trimmedName === editingAcronym.name);
	// Checking is whatever has no answer yet for the name now typed, so it
	// needs no state of its own and cannot be left stuck on by a stale reply.
	const nameCheckSettled = nameCheck?.name === trimmedName;
	const nameExists = needsNameCheck && nameCheckSettled && nameCheck.exists;
	const checkingName = needsNameCheck && !nameCheckSettled;

	const fetchAcronyms = useCallback(async () => {
		setLoading(true);
		try {
			const data = await acronymsApi.get();
			setAcronyms(data);
		} catch {
			setAcronyms([]);
		} finally {
			setLoading(false);
		}
	}, []);

	// First load. `loading` already starts true, so nothing is set up front.
	useEffect(() => {
		let cancelled = false;
		acronymsApi
			.get()
			.then((data) => {
				if (!cancelled) setAcronyms(data);
			})
			.catch(() => {
				if (!cancelled) setAcronyms([]);
			})
			.finally(() => {
				if (cancelled) return;
				setLoading(false);
				onLoaded();
			});
		return () => {
			cancelled = true;
		};
	}, [onLoaded]);

	useEffect(() => {
		if (!needsNameCheck) return;

		const timer = setTimeout(async () => {
			let exists = false;
			try {
				({ exists } = await acronymsApi.checkName(trimmedName));
			} catch {
				exists = false;
			}
			setNameCheck({ name: trimmedName, exists });
		}, 1000);

		return () => clearTimeout(timer);
	}, [trimmedName, needsNameCheck]);

	const openAddModal = () => {
		setEditingAcronym(null);
		setName('');
		setDescription('');
		setModalOpen(true);
	};

	const openEditModal = (a: Acronym) => {
		setEditingAcronym(a);
		setName(a.name);
		setDescription(a.description);
		setModalOpen(true);
	};

	const handleClose = () => {
		setModalOpen(false);
		setEditingAcronym(null);
		setName('');
		setDescription('');
		setNameCheck(null);
	};

	const canSubmit = name.trim() && description.trim() && !nameExists && !checkingName;

	const handleSubmit = async () => {
		if (!canSubmit) return;
		if (isEditing) {
			await acronymsApi.update(editingAcronym.id, {
				name: name.trim(),
				description: description.trim(),
			});
		} else {
			await acronymsApi.create({ name: name.trim(), description: description.trim() });
		}
		handleClose();
		await fetchAcronyms();
	};

	const handleDelete = async () => {
		if (!confirmDelete) return;
		await acronymsApi.delete(confirmDelete.id);
		setConfirmDelete(null);
		await fetchAcronyms();
	};

	const hasAcronyms = acronyms.length > 0;

	return (
		<SettingsSection
			title="补充"
			hint="为您的账户、部门或数据库上下文定义释义"
			action={
				<Button
					theme={ButtonTheme.Primary}
					size={Size.REGULAR}
					type="button"
					onClick={openAddModal}
					iconPosition="left"
				>
					<Icon name={IconName.ChatBubble} className="h-6 w-6" />
					添加
				</Button>
			}
		>
			{loading ? (
				<div role="status" aria-label="加载补充中">
					<SkeletonTable columns={3} rows={5} />
				</div>
			) : hasAcronyms ? (
				<Table
					columns={acronymColumns(openEditModal, setConfirmDelete)}
					rows={acronyms}
					rowKey={(a) => a.id}
					layout="auto"
				/>
			) : (
				<EmptyState
					variant={EmptyStateVariant.Inline}
					title="尚未创建任何补充"
					icon={IconName.ChatBubble}
					className={TABLE_CARD_CONTAINER_CLASSNAME}
				/>
			)}

			<ModalCreateNewItem
				open={modalOpen}
				onClose={handleClose}
				icon={IconName.ChatBubble}
				title={isEditing ? '编辑补充' : '添加补充'}
				submitLabel={isEditing ? '保存' : '添加'}
				onSubmit={handleSubmit}
				canSubmit={Boolean(canSubmit)}
				error={nameExists ? '已存在同名缩略语' : null}
			>
				<div>
					<label className="mb-1 block text-sm font-semibold text-body">名称</label>
					<TextInput
						type="text"
						value={name}
						onChange={(e) => setName(e.target.value)}
						placeholder="名称"
						error={nameExists}
					/>
					{checkingName && name.trim() && (
						<p className="mt-1 text-xs text-secondary">正在检查名称…</p>
					)}
				</div>
				<div>
					<label className="mb-1 block text-sm font-semibold text-body">
						描述
					</label>
					<Textarea
						value={description}
						onChange={(e) => setDescription(e.target.value)}
						placeholder="添加简短描述"
						rows={4}
					/>
				</div>
			</ModalCreateNewItem>

			<ConfirmModal
				open={confirmDelete !== null}
				title="删除缩略语"
				message="确定要删除此缩略语吗？此操作无法撤销。"
				onConfirm={handleDelete}
				onCancel={() => setConfirmDelete(null)}
			/>
		</SettingsSection>
	);
};

const CustomPromptsSection = ({
	title,
	subtitle,
	prompts,
	loading,
	onCreate,
	onUpdate,
	onDelete,
}: CustomPromptsSectionProps) => {
	const hasPrompts = prompts.length > 0;
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState('');
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);

	const handleButtonClick = () => {
		setSaveError(null);
		setDraft(hasPrompts ? prompts[0].content : '');
		setEditing(true);
	};

	const handleSave = async () => {
		// A second click while the request is in flight would repeat it (a
		// repeated delete fails: the prompt is already gone).
		if (saving) return;
		setSaving(true);
		setSaveError(null);
		try {
			const trimmed = draft.trim();
			let ok = true;
			if (hasPrompts) {
				ok = trimmed
					? await onUpdate(prompts[0].id, trimmed)
					: await onDelete(prompts[0].id);
			} else if (trimmed) {
				ok = await onCreate(trimmed);
			}
			// Stays open on a failed write, with the draft, so nothing typed is lost.
			if (ok) setEditing(false);
			else setSaveError('提示词保存失败。请重试。');
		} finally {
			setSaving(false);
		}
	};

	// Closing mid-write would let its completion close a reopened editor.
	const handleCancel = () => {
		if (saving) return;
		setEditing(false);
	};

	return (
		<>
			<SettingsSection
				title={title}
				hint={subtitle}
				action={
					editing ? (
						<div className="flex items-center gap-2">
							<Button
								theme={ButtonTheme.DangerOutline}
								type="button"
								disabled={saving}
								onClick={handleCancel}
							>
								放弃
							</Button>
							<Button
								theme={ButtonTheme.Primary}
								type="button"
								iconPosition="left"
								disabled={saving || (!hasPrompts && draft.trim() === '')}
								onClick={() => {
									void handleSave();
								}}
							>
								{saving ? (
									<Spinner aria-label="保存中" className="h-6 w-6" />
								) : (
									<Icon name={IconName.Save} className="h-6 w-6" aria-hidden />
								)}
								{saving ? '保存中…' : '保存'}
							</Button>
						</div>
					) : (
						<Button
							theme={ButtonTheme.Primary}
							size={Size.REGULAR}
							type="button"
							onClick={handleButtonClick}
							iconPosition="left"
						>
							<Icon name={IconName.Pencil} className="h-6 w-6" />
							{hasPrompts ? '编辑' : '添加'}
						</Button>
					)
				}
			>
				{editing ? (
					<div className="space-y-2">
						{/* The same dashed text-edit surface the description uses. */}
						<div className="settings-edit-field">
							<Textarea
								value={draft}
								onChange={(e) => {
									setDraft(e.target.value);
									setSaveError(null);
								}}
								placeholder="输入您的自定义提示词前缀…"
								rows={Math.max(4, draft.split('\n').length)}
								readOnly={saving}
								aria-label="提示词"
								autoFocus
							/>
						</div>
						{saveError ? (
							<p role="alert" className="text-sm text-error-text">
								{saveError}
							</p>
						) : null}
					</div>
				) : hasPrompts ? (
					<div className="space-y-3">
						<div className="rounded-lg border border-[var(--color-menu-divider)] bg-surface-default p-4">
							<p className="whitespace-pre-wrap wrap-anywhere text-sm text-body">
								{prompts[0].content}
							</p>
						</div>
					</div>
				) : loading ? (
					<div
						className={`space-y-3 p-4 ${TABLE_CARD_CONTAINER_CLASSNAME}`}
						role="status"
						aria-label="加载自定义提示词中"
					>
						<SkeletonBlock className="h-3 w-20" />
						<SkeletonBlock
							variant={SkeletonVariant.RECTANGLE}
							className="h-24 w-full"
						/>
					</div>
				) : (
					<EmptyState
						variant={EmptyStateVariant.Inline}
						icon={IconName.ChatBubble}
						title="暂无提示词"
						className={TABLE_CARD_CONTAINER_CLASSNAME}
					/>
				)}
			</SettingsSection>
		</>
	);
};

export default function SemanticInputSettingsPage() {
	const [prompts, setPrompts] = useState<Prompt[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	// Each section reads its own list, so the page is shown once both have arrived.
	const [acronymsLoaded, setAcronymsLoaded] = useState(false);
	const markAcronymsLoaded = useCallback(() => setAcronymsLoaded(true), []);
	const ready = !loading && acronymsLoaded;

	// First load. `loading` starts true and `error` starts null, so nothing is
	// set up front.
	useEffect(() => {
		let cancelled = false;
		promptsApi
			.get()
			.then((data) => {
				if (!cancelled) setPrompts(data);
			})
			.catch(() => {
				if (!cancelled) setError('加载自定义提示词失败。');
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const handleCreate = async (content: string): Promise<boolean> => {
		try {
			const created = await promptsApi.create({ content });
			setPrompts((prev) => [created, ...prev]);
			return true;
		} catch {
			// The create may have committed with its response lost: reload, so a retry
			// edits that prompt instead of adding a second one.
			try {
				const adopted = promptsAfterFailedCreate(await promptsApi.get(), content);
				if (adopted) {
					setPrompts(adopted);
					return true;
				}
			} catch {
				// Keep the failure below.
			}
			return false;
		}
	};

	const handleUpdate = async (id: string, content: string): Promise<boolean> => {
		try {
			const updated = await promptsApi.update(id, { content });
			setPrompts((prev) => prev.map((p) => (p.id === id ? updated : p)));
			return true;
		} catch {
			return false;
		}
	};

	const handleDelete = async (id: string): Promise<boolean> => {
		try {
			const response = await promptsApi.delete(id);
			if (!response.ok) throw new Error('删除失败');
			setPrompts((prev) => prev.filter((p) => p.id !== id));
			return true;
		} catch {
			return false;
		}
	};

	return (
		<>
			{error ? (
				<div className="shrink-0 border-b border-error-bg bg-error-bg px-7 py-3 text-sm text-error-text sm:px-10 dark:border-error-bg dark:bg-error-bg">
					{error}
				</div>
			) : null}

			<main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-surface-system p-10">
				{/* Nothing of the page is shown until both lists are known, so the
				    title and empty sections do not flash before the data replaces
				    them. The sections stay mounted, hidden, because they do the loading. */}
				{!ready && (
					<div className="flex flex-1 items-center justify-center">
						<ProductSpinner aria-label="加载语义输入中" />
					</div>
				)}
				{ready ? (
					<StickyPageHeader contentClassName="max-w-[900px]">
						<div className="flex items-center gap-3">
							<Icon
								name={IconName.SemanticFabric}
								className="h-6 w-6 shrink-0 text-body"
							/>
							<Text as="h1" variant={TextVariant.PageTitle}>
								语义输入
							</Text>
						</div>
					</StickyPageHeader>
				) : null}
				<div className={`mx-auto w-full max-w-[900px] space-y-5 ${ready ? '' : 'hidden'}`}>
					<CustomPromptsSection
						title="自定义提示词"
						subtitle="自动应用于此账户中所有用户提示词的默认提示词前缀"
						prompts={prompts}
						loading={loading}
						onCreate={handleCreate}
						onUpdate={handleUpdate}
						onDelete={handleDelete}
					/>
					<AcronymsSection onLoaded={markAcronymsLoaded} />
				</div>
			</main>
		</>
	);
}
