// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { UserAvatar } from '@/common/UserAvatar';
import { useEffect, useState } from 'react';
import Image from 'next/image';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { conversationUploadsApi } from '@/api/conversationUploads';
import { Button } from '@/common/Button';
import { formatDate } from '@/common/date';
import { FilterMenu } from '@/common/FilterMenu';
import { NoResults } from '@/common/EmptyState';
import { Icon, IconName } from '@/common/icons';
import { InputsSearch } from '@/common/InputsSearch';
import { ConfirmModal } from '@/common/modal';
import { PopoverMenu } from '@/common/PopoverMenu';
import { SortMenu } from '@/common/SortMenu';
import { Spinner } from '@/common/Spinner';
import { Table } from '@/common/Table';
import { Text } from '@/common/Text';
import { TextVariant } from '@/enums/text';
import { Toast } from '@/common/Toast';
import { ButtonTheme, Size } from '@/enums/button';
import { ConversationUploadStatus } from '@/enums/conversationUploads';
import { ToastVariant } from '@/enums/toast';
import {
	conversationUploadQueries,
	invalidateConversationUploads,
	isProcessing,
	nextIngestLapse,
} from '@/lib/queries/conversationUploads';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import type { ConversationUpload, ConversationUploadState } from '@/types/conversationUploads';
import type { SortDirection, SortMenuOption } from '@/types/sortMenu';
import type { TableColumn } from '@/types/table';
import { TAGS_PANEL_PADDING } from '../tags/tags-path';
import {
	baseName,
	canRebuild,
	fileType,
	fileTypeLabel,
	formatFileSize,
	rebuildBlockedReason,
	shownNames,
	SORT_PARAM,
	STATE_LABEL,
	statusLabel,
	uploaderName,
	uploadState,
	type FileSortField,
} from './files';
import { FileUploadModal, type UploadOutcome } from './FileUploadModal';
import { initials } from '@/lib/initials';

const PAGE_SIZE = 10;
const TOAST_MS = 5000;

type UploadToast = { message: string; variant: ToastVariant };

/** Announced once every file of a round went through; problems are told in the popup. */
const successToast = (total: number): UploadToast => ({
	message: `${total}/${total} 个文件上传成功。图谱将在后台构建。`,
	variant: ToastVariant.Success,
});

const errorToast = (message: string): UploadToast => ({ message, variant: ToastVariant.Error });

/** Long enough that typing a name sends one search, not one per letter. */
const SEARCH_DEBOUNCE_MS = 300;

const SORT_OPTIONS: SortMenuOption<FileSortField>[] = [
	{ key: 'name', label: '文件名' },
	{ key: 'type', label: '文件类型' },
	{ key: 'size', label: '文件大小' },
	{ key: 'status', label: '状态' },
	{ key: 'uploadedBy', label: '上传者' },
	{ key: 'uploadedAt', label: '上传日期' },
];

/** Who uploaded, with the initial the rest of the app draws a person as. */
const UploaderCell = ({ name, image }: { name: string; image?: string | null }) => (
	<span className="flex min-w-0 items-center gap-2">
		<UserAvatar size="sm" image={image}>
			{initials(name)}
		</UserAvatar>
		<span>{name}</span>
	</span>
);

/** Pill colours per state; same shape as the design system's Tag (h-6, rounded-lg, px-2). */
const statusPillClass = (upload: ConversationUpload): string => {
	if (isProcessing(upload)) return 'bg-[var(--color-menu-divider)] text-secondary';
	if (upload.status === ConversationUploadStatus.Ready)
		return 'bg-[var(--color-success-bg)] text-[var(--color-success)]';
	return 'bg-[var(--color-error-bg)] text-[var(--color-error-text)]';
};

/** The status as a pill, with the error a failed one carries as its tooltip. */
const StatusCell = ({ upload }: { upload: ConversationUpload }) => (
	<span
		className={`inline-flex h-6 items-center gap-1.5 rounded-lg px-2 text-sm ${statusPillClass(upload)}`}
		title={
			upload.error ??
			(uploadState(upload) === 'ingest_stalled'
				? '该摄取已运行超过一小时，不会自行完成。请删除文件后重新上传。'
				: undefined)
		}
	>
		<span
			aria-hidden
			className={`h-2 w-2 shrink-0 rounded-full bg-current ${
				isProcessing(upload)
					? 'status-breathe animate-[status-breathe_1.8s_ease-in-out_infinite]'
					: ''
			}`}
		/>
		<span>{statusLabel(upload)}</span>
	</span>
);

/** The File type column's text, so the filter matches what the table shows. */
const typeLabel = (upload: ConversationUpload): string => fileType(upload.file_name) || '—';

const deleteMessage = (upload: ConversationUpload): string =>
	`确定要删除"${upload.file_name}"吗？其对话轮次和图谱将一并被移除。此操作无法撤销。`;

export const FileManagementView = () => {
	const queryClient = useQueryClient();

	const [query, setQuery] = useState('');
	const debouncedQuery = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
	const [sortBy, setSortBy] = useState<FileSortField>('uploadedAt');
	const [direction, setDirection] = useState<SortDirection>('desc');
	const [filter, setFilter] = useState<{ type: string[]; status: string[] }>({
		type: [],
		status: [],
	});

	// Another search, filter or order starts the list over at page one.
	const listingKey = JSON.stringify([debouncedQuery, sortBy, direction, filter]);
	const [pageState, setPageState] = useState({ key: listingKey, page: 1 });
	// Stored, not only read as page one, so going back to an earlier listing starts it over too.
	if (pageState.key !== listingKey) setPageState({ key: listingKey, page: 1 });
	const page = pageState.key === listingKey ? pageState.page : 1;
	const setPage = (next: number) => setPageState({ key: listingKey, page: next });

	const uploadsQuery = useQuery(
		conversationUploadQueries.list({
			query: debouncedQuery || undefined,
			fileTypes: filter.type,
			states: filter.status as ConversationUploadState[],
			sortBy: SORT_PARAM[sortBy],
			descending: direction === 'desc',
			skip: (page - 1) * PAGE_SIZE,
			limit: PAGE_SIZE,
		}),
	);
	const listing = uploadsQuery.data;
	const uploads = listing?.data ?? [];
	const total = listing?.total ?? 0;
	const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
	// Files can leave this listing between reads: deleted elsewhere, or out of a Status filter.
	// A cached page shows its old total while it refetches, so only a settled read clamps.
	if (listing && !uploadsQuery.isPlaceholderData && !uploadsQuery.isFetching && page > lastPage)
		setPage(lastPage);
	// The file types ignore the filters, so they say whether anything was uploaded at all.
	const hasFiles = (listing?.file_types.length ?? 0) > 0;

	const [uploadOpen, setUploadOpen] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState<ConversationUpload | null>(null);
	const [toast, setToast] = useState<UploadToast | null>(null);

	// The toast dismisses itself; a newer one restarts the timer.
	useEffect(() => {
		if (toast == null) return;
		const timer = window.setTimeout(() => setToast(null), TOAST_MS);
		return () => window.clearTimeout(timer);
	}, [toast]);

	// A lapsed ingest reads as stalled on this clock, which the backend's need not
	// agree with: polling can have stopped by then and nothing else re-renders the
	// list, so the next lapse is waited for here.
	const [lapsedAt, setLapsedAt] = useState(0);
	useEffect(() => {
		const now = Date.now();
		const next = nextIngestLapse(listing?.data ?? [], now);
		if (next == null) return;
		const timer = window.setTimeout(() => setLapsedAt(Date.now()), next - now + 1);
		return () => window.clearTimeout(timer);
	}, [listing, lapsedAt]);

	const refresh = () => void invalidateConversationUploads(queryClient);

	const uploadFile = async (file: File, replace: boolean): Promise<UploadOutcome> => {
		const res = await conversationUploadsApi.upload({ file, replace });
		// A failed ingest is cleaned up, but one whose cleanup failed stays listed
		// as failed, so the list is re-read either way.
		refresh();
		if (!res.error) return { ok: true };
		return {
			ok: false,
			message: res.message ?? '文件上传失败。',
			// Only a conversation that is already there can be replaced; one still
			// being processed would refuse a replace too.
			conflict: res.status === 409 && res.code === 'exists',
		};
	};

	const rebuild = async (upload: ConversationUpload) => {
		const res = await conversationUploadsApi.rebuild(upload.id);
		refresh();
		if (res.error) setToast(errorToast(res.message ?? '图谱重建失败。'));
	};

	const remove = async (upload: ConversationUpload) => {
		const res = await conversationUploadsApi.delete(upload.id);
		refresh();
		if (res.error) {
			setToast(errorToast(res.message ?? '文件删除失败。'));
			return;
		}
		setToast({ message: `已删除"${upload.file_name}"`, variant: ToastVariant.Success });
	};

	const types = (listing?.file_types ?? []).map((value) => ({
		value,
		label: fileTypeLabel(value),
	}));
	const statuses = (listing?.states ?? []).map((value) => ({
		value,
		label: STATE_LABEL[value],
	}));
	const names = shownNames(uploads);

	const columns: TableColumn<ConversationUpload>[] = [
		{
			key: 'name',
			header: '文件名',
			cell: (upload) => <Text text={names.get(upload.id) ?? baseName(upload.file_name)} />,
			className: 'text-heading',
		},
		{
			key: 'type',
			header: '文件类型',
			width: 'w-px',
			nowrap: true,
			className: 'text-body',
			cell: typeLabel,
		},
		{
			key: 'size',
			header: '文件大小',
			width: 'w-px',
			nowrap: true,
			className: 'text-body',
			cell: (upload) => formatFileSize(upload.size_bytes),
		},
		{
			key: 'status',
			header: '状态',
			width: 'w-px',
			nowrap: true,
			className: 'text-body',
			cell: (upload) => <StatusCell upload={upload} />,
		},
		{
			key: 'uploadedBy',
			header: '上传者',
			width: 'w-px',
			nowrap: true,
			cell: (upload) => (
				<UploaderCell name={uploaderName(upload)} image={upload.uploaded_by_user?.image} />
			),
		},
		{
			key: 'uploadedAt',
			header: '上传日期',
			width: 'w-px',
			nowrap: true,
			className: 'text-body',
			cell: (upload) => formatDate(upload.uploaded_at),
		},
		{
			key: 'actions',
			header: <span className="sr-only">操作</span>,
			width: 'w-px',
			nowrap: true,
			// Hugs the menu button: tighter side padding than the other columns.
			headerClassName: 'px-2!',
			className: 'px-2!',
			cell: (upload) => (
				<span className="flex justify-end">
					<PopoverMenu
						items={[
							{
								label: '重建图谱',
								icon: <Icon name={IconName.Refresh} className="h-6 w-6" />,
								onClick: () => void rebuild(upload),
								disabled: !canRebuild(upload),
								disabledReason: rebuildBlockedReason(upload),
							},
							{
								label: '删除',
								icon: <Icon name={IconName.Trash} className="h-6 w-6" />,
								onClick: () => setConfirmDelete(upload),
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
								aria-label={`${upload.file_name} 的操作`}
							>
								<Icon name={IconName.DotsVertical} className="h-6 w-6" />
							</Button>
						)}
					/>
				</span>
			),
		},
	];

	const uploadButton = (
		<Button
			theme={ButtonTheme.Primary}
			size={Size.REGULAR}
			type="button"
			iconPosition="left"
			onClick={() => setUploadOpen(true)}
		>
			<Icon name={IconName.File} className="h-6 w-6" />
			{hasFiles ? '上传新文件' : '上传文件'}
		</Button>
	);

	let body;
	if (uploadsQuery.isPending) {
		body = (
			<div role="status" className="flex flex-1 items-center justify-center">
				<Spinner aria-label="加载文件" />
			</div>
		);
	} else if (uploadsQuery.isError && listing == null) {
		body = (
			<div role="alert" className="flex flex-1 items-center justify-center">
				<p className="text-sm text-error-text">{uploadsQuery.error.message}</p>
			</div>
		);
	} else if (!hasFiles) {
		body = (
			<div className="mx-auto flex w-full max-w-[900px] flex-1 flex-col gap-5">
				{/* Same layout and art as the Zones empty state. */}
				<div
					role="status"
					className="flex w-full flex-1 flex-col items-center justify-center gap-4 text-center"
				>
					<Image
						src="/empty-state/files-light.svg"
						alt=""
						width={684}
						height={291}
						unoptimized
						className="block h-auto w-full max-w-[684px] dark:hidden"
					/>
					<Image
						src="/empty-state/files-dark.svg"
						alt=""
						width={684}
						height={291}
						unoptimized
						className="hidden h-auto w-full max-w-[684px] dark:block"
					/>
					<p className="text-sm font-semibold text-body">尚未上传任何文件</p>
					{uploadButton}
				</div>
			</div>
		);
	} else {
		body = (
			<div className="flex w-full flex-1 flex-col gap-5">
				<div className="flex items-center gap-3">
					<Icon name={IconName.File} className="h-6 w-6 shrink-0 text-body" />
					<Text as="h1" variant={TextVariant.PageTitle}>
						文件管理
					</Text>
				</div>

				<div className="flex items-center gap-3">
					<InputsSearch
						value={query}
						onChange={setQuery}
						placeholder="搜索文件…"
						aria-label="搜索文件"
						className="min-w-0 flex-1"
					/>
					<FilterMenu
						groups={[
							{ key: 'type', label: '文件类型', options: types },
							{ key: 'status', label: '状态', options: statuses },
						]}
						selected={filter}
						onChange={(key, values) =>
							setFilter((current) => ({ ...current, [key]: values }))
						}
						onReset={() => setFilter({ type: [], status: [] })}
					/>
					<SortMenu
						bordered
						options={SORT_OPTIONS}
						sortBy={sortBy}
						direction={direction}
						onChange={(nextSortBy, nextDirection) => {
							setSortBy(nextSortBy);
							setDirection(nextDirection);
						}}
					/>
					{uploadButton}
				</div>

				{uploads.length > 0 ? (
					<Table
						columns={columns}
						layout="auto"
						rows={uploads}
						rowKey={(upload) => upload.id}
						pagination={
							total > PAGE_SIZE
								? {
										page,
										pageSize: PAGE_SIZE,
										totalItems: total,
										onPageChange: setPage,
										rangeTextFormatFn: ({
											firstItemIndex,
											lastItemIndex,
											totalItems,
										}) =>
											`第 ${firstItemIndex}-${lastItemIndex} 条，共 ${totalItems} 条`,
									}
								: undefined
						}
					/>
				) : (
					<NoResults
						className="flex-1"
						message={
							debouncedQuery !== ''
								? `未找到"${debouncedQuery}"相关文件`
								: '没有符合筛选条件的文件'
						}
					/>
				)}
			</div>
		);
	}

	return (
		<main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-surface-system">
			<div className={`flex w-full flex-1 flex-col ${TAGS_PANEL_PADDING}`}>{body}</div>

			<FileUploadModal
				open={uploadOpen}
				onClose={() => setUploadOpen(false)}
				onUpload={uploadFile}
				onResult={({ total }) => setToast(successToast(total))}
			/>

			<Toast
				open={toast !== null}
				message={toast?.message ?? ''}
				// No title: the design's toast is the icon and the sentence.
				title=""
				variant={toast?.variant}
				onClose={() => setToast(null)}
			/>

			<ConfirmModal
				open={confirmDelete !== null}
				title="删除文件"
				message={confirmDelete == null ? '' : deleteMessage(confirmDelete)}
				onConfirm={() => {
					if (confirmDelete != null) void remove(confirmDelete);
					setConfirmDelete(null);
				}}
				onCancel={() => setConfirmDelete(null)}
			/>
		</main>
	);
};
