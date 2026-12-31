// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Button } from '@/common/Button';
import { ButtonTheme } from '@/enums/button';
import { useEffect, useMemo, useState } from 'react';

import { EmptyState, NoResults } from '@/common/EmptyState';
import { FilterMenu, type FilterGroup } from '@/common/FilterMenu';
import { InputsSearch } from '@/common/InputsSearch';
import { PageTitle } from '@/common/PageTitle';
import { SortMenu, TOOLBAR_BUTTON } from '@/common/SortMenu';
import { AnalyticsCard } from './AnalyticsCard';
import { FeedbackSection } from './FeedbackSection';
import { ToastVariant } from '@/enums/toast';
import { Icon, IconName } from '@/common/icons';
import { SkeletonBlock, SkeletonTable } from '@/common/Skeleton';
import { SkeletonVariant } from '@/enums/skeleton';
import { Table, TablePager } from '@/common/Table';
import { Toast } from '@/common/Toast';
import { UserAvatar } from '@/common/UserAvatar';
import { initials } from '@/lib/initials';
import { analyticsApi } from '@/api/analytics';
import { formatDate } from '@/common/date';
import { downloadTextFile, toCsv } from '@/lib/data/connector-list';
import { usePagination } from '@/hooks/usePagination';
import type { ConversationAnalytics } from '@/types/analytics';
import type { SortDirection, SortMenuOption } from '@/types/sortMenu';
import type { TableColumn } from '@/types/table';

// Turn status as the router recorded it, shared by the table badge and the
// CSV export. Anything other than "ok" is a failed turn: "error" (agent/stream
// failure) or "model_error" (LLM outage that streamed a user-visible notice
// instead of an answer). null = still streaming, or written before auditing
// existed.
const STATUS_LABELS: Record<string, string> = {
	ok: '成功',
	error: '失败',
	model_error: '失败（模型不可用）',
};

const formatStatus = (status: string | null | undefined): string =>
	status == null || status === '' ? '—' : (STATUS_LABELS[status] ?? status);

const formatDuration = (durationMs: number | null | undefined): string =>
	durationMs == null ? '—' : `${durationMs} ms`;

const CSV_HEADERS = ['时间戳', '用户', '来源', '状态', '耗时', '问题', '推理', 'SQL'];

const downloadRows = (analytics: ConversationAnalytics[]) => {
	const csv = toCsv(
		CSV_HEADERS,
		analytics.map((row) => [
			formatDate(row.question_timestamp),
			row.user.name || row.user.email,
			row.source ?? '',
			formatStatus(row.status),
			row.duration_ms == null ? '' : String(row.duration_ms),
			row.question ?? '',
			row.response ?? '',
			row.sql ?? '',
		]),
	);
	downloadTextFile(
		`auto-ontology-analytics-${formatDate(Date.now(), 'YYYY-MM')}.csv`,
		`\uFEFF${csv}`,
		'text/csv;charset=utf-8;',
	);
};

const COLUMNS: TableColumn<ConversationAnalytics>[] = [
	{
		key: 'question_timestamp',
		header: '时间戳',
		width: 'w-44',
		nowrap: true,
		className: 'text-body',
		cell: (row) => formatDate(row.question_timestamp),
	},
	{
		key: 'user',
		header: '用户',
		width: 'w-56',
		nowrap: true,
		truncate: true,
		className: 'text-body',
		// The person's photo (or their initials) beside the name, as the glossary's owner column shows.
		cell: (row) => (
			<span className="flex min-w-0 items-center gap-1">
				<UserAvatar size="md" image={row.user.image}>
					{initials(row.user.name || row.user.email)}
				</UserAvatar>
				<span className="min-w-0 truncate">{row.user.name || row.user.email}</span>
			</span>
		),
		title: (row) => row.user.name || row.user.email,
	},
	{
		key: 'source',
		header: '来源',
		width: 'w-40',
		nowrap: true,
		truncate: true,
		className: 'text-body uppercase',
		cell: (row) => row.source ?? '—',
		title: (row) => row.source ?? '',
	},
	{
		key: 'status',
		header: '状态',
		width: 'w-24',
		nowrap: true,
		cell: (row) =>
			row.status == null ? (
				<span className="text-secondary">—</span>
			) : (
				<span
					className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-xs ${
						row.status !== 'ok' ? 'bg-error-bg text-error-text' : 'bg-success-bg text-success'
					}`}
				>
					{formatStatus(row.status)}
				</span>
			),
		title: (row) => formatStatus(row.status),
	},
	{
		key: 'duration_ms',
		header: '耗时',
		width: 'w-24',
		nowrap: true,
		className: 'text-body',
		cell: (row) => formatDuration(row.duration_ms),
		title: (row) => formatDuration(row.duration_ms),
	},
	{
		key: 'question',
		header: '问题',
		truncate: true,
		className: 'text-body',
		cell: (row) => row.question,
		title: (row) => row.question ?? '',
	},
	{
		key: 'response',
		header: '推理',
		truncate: true,
		className: 'text-body',
		cell: (row) => row.response,
		title: (row) => row.response ?? '',
	},
	{
		key: 'sql',
		header: 'SQL',
		truncate: true,
		cell: (row) => row.sql,
		title: (row) => row.sql ?? '',
	},
];

type SortKey = 'timestamp' | 'user' | 'source' | 'question';

const SORT_OPTIONS: SortMenuOption<SortKey>[] = [
	{ key: 'timestamp', label: '时间戳' },
	{ key: 'user', label: '用户' },
	{ key: 'source', label: '来源' },
	{ key: 'question', label: '问题' },
];

const userLabel = (row: ConversationAnalytics): string => row.user.name || row.user.email;

const sortValue = (row: ConversationAnalytics, key: SortKey): string => {
	switch (key) {
		case 'timestamp':
			return row.question_timestamp;
		case 'user':
			return userLabel(row);
		case 'source':
			return row.source ?? '';
		case 'question':
			return row.question ?? '';
	}
};

type Filters = { users: string[]; sources: string[] };
const EMPTY_FILTERS: Filters = { users: [], sources: [] };

export const AnalyticsView = () => {
	const [rows, setRows] = useState<ConversationAnalytics[]>([]);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState('');
	const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
	const [sortBy, setSortBy] = useState<SortKey>('timestamp');
	const [direction, setDirection] = useState<SortDirection>('desc');
	// Whether the list has scrolled, which is when the toolbar's divider shows.
	const [scrolled, setScrolled] = useState(false);
	// Cards are the default, as in the glossary; the button beside Sort switches to the table.
	const [cardView, setCardView] = useState(true);

	// The whole report is read once, as the download does, so that search,
	// filters and sorting work across every row and not only the page on screen.
	useEffect(() => {
		let cancelled = false;

		(async () => {
			setLoading(true);
			const res = await analyticsApi.list();
			if (cancelled) return;
			if (res.error) {
				setError(res.message ?? '加载统计数据失败');
			} else {
				setError(null);
				setRows(res.data ?? []);
				setTotal(res.total);
			}
			setLoading(false);
		})();

		return () => {
			cancelled = true;
		};
	}, []);

	const needle = searchQuery.trim().toLowerCase();
	const visibleRows = useMemo(() => {
		const matches = rows.filter(
			(row) =>
				(needle === '' ||
					[userLabel(row), row.source, row.question, row.response, row.sql].some(
						(field) => (field ?? '').toLowerCase().includes(needle),
					)) &&
				(filters.users.length === 0 || filters.users.includes(row.user.id)) &&
				(filters.sources.length === 0 || filters.sources.includes(row.source ?? '')),
		);
		return [...matches].sort((left, right) => {
			const order = sortValue(left, sortBy).localeCompare(
				sortValue(right, sortBy),
				undefined,
				{
					numeric: true,
					sensitivity: 'base',
				},
			);
			return direction === 'asc' ? order : -order;
		});
	}, [rows, needle, filters, sortBy, direction]);

	const filterGroups = useMemo<FilterGroup[]>(() => {
		// Names are not unique, so users are told apart by account id, and by email
		// in the label when two accounts share a name.
		const accounts = new Map(rows.map((row) => [row.user.id, row.user] as const));
		const nameCounts = new Map<string, number>();
		accounts.forEach((user) => {
			const name = user.name || user.email;
			nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
		});
		const userOptions = [...accounts.values()]
			.map((user) => {
				const name = user.name || user.email;
				const label = (nameCounts.get(name) ?? 0) > 1 ? `${name} (${user.email})` : name;
				return { value: user.id, label };
			})
			.sort((left, right) => left.label.localeCompare(right.label));
		const unique = (values: string[]) =>
			[...new Set(values.filter((value) => value !== ''))]
				.sort((left, right) => left.localeCompare(right))
				.map((value) => ({ value, label: value }));
		return [
			{ key: 'users', label: '用户', options: userOptions },
			{
				key: 'sources',
				label: '来源',
				options: unique(rows.map((row) => row.source ?? '')),
			},
		];
	}, [rows]);

	const filtering = needle !== '' || filters.users.length > 0 || filters.sources.length > 0;
	const { skip, pageSize, pagination } = usePagination({
		totalItems: visibleRows.length,
		resetKey: `${needle}|${filters.users.join()}|${filters.sources.join()}|${sortBy}|${direction}`,
	});
	const pageRows = visibleRows.slice(skip, skip + pageSize);

	return (
		<div className="flex h-full w-full flex-col bg-surface-default dark:bg-surface-system">
			{/* The toolbar stays put while the table scrolls beneath it. */}
			{!loading && total > 0 && (
				<div
					className={`sticky top-0 z-10 shrink-0 border-b bg-surface-system px-10 pt-10 ${scrolled ? 'border-divider' : 'border-transparent'}`}
				>
					<PageTitle icon={IconName.ChartLine} className="mb-5">
						统计
					</PageTitle>
					<div className="mb-5 flex items-center gap-2">
						<InputsSearch
							value={searchQuery}
							onChange={setSearchQuery}
							placeholder="搜索统计…"
							aria-label="搜索统计"
							className="min-w-0 flex-1"
						/>
						<div className="flex shrink-0 items-center gap-2">
							<FilterMenu
								groups={filterGroups}
								selected={filters}
								onChange={(key, values) =>
									setFilters((current) => ({ ...current, [key]: values }))
								}
								onReset={() => setFilters(EMPTY_FILTERS)}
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
							<button
								type="button"
								onClick={() => setCardView((current) => !current)}
								aria-label={
									cardView ? '切换到表格视图' : '切换到卡片视图'
								}
								className={`inline-flex items-center justify-center transition-colors ${TOOLBAR_BUTTON}`}
							>
								<Icon
									name={cardView ? IconName.ViewList : IconName.ViewCard}
									className="h-6 w-6"
								/>
							</button>
							{/* "Green Outline" from the design system's Buttons page. */}
							<Button
								theme={ButtonTheme.Outline}
								iconPosition="left"
								disabled={visibleRows.length === 0}
								onClick={() => downloadRows(visibleRows)}
							>
								<Icon name={IconName.Download} className="h-6 w-6" />
								下载
							</Button>
						</div>
					</div>
				</div>
			)}

			<div
				className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface-system px-10 pt-0 pb-10"
				onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
			>
				{loading && (
					// The toolbar above only appears once there are rows, so the title, search row and
					// table are all drawn here, in the places they will land.
					<div role="status" aria-label="正在加载统计" className="pt-10">
						<div aria-hidden className="mb-5 flex h-9 items-center gap-3">
							<SkeletonBlock
								onPage
								variant={SkeletonVariant.CIRCLE}
								className="h-6 w-6 shrink-0"
							/>
							<SkeletonBlock onPage className="h-6 w-28" />
						</div>
						<div aria-hidden className="mb-5 flex items-center gap-2">
							<SkeletonBlock
								onPage
								variant={SkeletonVariant.RECTANGLE}
								className="h-9 min-w-0 flex-1"
							/>
							<SkeletonBlock
								onPage
								variant={SkeletonVariant.RECTANGLE}
								className="h-9 w-9 shrink-0"
							/>
							<SkeletonBlock
								onPage
								variant={SkeletonVariant.RECTANGLE}
								className="h-9 w-[116px] shrink-0"
							/>
						</div>
						<SkeletonTable columns={8} rows={10} />
					</div>
				)}

				{!loading && error == null && total === 0 && (
					<EmptyState
						icon={IconName.ChartLine}
						title="暂无统计记录"
						description="在会话中发送消息时，系统会自动记录统计数据。"
					/>
				)}

				{!loading &&
					error == null &&
					total > 0 &&
					visibleRows.length === 0 &&
					filtering && <NoResults message="没有符合搜索或筛选条件的统计" />}

				{!loading && error == null && pageRows.length > 0 && cardView && (
					<ul className="flex flex-col gap-4 pt-1">
						{pageRows.map((row) => (
							<AnalyticsCard key={row.id} row={row} />
						))}
					</ul>
				)}

				{!loading && error == null && pageRows.length > 0 && !cardView && (
					<Table columns={COLUMNS} rows={pageRows} rowKey={(row) => row.id} />
				)}

				{/* Under the table, as in the glossary's table view, and at the foot of the page when the rows leave room. */}
				{!loading && error == null && pageRows.length > 0 && (
					<TablePager pagination={pagination} className="mt-auto pt-4" />
				)}

				{/* The collected 👍/👎, at the foot of the report — see FeedbackSection
				for the corrected-SQL→verified-query loop it closes. */}
				<FeedbackSection />
			</div>

			<Toast
				open={error !== null}
				message={error ?? ''}
				title="无法加载统计"
				variant={ToastVariant.Error}
				onClose={() => setError(null)}
			/>
		</div>
	);
};
