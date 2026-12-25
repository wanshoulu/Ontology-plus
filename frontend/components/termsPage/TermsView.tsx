// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { TextInput, Textarea } from '@/common/Input';
import {
	PaginationArrowButton,
	PaginationItemRangeText,
	PaginationNavigationGroup,
	PaginationPageList,
	PaginationRoot,
} from '@nvidia/foundations-react-core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { Placeholders } from '@/assets/images/placeholders';
import type { BreadcrumbItem } from '@/common/Breadcrumbs';
import { Button } from '@/common/Button';
import { EmptyState, NoResults } from '@/common/EmptyState';
import { Size, ButtonTheme } from '@/enums/button';
import { Icon, IconName } from '@/common/icons';
import { InfiniteScroll } from '@/common/InfiniteScroll';
import { SkeletonBlock } from '@/common/Skeleton';
import { SkeletonVariant } from '@/enums/skeleton';
import { ConfirmModal, ModalCreateNewItem } from '@/common/modal';
import { termsApi } from '@/api/terms';
import { sqlAttributesApi } from '@/api/sqlAttributes';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { DEFAULT_PAGE_SIZE, useInfiniteList } from '@/hooks/useInfiniteList';
import { type ComposerEditValue } from '@/common/SinglePageComposer';
import { entitySidePanel, SIDE_PANEL_WIDTH } from '@/common/SidePanel';
import { ComposerColumnType, ComposerSectionKind } from '@/enums/datasources';
import { useBreadcrumbTrail } from '@/contexts/BreadcrumbContext';
import { TagItemType } from '@/enums/tags';
import { ToastVariant } from '@/enums/toast';
import { attributeStatus, attributesRollup, fieldStatus } from '@/lib/certification';
import { useCelebrateOnSave } from '@/hooks/useCelebrateOnSave';
import {
	TAGS_SECTION_ID,
	entityTagsSection,
	fetchTagOptions,
	stagedTagIds,
	syncTags,
} from '@/lib/tags';
import { sampleValuesEditable, sampleValuesReadOnlyHint } from '@/lib/column-types';
import { canEditEntity, changedOwnerId, entityOwnerSection } from '@/lib/owners';
import { fetchOwnerDirectory, ownerQueries } from '@/lib/queries/owners';
import { OwnerPermission } from '@/types/owners';
import { useSession } from '@/auth/auth-client';
import type { SortDirection } from '@/types/sortMenu';
import { CertificationStatus } from '@/enums/certification';
import { TermSortKey, TermsViewMode } from '@/enums/termsListing';
import { CERTIFICATION_LABEL } from '@/common/CertificationBadge';
import { EMPTY_TERM_FILTERS, hasActiveFilters } from '@/lib/termsListing';
import { tagQueries } from '@/lib/queries/tags';
import type { TermDraft, TermFilters, TermsEditing } from '@/types/termsListing';
import { TermCard } from './TermCard';
import { TermEditCard } from './TermEditCard';
import { TermsTable } from './TermsTable';
import { TermsToolbar } from './TermsToolbar';
import { PageTitle } from '@/common/PageTitle';
import type { TermFilterOptions } from '@/types/termsListing';
import { SinglePageView, type SinglePageFormat } from '@/common/SinglePageView';
import { SqlEditor } from '@/common/SqlBlock';
import { Toast } from '@/common/Toast';
import type { ColumnAttribute, SqlAttribute, Term, TermCount, TermDetail } from '@/types/terms';

const termFocusTrail = ({
	focusId,
	sqlAttrId,
	colAttrId,
	termName,
	sqlAttrName,
	colAttrName,
}: {
	focusId: string | null;
	sqlAttrId: string | null;
	colAttrId: string | null;
	termName?: string;
	sqlAttrName?: string;
	colAttrName?: string;
}): BreadcrumbItem[] => {
	if (focusId == null) return [];

	const term: BreadcrumbItem = {
		label: termName ?? focusId,
		href: `/terms?focus=${encodeURIComponent(focusId)}`,
		icon: 'term',
	};
	if (sqlAttrId != null) return [term, { label: sqlAttrName ?? sqlAttrId, icon: 'code-bracket' }];
	if (colAttrId != null) return [term, { label: colAttrName ?? colAttrId, icon: 'attributes' }];
	return [term];
};

type SqlAttributeDeleteTarget = {
	id: string;
	name: string;
};

/**
 * AO "Glossary (Term) - Change View" loading state: three cards that fade to 100% / 60% / 40%.
 * Each is a 8px card with a Background/System stroke and a 20px default-surface body: a 24px
 * circle and title bar with a 182px tags bar, a description bar, then four 72px stat boxes.
 */

const LOADING_SKELETON_OPACITIES = ['opacity-100', 'opacity-60', 'opacity-40'] as const;

const TermLoadingCard = ({ className }: { className: string }) => (
	<div
		aria-hidden
		className={`overflow-clip rounded-lg border border-surface-system ${className}`}
	>
		<div className="flex flex-col gap-2 bg-surface-default p-5">
			<div className="flex flex-col gap-1">
				<div className="flex items-center gap-5">
					<div className="flex min-w-0 flex-1 items-center gap-1">
						<SkeletonBlock
							variant={SkeletonVariant.CIRCLE}
							className="h-6 w-6 shrink-0"
						/>
						<SkeletonBlock className="h-6 flex-1" />
					</div>
					<SkeletonBlock className="h-6 w-[182px] shrink-0" />
				</div>
				<div className="py-1">
					<SkeletonBlock className="h-6 w-full" />
				</div>
			</div>
			<div className="flex h-[72px] gap-3">
				<SkeletonBlock variant={SkeletonVariant.RECTANGLE} className="h-full w-[201px]" />
				<SkeletonBlock variant={SkeletonVariant.RECTANGLE} className="h-full w-[201px]" />
				<SkeletonBlock variant={SkeletonVariant.RECTANGLE} className="h-full w-[201px]" />
				<SkeletonBlock
					variant={SkeletonVariant.RECTANGLE}
					className="h-full min-w-0 flex-1"
				/>
			</div>
		</div>
	</div>
);

export const TermsLoadingSkeleton = () => (
	<div className="flex flex-col gap-5" role="status" aria-label="正在加载术语">
		{LOADING_SKELETON_OPACITIES.map((opacity) => (
			<TermLoadingCard key={opacity} className={opacity} />
		))}
	</div>
);

/**
 * Per-card badge numbers, keyed by term id. The list endpoint sends them
 * alongside each page and only for that page's terms, so they accumulate as
 * pages load rather than replacing one another.
 */
type TermBadgeCounts = {
	columnAttributes: Map<string, number>;
	sqlAttributes: Map<string, number>;
	related: Map<string, number>;
};

/** Rows on a page of the table view. */
// The table view holds as many rows as fit under the toolbar, so it does not
// scroll. Heights in px: a body row, then what surrounds the rows — the
// panel's 40px padding top and bottom, the table header and card borders, the
// gap above the pagination bar and the bar itself. A few px of the bottom
// padding may be used by the last row.
const TABLE_ROW_HEIGHT = 37;
const TABLE_PAGE_CHROME = 80 + 33 + 2 + 16 + 36;
const TABLE_FIT_TOLERANCE = 4;
const DEFAULT_TABLE_PAGE_SIZE = 17;
const MIN_TABLE_PAGE_SIZE = 5;
const MAX_TABLE_PAGE_SIZE = 50;

const EMPTY_BADGE_COUNTS: TermBadgeCounts = {
	columnAttributes: new Map(),
	sqlAttributes: new Map(),
	related: new Map(),
};

const withCounts = (held: Map<string, number>, rows: TermCount[] | undefined) => {
	const merged = new Map(held);
	for (const { term_id: termId, count } of rows ?? []) merged.set(termId, count);
	return merged;
};

const FIELD_LABEL_CLASSNAME = 'mb-1.5 block text-sm font-semibold text-heading';

export const TermsView = () => {
	const router = useRouter();
	// The tag picker's options come from the shared cache rather than a read of
	// this page's own, so opening a term after a column attribute doesn't ask
	// for the vocabulary twice.
	const queryClient = useQueryClient();
	const { data: session } = useSession();
	const { data: owners = [] } = useQuery(ownerQueries.all());
	const searchParams = useSearchParams();
	const focusId = searchParams.get('focus');
	const sqlAttrId = searchParams.get('sqlAttr');
	const colAttrId = searchParams.get('colAttr');
	// Opened from a tag on an Exploration card: start filtered to that tag.
	const initialTagId = searchParams.get('tag');

	const [sqlAttrs, setSqlAttrs] = useState<SqlAttribute[]>([]);
	const [columnAttrs, setColumnAttrs] = useState<ColumnAttribute[]>([]);
	const [badgeCounts, setBadgeCounts] = useState<TermBadgeCounts>(EMPTY_BADGE_COUNTS);
	const [hasLoadedTerms, setHasLoadedTerms] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');
	const [viewMode, setViewMode] = useState<TermsViewMode>(TermsViewMode.Card);
	const [filters, setFilters] = useState<TermFilters>(
		initialTagId == null
			? EMPTY_TERM_FILTERS
			: { ...EMPTY_TERM_FILTERS, tagIds: [initialTagId] },
	);
	const [sortBy, setSortBy] = useState<TermSortKey>(TermSortKey.Name);
	const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
	const [listEditing, setListEditing] = useState(false);
	const [drafts, setDrafts] = useState<Record<string, TermDraft>>({});
	const [savingDrafts, setSavingDrafts] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const debouncedSearchQuery = useDebouncedValue(searchQuery.trim(), 1000);
	// Read inside `fetchTermsPage` to tell a response for a query that has
	// since been superseded apart from one that still describes what's on
	// screen — `useInfiniteList` already discards a stale `items`/`total`
	// response by its own request id, but the badge counts below are a side
	// effect of that same callback and need the same guard applied by hand.
	// The height of the area under the toolbar, which sets the table's page size.
	const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
	const [bodyHeight, setBodyHeight] = useState<number | null>(null);
	useEffect(() => {
		if (bodyEl == null) return undefined;
		const observer = new ResizeObserver(() => setBodyHeight(bodyEl.clientHeight));
		// Reports the first size as soon as it is observed.
		observer.observe(bodyEl);
		return () => observer.disconnect();
	}, [bodyEl]);
	const tablePageSize =
		bodyHeight == null
			? DEFAULT_TABLE_PAGE_SIZE
			: Math.min(
					MAX_TABLE_PAGE_SIZE,
					Math.max(
						MIN_TABLE_PAGE_SIZE,
						Math.floor(
							(bodyHeight - TABLE_PAGE_CHROME + TABLE_FIT_TOLERANCE) /
								TABLE_ROW_HEIGHT,
						),
					),
				);
	// Only the table is sized to the window; the cards do not start over when it is resized.
	const pagedSize = viewMode === TermsViewMode.Table ? tablePageSize : 0;
	const listingKey = JSON.stringify([
		debouncedSearchQuery,
		filters,
		sortBy,
		sortDirection,
		pagedSize,
	]);
	// The table view is paged. Another search, filter or order starts it over at page one.
	const [tablePageState, setTablePageState] = useState({ key: listingKey, page: 1 });
	const tablePage = tablePageState.key === listingKey ? tablePageState.page : 1;
	// Also covers the view and the table page, which change what is on screen
	// without changing the search, filters or order.
	const visibleKey = JSON.stringify([listingKey, viewMode, tablePage]);
	const listingKeyRef = useRef(visibleKey);
	useEffect(() => {
		listingKeyRef.current = visibleKey;
	}, [visibleKey]);
	/**
	 * The focused term as the single-term endpoint returned it. A term opened by
	 * link isn't necessarily on the pages the list has loaded, so the detail
	 * fetch below is what the header and the edit form fall back to.
	 */
	const [focusedTermDetail, setFocusedTermDetail] = useState<TermDetail | null>(null);
	const [createSqlAttrModalOpen, setCreateSqlAttrModalOpen] = useState(false);
	const [sqlAttrsEpoch, setSqlAttrsEpoch] = useState(0);
	const [columnAttrsEpoch, setColumnAttrsEpoch] = useState(0);
	const [sqlAttrName, setSqlAttrName] = useState('');
	const [sqlAttrDescription, setSqlAttrDescription] = useState('');
	const [sqlAttrSql, setSqlAttrSql] = useState('');
	const [sqlAttrValidating, setSqlAttrValidating] = useState(false);
	const [sqlAttrValidationMessage, setSqlAttrValidationMessage] = useState<string | null>(null);
	const [sqlAttrSqlValidated, setSqlAttrSqlValidated] = useState(false);
	const [sqlAttrSubmitting, setSqlAttrSubmitting] = useState(false);
	const [sqlAttrSubmitError, setSqlAttrSubmitError] = useState<string | null>(null);
	const [deletingSqlAttr, setDeletingSqlAttr] = useState<SqlAttributeDeleteTarget | null>(null);
	const [deletingSqlAttrBusy, setDeletingSqlAttrBusy] = useState(false);
	const [deleteSqlAttrError, setDeleteSqlAttrError] = useState<string | null>(null);
	const [termEditing, setTermEditing] = useState(false);
	// Whether the list has scrolled, which is when the toolbar's divider shows.
	const [bodyScrolled, setBodyScrolled] = useState(false);
	const [sqlAttrEditing, setSqlAttrEditing] = useState(false);
	const [sqlAttrEditError, setSqlAttrEditError] = useState<string | null>(null);
	const [columnAttrEditing, setColumnAttrEditing] = useState(false);
	const [columnAttrEditError, setColumnAttrEditError] = useState<string | null>(null);
	// Every write that saves on its own rather than through the Save toolbar --
	// the certification dropdowns -- reports its failure here.
	const [writeError, setWriteError] = useState<string | null>(null);

	const [prevFocusId, setPrevFocusId] = useState(focusId);
	const [prevSqlAttrId, setPrevSqlAttrId] = useState(sqlAttrId);
	const [prevColAttrId, setPrevColAttrId] = useState(colAttrId);
	if (focusId !== prevFocusId || sqlAttrId !== prevSqlAttrId || colAttrId !== prevColAttrId) {
		setPrevFocusId(focusId);
		setPrevSqlAttrId(sqlAttrId);
		setPrevColAttrId(colAttrId);
		setTermEditing(false);
		setSqlAttrEditing(false);
		setSqlAttrEditError(null);
		setColumnAttrEditing(false);
		setColumnAttrEditError(null);
		setWriteError(null);
		// Leaving the term drops the detail copy; moving between terms keeps the
		// old one on screen until the new term's fetch lands.
		if (focusId == null) setFocusedTermDetail(null);
	}
	const [sqlEditModalOpen, setSqlEditModalOpen] = useState(false);
	const [sqlEditValue, setSqlEditValue] = useState('');
	const [sqlEditOriginalValue, setSqlEditOriginalValue] = useState('');
	const [sqlEditValidating, setSqlEditValidating] = useState(false);
	const [sqlEditValidationMessage, setSqlEditValidationMessage] = useState<string | null>(null);
	const [sqlEditValidated, setSqlEditValidated] = useState(false);
	const [sqlEditSubmitting, setSqlEditSubmitting] = useState(false);
	const [sqlEditError, setSqlEditError] = useState<string | null>(null);

	// Attribute deep-links (`?focus=&colAttr=` / `?sqlAttr=`) skip the term
	// single-page fetch, so the header would otherwise fall back to the term
	// id. Load the term whenever an attribute page is open.
	useEffect(() => {
		if (focusId == null) return;
		if (colAttrId == null && sqlAttrId == null) return;

		const termId = focusId;
		let cancelled = false;
		void termsApi.get(termId).then((res) => {
			if (cancelled || res.error || res.data == null) return;
			setFocusedTermDetail(res.data);
		});
		return () => {
			cancelled = true;
		};
	}, [focusId, colAttrId, sqlAttrId]);

	const fetchTermsPage = useCallback(
		async (skip: number, limit: number) => {
			const query = debouncedSearchQuery;
			const requestKey = JSON.stringify([
				JSON.stringify([query, filters, sortBy, sortDirection, pagedSize]),
				viewMode,
				tablePage,
			]);
			// The table reads the window its page covers; the cards read from the top and go on.
			const offset = (tablePage - 1) * pagedSize;
			const res = await termsApi.list({
				...(query ? { query } : {}),
				sortBy: sortBy,
				descending: sortDirection === 'desc',
				filterOwnerIds: filters.ownerIds,
				filterCertifications: filters.certifications,
				filterTagIds: filters.tagIds,
				skip: skip + offset,
				limit,
			});
			if (res.error) return { error: res.message ?? '加载术语失败' };

			// A newer search may have started while this request was in flight.
			// `useInfiniteList` already drops a late `items`/`total` response by
			// request id; the badge counts have no such guard of their own, so a
			// stale response merged in here would show counts for a search that
			// is no longer on screen.
			if (listingKeyRef.current === requestKey) {
				setBadgeCounts((held) => {
					const base = skip === 0 ? EMPTY_BADGE_COUNTS : held;
					return {
						columnAttributes: withCounts(
							base.columnAttributes,
							res.column_attribute_counts,
						),
						sqlAttributes: withCounts(base.sqlAttributes, res.sql_attribute_counts),
						related: withCounts(base.related, res.related_counts),
					};
				});
			}
			setHasLoadedTerms(true);
			return { items: res.terms ?? [], total: res.total ?? 0 };
		},
		[debouncedSearchQuery, filters, sortBy, sortDirection, pagedSize, viewMode, tablePage],
	);

	const {
		items: terms,
		setItems: setTerms,
		isLoading: loading,
		isLoadingMore: loadingMoreTerms,
		error,
		hasMore: hasMoreTerms,
		loadMore: loadMoreTerms,
		total: totalTerms,
		reload: reloadTerms,
	} = useInfiniteList(fetchTermsPage, {
		pageSize: viewMode === TermsViewMode.Table ? tablePageSize : DEFAULT_PAGE_SIZE,
		itemKey: (term) => term.id,
	});

	const { data: tagList = [] } = useQuery(tagQueries.vocabulary());

	// The choices come from the whole vocabularies, not the loaded terms, so
	// a choice never disappears from the menu because it has been applied.
	const filterOptions = useMemo<TermFilterOptions>(
		() => ({
			tags: tagList.map((tag) => ({ value: tag.id, label: tag.name })),
			owners: owners
				.map((owner) => ({ value: owner.id, label: owner.name, owner }))
				.sort((a, b) => a.label.localeCompare(b.label)),
			certifications: Object.values(CertificationStatus).map((status) => ({
				value: status,
				label: CERTIFICATION_LABEL[status],
				certification: status,
			})),
		}),
		[tagList, owners],
	);

	/**
	 * Applies a saved change to both copies of a term: the card in the list
	 * behind this page, and the detail copy the header falls back to when the
	 * term isn't on a page the list has loaded.
	 */
	const patchTerm = useCallback(
		(termId: string, patch: Partial<Term>) => {
			setTerms((prev) =>
				prev.map((term) => (term.id === termId ? { ...term, ...patch } : term)),
			);
			setFocusedTermDetail((prev) => (prev?.id === termId ? { ...prev, ...patch } : prev));
		},
		[setTerms],
	);

	const handleCardClick = useCallback(
		(term: Term) => {
			router.push(`/terms?focus=${encodeURIComponent(term.id)}`);
		},
		[router],
	);

	const handleSqlAttrCreated = useCallback((attribute: SqlAttribute) => {
		setSqlAttrs((prev) => [...prev, attribute]);
		// Re-fetch the term's single page so the new attribute shows up in the
		// "SQL Attributes" table without changing which term is focused.
		setSqlAttrsEpoch((prev) => prev + 1);
	}, []);

	const trimmedSqlAttrName = sqlAttrName.trim();
	const trimmedSqlAttrSql = sqlAttrSql.trim();
	const canCreateSqlAttr =
		trimmedSqlAttrName.length > 0 && trimmedSqlAttrSql.length > 0 && sqlAttrSqlValidated;

	const resetCreateSqlAttrForm = () => {
		setSqlAttrName('');
		setSqlAttrDescription('');
		setSqlAttrSql('');
		setSqlAttrValidating(false);
		setSqlAttrValidationMessage(null);
		setSqlAttrSqlValidated(false);
		setSqlAttrSubmitting(false);
		setSqlAttrSubmitError(null);
	};

	const handleCreateSqlAttrClose = () => {
		if (sqlAttrValidating || sqlAttrSubmitting) return;
		resetCreateSqlAttrForm();
		setCreateSqlAttrModalOpen(false);
	};

	const handleSqlAttrSqlChange = (value: string) => {
		setSqlAttrSql(value);
		setSqlAttrSqlValidated(false);
		setSqlAttrValidationMessage(null);
	};

	const handleValidateSqlAttrSql = async () => {
		if (trimmedSqlAttrSql.length === 0) return;
		setSqlAttrValidating(true);
		setSqlAttrValidationMessage(null);
		setSqlAttrSqlValidated(false);
		const res = await sqlAttributesApi.validate({
			expression: trimmedSqlAttrSql,
			term_id: focusId ?? undefined,
		});
		setSqlAttrValidating(false);
		if (res.error) {
			setSqlAttrValidationMessage(res.message ?? 'SQL 校验失败');
			return;
		}
		const isValid = res.data.valid === true;
		setSqlAttrSqlValidated(isValid);
		setSqlAttrValidationMessage(isValid ? 'SQL 有效。' : 'SQL 校验失败');
	};

	const handleCreateSqlAttr = async () => {
		if (!canCreateSqlAttr || focusId == null) return;
		setSqlAttrSubmitting(true);
		setSqlAttrSubmitError(null);
		const res = await sqlAttributesApi.create({
			name: trimmedSqlAttrName,
			description: sqlAttrDescription.trim(),
			expression: trimmedSqlAttrSql,
			term_id: focusId,
			source: 'manual',
		});
		setSqlAttrSubmitting(false);
		if (res.error) {
			setSqlAttrSubmitError(res.message ?? '创建 SQL 属性失败');
			return;
		}
		handleSqlAttrCreated(res.data);
		resetCreateSqlAttrForm();
		setCreateSqlAttrModalOpen(false);
	};

	const handleDeleteSqlAttrClose = () => {
		if (deletingSqlAttrBusy) return;
		setDeletingSqlAttr(null);
		setDeleteSqlAttrError(null);
	};

	const handleDeleteSqlAttrConfirm = async () => {
		if (deletingSqlAttr == null) return;
		setDeletingSqlAttrBusy(true);
		setDeleteSqlAttrError(null);
		const res = await sqlAttributesApi.delete(deletingSqlAttr.id);
		setDeletingSqlAttrBusy(false);
		if (res.error) {
			setDeleteSqlAttrError(res.message ?? '删除 SQL 属性失败');
			return;
		}
		setSqlAttrs((prev) => prev.filter((attr) => attr.id !== deletingSqlAttr.id));
		setSqlAttrsEpoch((prev) => prev + 1);
		setDeletingSqlAttr(null);
		if (focusId != null) {
			router.push(`/terms?focus=${encodeURIComponent(focusId)}`);
		}
	};

	const updateSqlAttr = async (payload: {
		id: string;
		name: string;
		description: string;
		expression: string;
		termId: string;
	}) => {
		const res = await sqlAttributesApi.update(payload.id, {
			name: payload.name,
			description: payload.description,
			expression: payload.expression,
			term_id: payload.termId,
			source: 'manual',
		});
		if (res.error) {
			return res;
		}
		setSqlAttrs((prev) => {
			const exists = prev.some((attr) => attr.id === res.data.id);
			if (!exists) return [...prev, res.data];
			return prev.map((attr) => (attr.id === res.data.id ? res.data : attr));
		});
		setSqlAttrsEpoch((prev) => prev + 1);
		return res;
	};

	const handleSqlAttrEditSave = async (payload: Record<string, ComposerEditValue>) => {
		if (focusedSqlAttr == null || focusId == null) {
			return { error: true, message: '未找到 SQL 属性' };
		}
		setSqlAttrEditError(null);
		const description =
			typeof payload.description === 'string'
				? payload.description
				: (focusedSqlAttr.description ?? '');
		const name = typeof payload.name === 'string' ? payload.name.trim() : focusedSqlAttr.name;
		if (!name) {
			return { error: true, message: 'SQL 属性名称不能为空' };
		}

		const patch: { name?: string; description?: string } = {};
		if (name !== focusedSqlAttr.name.trim()) {
			patch.name = name;
		}
		if (description !== (focusedSqlAttr.description ?? '')) {
			patch.description = description;
		}
		const nextTagIds = stagedTagIds(payload[TAGS_SECTION_ID]);
		if (Object.keys(patch).length === 0 && nextTagIds == null) {
			return { error: false };
		}

		if (Object.keys(patch).length > 0) {
			const res = await sqlAttributesApi.patch(focusedSqlAttr.id, patch);
			if (res.error) {
				return { error: true, message: res.message ?? '更新 SQL 属性失败' };
			}
			setSqlAttrs((prev) =>
				prev.map((attr) => (attr.id === focusedSqlAttr.id ? res.data : attr)),
			);
		}

		if (nextTagIds != null) {
			const { error: tagError, tags } = await syncTags({
				type: TagItemType.SqlAttribute,
				itemId: focusedSqlAttr.id,
				current: focusedSqlAttr.tags ?? [],
				nextIds: nextTagIds,
			});
			// What the attribute carries now, which is what the *next* save has
			// to diff against. Applied here rather than left to the refetch
			// below, which lands a round trip later: re-opening Edit before it
			// does would otherwise measure the change against the tags this
			// save already replaced. On a partial failure this is whatever
			// landed, so it holds either way.
			setSqlAttrs((prev) =>
				prev.map((attr) => (attr.id === focusedSqlAttr.id ? { ...attr, tags } : attr)),
			);
			if (tagError != null) {
				setSqlAttrsEpoch((prev) => prev + 1);
				return { error: true, message: tagError };
			}
		}

		setSqlAttrsEpoch((prev) => prev + 1);
		return { error: false };
	};

	const handleColumnAttrEditSave = async (payload: Record<string, ComposerEditValue>) => {
		if (focusedColAttr == null || focusId == null) {
			return { error: true, message: '未找到列属性' };
		}
		setColumnAttrEditError(null);
		const description =
			typeof payload.description === 'string'
				? payload.description
				: (focusedColAttr.description ?? '');
		const name =
			typeof payload.name === 'string' ? payload.name.trim() : focusedColAttr.name.trim();
		if (!name) {
			return { error: true, message: '列属性名称不能为空' };
		}
		const sampleValues = Array.isArray(payload.sample_values)
			? payload.sample_values.map((value) => String(value))
			: (focusedColAttr.sample_values ?? []);
		const previousSampleValues = focusedColAttr.sample_values ?? [];

		const patch: {
			name?: string;
			description?: string;
			sample_values?: string[];
		} = {};
		if (name !== focusedColAttr.name.trim()) {
			patch.name = name;
		}
		if (description !== (focusedColAttr.description ?? '')) {
			patch.description = description;
		}
		const sampleValuesChanged =
			sampleValues.length !== previousSampleValues.length ||
			sampleValues.some((value, index) => value !== previousSampleValues[index]);
		if (sampleValuesChanged) {
			patch.sample_values = sampleValues;
		}
		const nextTagIds = stagedTagIds(payload[TAGS_SECTION_ID]);
		if (Object.keys(patch).length === 0 && nextTagIds == null) {
			return { error: false };
		}

		if (Object.keys(patch).length > 0) {
			const res = await termsApi.updateColumnAttribute(focusId, focusedColAttr.id, patch);
			if (res.error) {
				return { error: true, message: res.message ?? '更新列属性失败' };
			}
			setColumnAttrs((prev) =>
				prev.map((attr) =>
					attr.id === focusedColAttr.id
						? {
								...attr,
								name: res.data.name,
								description: res.data.description,
								sample_values: res.data.sample_values ?? sampleValues,
							}
						: attr,
				),
			);
		}

		if (nextTagIds != null) {
			const { error: tagError, tags } = await syncTags({
				type: TagItemType.ColumnAttribute,
				itemId: focusedColAttr.id,
				current: focusedColAttr.tags ?? [],
				nextIds: nextTagIds,
			});
			// As on the SQL attribute above: the baseline the next save diffs
			// against cannot wait for the refetch.
			setColumnAttrs((prev) =>
				prev.map((attr) => (attr.id === focusedColAttr.id ? { ...attr, tags } : attr)),
			);
			if (tagError != null) {
				setColumnAttrsEpoch((prev) => prev + 1);
				return { error: true, message: tagError };
			}
		}

		setColumnAttrsEpoch((prev) => prev + 1);
		return { error: false };
	};

	const handleTermEditSave = async (payload: Record<string, ComposerEditValue>) => {
		if (focusedTerm == null || focusId == null) {
			return { error: true, message: '未找到术语' };
		}

		const name =
			typeof payload.name === 'string' ? payload.name.trim() : focusedTerm.name.trim();
		if (!name) {
			return { error: true, message: '术语名称不能为空' };
		}

		const description =
			typeof payload.description === 'string'
				? payload.description
				: (focusedTerm.description ?? '');

		const patch: { name?: string; description?: string; owner_id?: string | null } = {};
		if (name !== focusedTerm.name.trim()) {
			patch.name = name;
		}
		if (description !== (focusedTerm.description ?? '')) {
			patch.description = description;
		}
		const nextOwner = changedOwnerId(payload.owner_id, focusedTerm.owner_id);
		if (nextOwner !== undefined) patch.owner_id = nextOwner;
		const nextTagIds = stagedTagIds(payload[TAGS_SECTION_ID]);
		if (Object.keys(patch).length === 0 && nextTagIds == null) {
			return { error: false };
		}

		if (Object.keys(patch).length > 0) {
			const res = await termsApi.update(focusId, patch);
			if (res.error) {
				return { error: true, message: res.message ?? '更新术语失败' };
			}
			patchTerm(focusId, {
				name: res.data.name,
				description: res.data.description,
				owner_id: res.data.owner_id,
			});
		}

		if (nextTagIds != null) {
			const { error: tagError, tags } = await syncTags({
				type: TagItemType.Term,
				itemId: focusId,
				current: (focusedTermDetail?.id === focusId ? focusedTermDetail.tags : null) ?? [],
				nextIds: nextTagIds,
			});
			// The baseline the next save diffs against, and what the list card
			// draws. `patchTerm` writes both copies, so going back to the list
			// shows the chips this save just landed.
			patchTerm(focusId, { tags });
			if (tagError != null) {
				// Some of the writes may have landed, and the text edit — if
				// there was one — is already saved, so the refetch has to
				// happen even on this failure.
				setSqlAttrsEpoch((prev) => prev + 1);
				return { error: true, message: tagError };
			}
		}

		setSqlAttrsEpoch((prev) => prev + 1);
		return { error: false };
	};

	// Certifying saves immediately, but the confetti waits for Save. Moving to
	// another entity ends the edit session, so it drops any pending celebration.
	const celebrate = useCelebrateOnSave();
	const resetCelebration = celebrate.reset;
	useEffect(() => {
		resetCelebration();
	}, [focusId, sqlAttrId, colAttrId, resetCelebration]);

	const applyTermCertification = (termId: string, certification: CertificationStatus | null) => {
		if (certification == null) return;
		patchTerm(termId, { certification });
	};

	// Certification changes save immediately (independent of the text Save
	// toolbar). `id` is `'name'` or `'description'`; both map to the matching
	// `*_certified` flag on the backend PATCH endpoints.
	const handleTermCertificationChange = async (id: string, certified: boolean) => {
		if (focusId == null) return;
		const payload =
			id === 'name' ? { name_certified: certified } : { description_certified: certified };
		const record = celebrate.begin();
		const res = await termsApi.update(focusId, payload);
		if (res.error) {
			setWriteError(res.message ?? '更新认证状态失败');
			return;
		}
		setWriteError(null);
		record(
			`${focusId}:${id}`,
			certified,
			res.data.certification === CertificationStatus.Certified,
		);
		patchTerm(focusId, {
			name_certified: res.data.name_certified,
			description_certified: res.data.description_certified,
			certification: res.data.certification,
		});
		setSqlAttrsEpoch((prev) => prev + 1);
	};

	// Attributes carry a single top-level certification flag, so the `id`
	// argument (name/description) from the composer control is ignored.
	const handleColumnAttrCertificationChange = async (_id: string, certified: boolean) => {
		if (focusId == null || focusedColAttr == null) return;
		const record = celebrate.begin();
		const res = await termsApi.updateColumnAttribute(focusId, focusedColAttr.id, {
			certified,
		});
		if (res.error) {
			setWriteError(res.message ?? '更新认证状态失败');
			return;
		}
		setWriteError(null);
		record(`col:${focusedColAttr.id}`, certified);
		setColumnAttrs((prev) =>
			prev.map((attr) =>
				attr.id === focusedColAttr.id
					? {
							...attr,
							certified: res.data.certified,
							review_status: res.data.review_status,
						}
					: attr,
			),
		);
		applyTermCertification(focusId, res.term_certification);
		setColumnAttrsEpoch((prev) => prev + 1);
	};

	const handleSqlAttrCertificationChange = async (_id: string, certified: boolean) => {
		if (focusedSqlAttr == null) return;
		const record = celebrate.begin();
		const res = await sqlAttributesApi.patch(focusedSqlAttr.id, { certified });
		if (res.error) {
			setWriteError(res.message ?? '更新认证状态失败');
			return;
		}
		setWriteError(null);
		record(`sql:${focusedSqlAttr.id}`, certified);
		setSqlAttrs((prev) =>
			prev.map((attr) => (attr.id === focusedSqlAttr.id ? res.data : attr)),
		);
		applyTermCertification(res.data.term_id, res.term_certification);
		setSqlAttrsEpoch((prev) => prev + 1);
	};

	// Certification dropdowns in the attribute tables save immediately. Each
	// one is offered only when the caller may edit that attribute, and the
	// epoch bump refetches the term page (`treeDataEpoch={sqlAttrsEpoch}`).
	const handleTermTableCertificationChange = async (
		sectionId: string,
		rowId: string,
		certified: boolean,
	): Promise<boolean> => {
		if (sectionId === 'column_attributes') {
			if (focusId == null) return false;
			const record = celebrate.begin();
			const res = await termsApi.updateColumnAttribute(focusId, rowId, { certified });
			if (res.error) {
				setWriteError(res.message ?? '更新认证状态失败');
				return false;
			}
			setWriteError(null);
			record(
				`col:${rowId}`,
				certified,
				res.term_certification === CertificationStatus.Certified,
			);
			setColumnAttrs((prev) =>
				prev.map((attr) =>
					attr.id === rowId
						? {
								...attr,
								certified: res.data.certified,
								review_status: res.data.review_status,
							}
						: attr,
				),
			);
			applyTermCertification(focusId, res.term_certification);
			setSqlAttrsEpoch((prev) => prev + 1);
		} else if (sectionId === 'sql_attributes') {
			const record = celebrate.begin();
			const res = await sqlAttributesApi.patch(rowId, { certified });
			if (res.error) {
				setWriteError(res.message ?? '更新认证状态失败');
				return false;
			}
			setWriteError(null);
			record(
				`sql:${rowId}`,
				certified,
				res.term_certification === CertificationStatus.Certified,
			);
			setSqlAttrs((prev) => prev.map((attr) => (attr.id === rowId ? res.data : attr)));
			applyTermCertification(res.data.term_id, res.term_certification);
			setSqlAttrsEpoch((prev) => prev + 1);
		}
		return true;
	};

	const trimmedSqlEditValue = sqlEditValue.trim();
	const sqlEditUnchanged = trimmedSqlEditValue === sqlEditOriginalValue.trim();
	const canSaveSqlEdit =
		trimmedSqlEditValue.length > 0 &&
		!sqlEditUnchanged &&
		sqlEditValidated &&
		!sqlEditValidating &&
		!sqlEditSubmitting;

	const resetSqlEditModal = () => {
		setSqlEditValue('');
		setSqlEditOriginalValue('');
		setSqlEditValidating(false);
		setSqlEditValidationMessage(null);
		setSqlEditValidated(false);
		setSqlEditSubmitting(false);
		setSqlEditError(null);
	};

	const handleSqlEditClose = () => {
		if (sqlEditValidating || sqlEditSubmitting) return;
		resetSqlEditModal();
		setSqlEditModalOpen(false);
	};

	const handleSqlEditChange = (value: string) => {
		setSqlEditValue(value);
		setSqlEditValidated(false);
		setSqlEditValidationMessage(null);
	};

	const handleValidateSqlEdit = async () => {
		if (trimmedSqlEditValue.length === 0) return;
		setSqlEditValidating(true);
		setSqlEditValidationMessage(null);
		setSqlEditValidated(false);
		const res = await sqlAttributesApi.validate({
			expression: trimmedSqlEditValue,
			term_id: focusId ?? undefined,
			attribute_id: focusedSqlAttr?.id,
		});
		setSqlEditValidating(false);
		if (res.error) {
			setSqlEditValidationMessage(res.message ?? 'SQL 校验失败');
			return;
		}
		const isValid = res.data.valid === true;
		setSqlEditValidated(isValid);
		setSqlEditValidationMessage(isValid ? 'SQL 有效。' : 'SQL 校验失败');
	};

	const handleSaveSqlEdit = async () => {
		if (!canSaveSqlEdit || focusedSqlAttr == null || focusId == null) return;
		setSqlEditSubmitting(true);
		setSqlEditError(null);
		const res = await updateSqlAttr({
			id: focusedSqlAttr.id,
			name: focusedSqlAttr.name,
			description: focusedSqlAttr.description ?? '',
			expression: trimmedSqlEditValue,
			termId: focusedSqlAttr.term_id,
		});
		setSqlEditSubmitting(false);
		if (res.error) {
			setSqlEditError(res.message ?? '保存 SQL 失败');
			return;
		}
		resetSqlEditModal();
		setSqlEditModalOpen(false);
		setSqlAttrEditing(false);
	};

	const handleDataTableRowClick = useCallback(
		(sectionId: string, rowId: string) => {
			if (focusId == null) return;
			if (sectionId === 'sql_attributes') {
				router.push(
					`/terms?focus=${encodeURIComponent(focusId)}&sqlAttr=${encodeURIComponent(rowId)}`,
				);
			} else if (sectionId === 'column_attributes') {
				router.push(
					`/terms?focus=${encodeURIComponent(focusId)}&colAttr=${encodeURIComponent(rowId)}`,
				);
			}
		},
		[focusId, router],
	);

	const getColumnAttributeSinglePage = useCallback(
		async (attrId: string): Promise<SinglePageFormat> => {
			if (focusId == null) {
				return {
					sections: [],
					header: { header: { title: '未找到列属性' } },
				};
			}
			// TODO: viewer zone-scoping handled in a separate PR — for now the
			// client treats a viewer the same as an admin here (no zone fetch,
			// userZoneIds = null → all zones accessible).
			const [res, tagOptions, ownerDirectory, termRes] = await Promise.all([
				termsApi.getColumnAttributes(focusId),
				fetchTagOptions(queryClient),
				fetchOwnerDirectory(queryClient),
				termsApi.get(focusId),
			]);
			const attrs = res.error ? [] : (res.data ?? []);
			const attr = attrs.find((a) => a.id === attrId);
			if (attr == null) {
				return {
					sections: [],
					header: { header: { title: '未找到列属性' } },
				};
			}
			setColumnAttrs(attrs);

			const primaryColumn = attr.primary_column ?? null;
			const referencedColumns = attr.referenced_columns ?? [];
			// Sample values live on the owning Column, so its declared SQL type is
			// what decides whether they can be edited here.
			const samplesEditable = sampleValuesEditable(attr.datatype);

			return {
				header: {
					header: {
						title: attr.name,
						icon: IconName.Attributes,
						titleEditable: true,
						certification: { certified: attr.certified, showLabel: true },
						status: fieldStatus(attr.certified),
					},
				},
				sections: [
					{
						type: ComposerSectionKind.TEXT_CARD,
						id: 'description',
						title: '描述',
						body: attr.description ?? '',
						editable: true,
						certification: {
							certified: attr.certified,
							cells: [
								{
									id: 'name',
									label: '属性',
									icon: IconName.Attributes,
									status: fieldStatus(attr.certified),
								},
							],
						},
					},
					...(attr.review_status === 'incompatible'
						? [
								{
									type: ComposerSectionKind.TEXT_CARD as const,
									id: 'review-status',
									title: '源 Schema 已变更',
									body: primaryColumn
										? '该属性认证所依据的列已被重命名、更改类型、移动或重新关联，或其数据源已被重置。请对照当前 Schema 检查后重新认证。'
										: '该属性已不再关联到列：数据源删除或重命名了该列，或模型导入移除了关联。请通过重新摄取或编译数据源，或导入声明该列的模型来重新建立关联，然后重新认证。',
								},
							]
						: []),
					{
						type: ComposerSectionKind.TAG_LIST,
						id: 'sample_values',
						title: '示例值',
						values: Array.isArray(attr.sample_values) ? attr.sample_values : [],
						editable: samplesEditable,
						hint: samplesEditable ? undefined : sampleValuesReadOnlyHint(attr.datatype),
					},
					{
						type: ComposerSectionKind.ENTITY_CHIPS,
						id: 'primary_column',
						title: '主列',
						side: 'right',
						entities: primaryColumn
							? [
									{
										id: primaryColumn.id,
										name: `${primaryColumn.table_name}.${primaryColumn.column_name}`,
										focusId: [
											primaryColumn.db_id,
											primaryColumn.schema_id,
											primaryColumn.table_id,
											primaryColumn.id,
										].join('|'),
									},
								]
							: [],
					},
					{
						type: ComposerSectionKind.ENTITY_CHIPS,
						id: 'referenced_columns',
						title: '引用列',
						side: 'right',
						entities: referencedColumns.map((col) => ({
							id: col.id,
							name: `${col.table_name}.${col.column_name}`,
							focusId: [col.db_id, col.schema_id, col.table_id, col.id].join('|'),
						})),
					},
				],
				leftPanel: entitySidePanel({
					owner: entityOwnerSection(
						termRes.error ? null : termRes.data.owner_id,
						ownerDirectory,
						OwnerPermission.catalog,
						false,
						'术语负责人',
					),
					tags: entityTagsSection(attr.tags, tagOptions),
					activity: attr,
					showCreatedBy: true,
				}),
				// Primary and Referenced Columns are cards in this column on a catalog page.
				rightPanel: { bulks: [], width: SIDE_PANEL_WIDTH },
			};
		},
		[focusId, queryClient],
	);

	const getSqlAttributeSinglePage = useCallback(
		async (attrId: string): Promise<SinglePageFormat> => {
			const [res, tagOptions, ownerDirectory] = await Promise.all([
				sqlAttributesApi.get(attrId),
				fetchTagOptions(queryClient),
				fetchOwnerDirectory(queryClient),
			]);
			if (res.error || !res.data) {
				return {
					sections: [],
					header: { header: { title: '未找到 SQL 属性' } },
				};
			}
			const attr = res.data;

			// Upsert into the sqlAttrs cache so the breadcrumb title (derived
			// from that state) is correct even on a direct deep-link, when
			// this is the first sql-attribute fetch of the session (the Terms
			// list no longer preloads every SqlAttribute node).
			setSqlAttrs((prev) => {
				const exists = prev.some((a) => a.id === attr.id);
				if (!exists) return [...prev, attr];
				return prev.map((a) => (a.id === attr.id ? attr : a));
			});

			const termRes = await termsApi.get(attr.term_id);

			return {
				header: {
					header: {
						title: attr.name,
						icon: IconName.CodeBracket,
						titleEditable: true,
						certification: { certified: attr.certified, showLabel: true },
						status: fieldStatus(attr.certified),
					},
				},
				sections: [
					{
						type: ComposerSectionKind.TEXT_CARD,
						id: 'description',
						title: '描述',
						body: attr.description ?? '',
						editable: true,
						suggestable: true,
						certification: {
							certified: attr.certified,
							cells: [
								{
									id: 'name',
									label: 'SQL 属性',
									icon: IconName.CodeBracket,
									status: fieldStatus(attr.certified),
								},
							],
						},
					},
					...(attr.review_status === 'incompatible'
						? [
								{
									type: ComposerSectionKind.TEXT_CARD as const,
									id: 'review-status',
									title: '源 Schema 已变更',
									body: '该定义对查询代理不可用。请对照当前 Schema 检查 SQL，然后重新认证。',
								},
							]
						: []),
					{
						type: ComposerSectionKind.SQL_BLOCK,
						id: 'sql',
						title: 'SQL',
						sql: attr.expression ?? '',
						editable: true,
					},
				],
				leftPanel: entitySidePanel({
					owner: entityOwnerSection(
						termRes.error ? null : termRes.data.owner_id,
						ownerDirectory,
						OwnerPermission.catalog,
						false,
						'术语负责人',
					),
					tags: entityTagsSection(attr.tags, tagOptions),
					activity: attr,
					showCreatedBy: true,
				}),
			};
		},
		[queryClient],
	);

	const getSinglePage = useCallback(
		async (termId: string): Promise<SinglePageFormat> => {
			const [res, attrsRes, sqlAttrsRes, tagOptions, ownerDirectory] = await Promise.all([
				termsApi.get(termId),
				termsApi.getColumnAttributes(termId),
				termsApi.getSqlAttributes(termId),
				fetchTagOptions(queryClient),
				fetchOwnerDirectory(queryClient),
			]);
			if (res.error || !res.data) {
				return {
					sections: [],
					header: { header: { title: '未找到术语' } },
				};
			}
			const term = res.data;
			const termAttrs = attrsRes?.data ?? [];
			const termSqlAttrs = sqlAttrsRes?.data ?? [];
			// The header reads this when the term isn't on a page the list loaded,
			// which is the normal case for a link straight into a term.
			setFocusedTermDetail(term);
			const relatedTerms = term.related_terms ?? [];
			// Populate the sqlAttrs/columnAttrs caches from this term's own
			// attributes (fetched per-term above) rather than a global list —
			// the Terms list endpoint only returns counts, not the attribute
			// nodes themselves, to avoid pulling every attribute in the graph
			// on every page load. This keeps breadcrumb titles working once
			// the user has opened this term's detail page.
			setSqlAttrs(termSqlAttrs);
			setColumnAttrs(termAttrs);

			return {
				header: {
					header: {
						title: term.name,
						icon: IconName.Terms,
						titleEditable: true,
						certification: { certified: term.name_certified },
						// Same server-rolled-up value the list card shows, so the two
						// can't disagree.
						status: term.certification,
					},
				},
				sections: [
					{
						type: ComposerSectionKind.TEXT_CARD,
						id: 'description',
						title: '描述',
						body: term.description ?? '',
						editable: true,
						certification: {
							certified: term.description_certified,
							cells: [
								{
									id: 'name',
									label: '术语名称',
									icon: IconName.Terms,
									status: fieldStatus(term.name_certified),
								},
								{
									id: 'description',
									label: '描述',
									icon: IconName.Description,
									status: fieldStatus(term.description_certified),
								},
								{
									label: '属性',
									icon: IconName.Attributes,
									status: attributesRollup([...termAttrs, ...termSqlAttrs]),
								},
							],
						},
					},
					{
						type: ComposerSectionKind.TAG_LIST,
						id: 'synonyms',
						title: '同义词',
						values: term.synonyms ?? [],
					},
					{
						type: ComposerSectionKind.ENTITY_CHIPS,
						id: 'entities',
						title: '实体',
						side: 'right',
						entities: (term.tables ?? []).map((table) => ({
							id: table.id,
							name: table.name,
							focusId: [table.db_id, table.schema_id, table.id].join('|'),
						})),
					},
					{
						type: ComposerSectionKind.RELATED_TERMS_CHIPS,
						id: 'related_terms',
						title: '相关术语',
						side: 'right',
						terms: relatedTerms.map((t) => ({
							id: t.id,
							name: t.name,
						})),
					},
					{
						type: ComposerSectionKind.DATA_TABLE,
						id: 'column_attributes',
						title: `列属性（${termAttrs.length}）`,
						icon: IconName.Attributes,
						rowIdKey: 'id',
						layout: 'auto',
						// Attributes are ordered by name or certification only.
						sortKeys: ['name', 'certification'],
						columns: [
							{ key: 'name', label: '名称', width: 'w-1/4' },
							{ key: 'description', label: '描述', truncate: true },
							{
								key: 'certification',
								label: '认证',
								type: ComposerColumnType.CERTIFICATION,
								align: 'center',
								width: 'w-44',
							},
						],
						rows: termAttrs.map((attr) => ({
							id: attr.id,
							name: attr.name,
							description: attr.description ?? '',
							certification: attributeStatus(attr),
						})),
					},
					// A term with no SQL attributes has nothing to show, so the card is left out.
					...(termSqlAttrs.length > 0
						? [
								{
									type: ComposerSectionKind.DATA_TABLE,
									id: 'sql_attributes',
									title: `SQL 属性（${termSqlAttrs.length}）`,
									icon: IconName.CodeBracket,
									rowIdKey: 'id',
									layout: 'auto',
									// Attributes are ordered by name or certification only.
									sortKeys: ['name', 'certification'],
									columns: [
										{ key: 'name', label: '名称', width: 'w-1/4' },
										{
											key: 'description',
											label: '描述',
											truncate: true,
										},
										{
											key: 'certification',
											label: '认证',
											type: ComposerColumnType.CERTIFICATION,
											align: 'center',
											width: 'w-44',
										},
									],
									rows: termSqlAttrs.map((attr) => ({
										id: attr.id,
										name: attr.name,
										description: attr.description ?? '',
										certification: attributeStatus(attr),
									})),
								},
							]
						: []),
				],
				leftPanel: entitySidePanel({
					owner: entityOwnerSection(
						term.owner_id,
						ownerDirectory,
						OwnerPermission.catalog,
						true,
						'术语负责人',
					),
					tags: entityTagsSection(term.tags, tagOptions),
					activity: term,
					showCreatedBy: true,
					exploration: {
						termId: term.id,
						termName: term.name,
						related: relatedTerms,
					},
				}),
				// Entities and Related Terms are cards in this column on a catalog page.
				rightPanel: { bulks: [], width: SIDE_PANEL_WIDTH },
			};
		},
		[queryClient],
	);

	const listedTerm = focusId != null ? (terms.find((t) => t.id === focusId) ?? null) : null;
	const focusedTerm =
		(focusId != null && focusedTermDetail?.id === focusId ? focusedTermDetail : null) ??
		listedTerm;
	const focusedSqlAttr =
		sqlAttrId != null ? (sqlAttrs.find((attr) => attr.id === sqlAttrId) ?? null) : null;
	const focusedColAttr =
		colAttrId != null ? (columnAttrs.find((attr) => attr.id === colAttrId) ?? null) : null;

	// An attribute page goes back up to its term; a term page goes back to the list.
	const attrBack = {
		href: focusId != null ? `/terms?focus=${encodeURIComponent(focusId)}` : '/terms',
		label:
			focusId != null
				? (focusedTerm?.name ??
					focusedSqlAttr?.term_name ??
					focusedColAttr?.term_name ??
					'术语')
				: '术语表',
	};

	useBreadcrumbTrail(
		termFocusTrail({
			focusId,
			sqlAttrId,
			colAttrId,
			termName: focusedTerm?.name ?? focusedSqlAttr?.term_name ?? focusedColAttr?.term_name,
			sqlAttrName: focusedSqlAttr?.name,
			colAttrName: focusedColAttr?.name,
		}),
	);

	const actor = session?.user ? { id: session.user.id, role: session.user.role ?? null } : null;
	const canEditCatalog = canEditEntity({
		user: actor,
		permission: { catalog: ['edit'] },
	});
	const canEditTerm = (term: Term): boolean =>
		canEditEntity({
			user: actor,
			permission: { catalog: ['edit'] },
			ownerId: term.owner_id,
			owners,
		});
	const changeDraft = (term: Term, patch: TermDraft) => {
		setDrafts((prev) => ({ ...prev, [term.id]: { ...prev[term.id], ...patch } }));
	};
	const stopListEditing = () => {
		setListEditing(false);
		setDrafts({});
		setSaveError(null);
	};
	/** Saves every edited term; a term that fails keeps its draft so nothing typed is lost. */
	const saveDrafts = async () => {
		setSavingDrafts(true);
		setSaveError(null);
		const failed: Record<string, TermDraft> = {};
		const messages: string[] = [];
		for (const [termId, draft] of Object.entries(drafts)) {
			const term = terms.find((item) => item.id === termId);
			if (term == null) {
				// Hidden by a changed search or filter: keep the draft, never count it as saved.
				failed[termId] = draft;
				messages.push(
					'部分已编辑的术语被当前搜索或筛选条件隐藏，未能保存。请清除搜索或筛选条件后再保存这些术语。',
				);
				continue;
			}
			// A blank name is rejected locally, so check it before any write: otherwise
			// the tags would already be saved when Save reports the failure.
			if (draft.name !== undefined && draft.name.trim() === '') {
				failed[termId] = draft;
				messages.push(`${term.name}：术语名称不能为空`);
				continue;
			}
			// Tags go first: attaching or detaching one is authorised by the term's current
			// owner, so writing the owner change first could lock the editor out of the
			// tag change it started with.
			let tagsFailed = false;
			if (draft.tags !== undefined) {
				const { error: tagError, tags } = await syncTags({
					type: TagItemType.Term,
					itemId: termId,
					current: term.tags ?? [],
					nextIds: draft.tags.map((tag) => tag.id),
				});
				patchTerm(termId, { tags });
				if (tagError != null) {
					tagsFailed = true;
					failed[termId] = { tags: draft.tags };
					messages.push(`${term.name}: ${tagError}`);
				}
			}
			const patch: { name?: string; description?: string; owner_id?: string | null } = {};
			if (draft.name !== undefined && draft.name.trim() !== term.name.trim()) {
				patch.name = draft.name.trim();
			}
			if (draft.description !== undefined && draft.description !== (term.description ?? '')) {
				patch.description = draft.description;
			}
			const nextOwner =
				draft.owner_id === undefined
					? undefined
					: changedOwnerId(draft.owner_id ?? '', term.owner_id);
			if (nextOwner !== undefined) patch.owner_id = nextOwner;
			if (Object.keys(patch).length > 0) {
				const res = await termsApi.update(termId, patch);
				if (res.error) {
					// Keep what did not save; tags that did save are no longer a draft.
					failed[termId] = tagsFailed ? draft : { ...draft, tags: undefined };
					messages.push(`${term.name}: ${res.message ?? '更新术语失败'}`);
					continue;
				}
				patchTerm(termId, {
					name: res.data.name,
					description: res.data.description,
					owner_id: res.data.owner_id,
				});
			}
		}
		setSavingDrafts(false);
		if (messages.length === 0) {
			stopListEditing();
			// A saved tag or owner may no longer match the filters that are applied.
			reloadTerms();
			return;
		}
		setDrafts(failed);
		setSaveError(messages.join(' '));
	};
	const listEdit: TermsEditing = {
		drafts,
		canEdit: canEditTerm,
		onChange: changeDraft,
		disabled: savingDrafts,
	};
	const canEditFocusedTerm = canEditEntity({
		user: actor,
		permission: { catalog: ['edit'] },
		ownerId: focusedTerm?.owner_id,
		owners,
	});
	// A SQL attribute shows the term's owner and does not grant edit through an
	// owner of its own. The button and the certification dropdown follow the
	// account role, the same way a column attribute does.
	const canEditFocusedSqlAttr = canEditCatalog;
	const canEditFocusedColAttr = canEditCatalog;
	const canCertifyAttributeRow = (): boolean => canEditCatalog;

	if (focusId != null && sqlAttrId != null) {
		const sqlAttrTitle = focusedSqlAttr?.name ?? sqlAttrId;
		return (
			<div className="flex h-full w-full flex-col bg-surface-system">
				<main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
					<SinglePageView
						catalogStyle
						back={attrBack}
						key={sqlAttrId}
						dataId={sqlAttrId}
						getSinglePage={getSqlAttributeSinglePage}
						treeDataEpoch={sqlAttrsEpoch}
						headerActions={
							<>
								{!canEditFocusedSqlAttr ? null : sqlAttrEditing ? (
									<>
										<Button
											theme={ButtonTheme.DangerSubtle}
											size={Size.REGULAR}
											type="button"
											onClick={() => {
												setDeletingSqlAttr({
													id: sqlAttrId,
													name: sqlAttrTitle,
												});
												setDeleteSqlAttrError(null);
											}}
											aria-label={`删除 ${sqlAttrTitle}`}
											title="删除"
											iconPosition="left"
										>
											<Icon name={IconName.Trash} className="h-6 w-6" />
											删除
										</Button>
									</>
								) : (
									<>
										<Button
											theme={ButtonTheme.Outline}
											size={Size.REGULAR}
											type="button"
											onClick={() => {
												setSqlAttrEditError(null);
												setSqlAttrEditing(true);
											}}
											aria-label={`编辑 ${sqlAttrTitle}`}
											title="编辑"
											iconPosition="left"
										>
											<Icon name={IconName.Pencil} className="h-6 w-6" />
											编辑
										</Button>
									</>
								)}
							</>
						}
						isEditing={sqlAttrEditing}
						onPatchEdits={handleSqlAttrEditSave}
						onSave={() => {
							setSqlAttrEditing(false);
							setSqlAttrEditError(null);
							celebrate.celebrate();
						}}
						onCancel={() => {
							setSqlAttrEditing(false);
							setSqlAttrEditError(null);
							celebrate.reset();
						}}
						onEditSql={(_sectionId, sql) => {
							resetSqlEditModal();
							setSqlEditValue(sql);
							setSqlEditOriginalValue(sql);
							setSqlEditModalOpen(true);
						}}
						onSuggestDescription={async (sectionId) => {
							if (sectionId !== 'description') return null;
							const res = await sqlAttributesApi.suggestDescription(sqlAttrId);
							if (res.error) return null;
							return res.data;
						}}
						onCertificationChange={handleSqlAttrCertificationChange}
					/>
				</main>
				<Toast
					open={sqlAttrEditError != null || writeError != null}
					message={sqlAttrEditError ?? writeError ?? ''}
					variant={ToastVariant.Error}
					onClose={() => {
						setSqlAttrEditError(null);
						setWriteError(null);
					}}
				/>
				<ConfirmModal
					open={deletingSqlAttr !== null}
					onCancel={handleDeleteSqlAttrClose}
					onConfirm={handleDeleteSqlAttrConfirm}
					title="删除 SQL 属性"
					message={[
						'确定要删除 ',
						<strong key="name">{deletingSqlAttr?.name}</strong>,
						' 吗？此操作无法撤销。',
					]}
					confirming={deletingSqlAttrBusy}
					error={deleteSqlAttrError}
				/>
				<ModalCreateNewItem
					open={sqlEditModalOpen}
					onClose={handleSqlEditClose}
					error={sqlEditError}
					title="SQL 代码"
					submitLabel={sqlEditSubmitting ? '保存中…' : '保存'}
					onSubmit={handleSaveSqlEdit}
					canSubmit={canSaveSqlEdit}
					secondaryAction={{
						label: sqlEditValidating ? '校验中…' : '校验 SQL',
						onClick: handleValidateSqlEdit,
						disabled:
							trimmedSqlEditValue.length === 0 ||
							sqlEditValidating ||
							sqlEditUnchanged,
					}}
				>
					<SqlEditor
						value={sqlEditValue}
						onChange={handleSqlEditChange}
						label="SQL 代码"
						rows={10}
					/>

					{sqlEditValidationMessage != null && (
						<p className="rounded-lg border border-divider bg-surface-header px-3 py-2 text-sm text-body">
							{sqlEditValidationMessage}
						</p>
					)}
				</ModalCreateNewItem>
			</div>
		);
	}

	if (focusId != null && colAttrId != null) {
		const colAttrTitle = focusedColAttr?.name ?? colAttrId;
		return (
			<div className="flex h-full w-full flex-col bg-surface-system">
				<main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
					<SinglePageView
						catalogStyle
						back={attrBack}
						key={colAttrId}
						dataId={colAttrId}
						getSinglePage={getColumnAttributeSinglePage}
						treeDataEpoch={columnAttrsEpoch}
						headerActions={
							<>
								{columnAttrEditing || !canEditFocusedColAttr ? null : (
									<Button
										theme={ButtonTheme.Outline}
										size={Size.REGULAR}
										type="button"
										onClick={() => {
											setColumnAttrEditError(null);
											setColumnAttrEditing(true);
										}}
										aria-label={`编辑 ${colAttrTitle}`}
										title="编辑"
										iconPosition="left"
									>
										<Icon name={IconName.Pencil} className="h-6 w-6" />
										编辑
									</Button>
								)}
							</>
						}
						isEditing={columnAttrEditing}
						onPatchEdits={handleColumnAttrEditSave}
						onSave={() => {
							setColumnAttrEditing(false);
							setColumnAttrEditError(null);
							celebrate.celebrate();
						}}
						onCancel={() => {
							setColumnAttrEditing(false);
							setColumnAttrEditError(null);
							celebrate.reset();
						}}
						onCertificationChange={handleColumnAttrCertificationChange}
					/>
				</main>
				<Toast
					open={columnAttrEditError != null || writeError != null}
					message={columnAttrEditError ?? writeError ?? ''}
					variant={ToastVariant.Error}
					onClose={() => {
						setColumnAttrEditError(null);
						setWriteError(null);
					}}
				/>
			</div>
		);
	}

	if (focusId != null) {
		return (
			<div className="flex h-full w-full flex-col bg-surface-system">
				<main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
					<SinglePageView
						catalogStyle
						back={{ href: '/terms', label: '术语表' }}
						key={focusId}
						dataId={focusId}
						getSinglePage={getSinglePage}
						treeDataEpoch={sqlAttrsEpoch}
						headerActions={
							<>
								{canEditCatalog ? (
									<Button
										theme={ButtonTheme.Outline}
										size={Size.REGULAR}
										type="button"
										onClick={() => setCreateSqlAttrModalOpen(true)}
										iconPosition="left"
									>
										<Icon name={IconName.CodeBracket} className="h-6 w-6" />
										新建 SQL 属性
									</Button>
								) : null}
								{termEditing || !canEditFocusedTerm ? null : (
									<Button
										theme={ButtonTheme.Outline}
										size={Size.REGULAR}
										type="button"
										onClick={() => {
											setTermEditing(true);
										}}
										iconPosition="left"
									>
										<Icon name={IconName.Pencil} className="h-6 w-6" />
										编辑
									</Button>
								)}
							</>
						}
						isEditing={termEditing}
						onPatchEdits={handleTermEditSave}
						onSave={() => {
							setTermEditing(false);
							celebrate.celebrate();
						}}
						onCancel={() => {
							setTermEditing(false);
							celebrate.reset();
						}}
						onDataTableRowClick={handleDataTableRowClick}
						onCertificationChange={handleTermCertificationChange}
						onDataTableCertificationChange={handleTermTableCertificationChange}
						canCertifyDataTableRow={canCertifyAttributeRow}
					/>
				</main>
				<Toast
					open={writeError != null}
					message={writeError ?? ''}
					variant={ToastVariant.Error}
					onClose={() => setWriteError(null)}
				/>
				<ModalCreateNewItem
					open={createSqlAttrModalOpen}
					onClose={handleCreateSqlAttrClose}
					error={sqlAttrSubmitError}
					icon={IconName.CodeBracket}
					title="新建 SQL 属性"
					submitLabel={sqlAttrSubmitting ? '新建中…' : '新建'}
					onSubmit={handleCreateSqlAttr}
					canSubmit={canCreateSqlAttr}
					secondaryAction={{
						label: sqlAttrValidating ? '校验中…' : '校验 SQL',
						onClick: handleValidateSqlAttrSql,
						disabled: trimmedSqlAttrSql.length === 0 || sqlAttrValidating,
					}}
				>
					<div>
						<label className={FIELD_LABEL_CLASSNAME}>属性名称</label>
						<TextInput
							type="text"
							value={sqlAttrName}
							onChange={(e) => setSqlAttrName(e.target.value)}
							placeholder="属性名称"
						/>
					</div>

					<div>
						<label className={FIELD_LABEL_CLASSNAME}>描述（选填）</label>
						<Textarea
							value={sqlAttrDescription}
							onChange={(e) => setSqlAttrDescription(e.target.value)}
							placeholder="添加描述"
							rows={3}
						/>
					</div>

					<div>
						<SqlEditor value={sqlAttrSql} onChange={handleSqlAttrSqlChange} rows={10} />
					</div>

					{sqlAttrValidationMessage != null && (
						<p className="rounded-lg border border-divider bg-surface-header px-3 py-2 text-sm text-body">
							{sqlAttrValidationMessage}
						</p>
					)}
				</ModalCreateNewItem>
			</div>
		);
	}

	const filtering = hasActiveFilters(filters);
	const showNoResults =
		!loading &&
		error == null &&
		terms.length === 0 &&
		(Boolean(debouncedSearchQuery) || filtering);

	return (
		<div className="flex h-full w-full flex-col bg-surface-default dark:bg-surface-system">
			{/* The toolbar stays put while the list scrolls beneath it. */}
			{hasLoadedTerms && (
				<div
					className={`sticky top-0 z-10 shrink-0 border-b bg-surface-system px-10 pt-10 ${bodyScrolled ? 'border-divider' : 'border-transparent'}`}
				>
					<PageTitle icon={IconName.Terms} className="mb-5">
						术语表
					</PageTitle>
					<TermsToolbar
						searchQuery={searchQuery}
						onSearchChange={setSearchQuery}
						filters={filters}
						onFiltersChange={setFilters}
						filterOptions={filterOptions}
						sortBy={sortBy}
						direction={sortDirection}
						onSortChange={(nextSortBy, nextDirection) => {
							setSortBy(nextSortBy);
							setSortDirection(nextDirection);
						}}
						viewMode={viewMode}
						onViewModeChange={setViewMode}
						onEdit={
							canEditCatalog || terms.some(canEditTerm)
								? () => setListEditing(true)
								: undefined
						}
						editing={
							listEditing
								? {
										onDiscard: stopListEditing,
										onSave: () => void saveDrafts(),
										saving: savingDrafts,
										canSave: Object.keys(drafts).length > 0,
									}
								: undefined
						}
					/>
					{saveError != null && (
						<p role="alert" className="mb-3 text-sm text-error-text">
							{saveError}
						</p>
					)}
				</div>
			)}

			<div ref={setBodyEl} className="flex min-h-0 flex-1 flex-col">
				<InfiniteScroll
					className={`min-h-0 flex-1 bg-surface-system ${
						// The table view has the Settings pages' 40px all round.
						viewMode === TermsViewMode.Table ? 'px-10 pt-0 pb-10' : 'px-10 pt-0 pb-6'
					} ${showNoResults ? 'flex flex-col' : ''}`}
					onLoadMore={loadMoreTerms}
					onScroll={(event) => setBodyScrolled(event.currentTarget.scrollTop > 0)}
					isLoading={loadingMoreTerms}
					hasMore={hasMoreTerms && viewMode !== TermsViewMode.Table}
					// Only a failed *first* page is shown below — a failed later page
					// keeps the cards already loaded and gets its own retry control
					// instead (see `error` on `InfiniteScroll`).
					error={terms.length > 0 ? error : null}
				>
					{loading && <TermsLoadingSkeleton />}

					{!loading && error != null && terms.length === 0 && (
						<div className="mx-auto max-w-lg rounded-2xl border border-error-bg bg-surface-default/90 px-8 py-10 text-center shadow-xl shadow-error-bg dark:border-error-bg dark:shadow-none">
							<h2 className="text-xl font-semibold text-error-text">
								无法加载术语
							</h2>
							<pre className="mt-4 max-w-full overflow-x-auto rounded-lg border border-error-bg bg-error-bg p-3 text-left text-xs text-error-text dark:border-error-bg dark:bg-error-bg">
								{error}
							</pre>
							{/* `reload`, not `loadMore`: a failed first page leaves
						    nothing fetched, so `loadMore` sees the list as ended
						    and returns without asking for anything. */}
							<div className="mt-4 flex justify-center">
								<Button
									theme={ButtonTheme.Secondary}
									size={Size.SMALL}
									type="button"
									onClick={reloadTerms}
								>
									重试
								</Button>
							</div>
						</div>
					)}

					{showNoResults && (
						<NoResults
							className="flex-1"
							message={
								debouncedSearchQuery
									? `未找到与“${debouncedSearchQuery}”相关的术语`
									: '没有符合筛选条件的术语'
							}
						/>
					)}

					{!loading &&
						error == null &&
						terms.length === 0 &&
						!debouncedSearchQuery &&
						!filtering && (
							<EmptyState
								illustration={<Placeholders.NoTerms />}
								title="尚未创建任何术语"
							/>
						)}

					{!loading && terms.length > 0 && viewMode === TermsViewMode.Card && (
						<ul className="flex flex-col gap-4">
							{terms.map((term) => {
								const stats = {
									columnAttributes:
										badgeCounts.columnAttributes.get(term.id) ?? 0,
									sqlAttributes: badgeCounts.sqlAttributes.get(term.id) ?? 0,
									relatedTerms: badgeCounts.related.get(term.id) ?? 0,
								};
								return listEditing && canEditTerm(term) ? (
									<TermEditCard
										key={term.id}
										term={term}
										owners={owners}
										stats={stats}
										draft={drafts[term.id] ?? {}}
										onChange={(patch) => changeDraft(term, patch)}
										disabled={savingDrafts}
									/>
								) : (
									<TermCard
										key={term.id}
										term={term}
										owners={owners}
										stats={stats}
										onClick={handleCardClick}
									/>
								);
							})}
						</ul>
					)}

					{!loading && terms.length > 0 && viewMode === TermsViewMode.Table && (
						<TermsTable
							terms={terms}
							owners={owners}
							counts={badgeCounts}
							edit={listEditing ? listEdit : undefined}
						/>
					)}

					{!loading && terms.length > 0 && viewMode === TermsViewMode.Table && (
						<PaginationRoot
							totalItems={totalTerms}
							pageSize={tablePageSize}
							page={tablePage}
							// A page change would drop the unsaved edits of the page being left.
							onPageChange={(page) => {
								if (!listEditing) setTablePageState({ key: listingKey, page });
							}}
							className={`mt-4 ${listEditing ? 'pointer-events-none opacity-50' : ''}`}
						>
							<PaginationNavigationGroup withTabs>
								<PaginationArrowButton direction="previous" />
								<PaginationPageList />
								<PaginationArrowButton direction="next" />
							</PaginationNavigationGroup>
							<PaginationItemRangeText
								rangeTextFormatFn={({
									firstItemIndex,
									lastItemIndex,
									totalItems,
								}) => `第 ${firstItemIndex}-${lastItemIndex} 条，共 ${totalItems} 条`}
							/>
						</PaginationRoot>
					)}
				</InfiniteScroll>
			</div>
		</div>
	);
};
