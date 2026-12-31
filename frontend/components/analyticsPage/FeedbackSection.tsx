// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { useEffect, useState } from 'react';

import { Button } from '@/common/Button';
import { ButtonTheme, Size } from '@/enums/button';
import { EmptyState } from '@/common/EmptyState';
import { Icon, IconName } from '@/common/icons';
import { SkeletonBlock } from '@/common/Skeleton';
import { SkeletonVariant } from '@/enums/skeleton';
import { useSession } from '@/auth/auth-client';
import { userCan } from '@/auth/permissions';
import { formatDate } from '@/common/date';
import { analyses } from '@/api/analyses';
import { feedbackApi } from '@/api/feedback';
import {
	buildSaveVerifiedQueryPayload,
	isSavableSql,
} from '@/lib/verifiedQuery';
import type { FeedbackEntry } from '@/types/analytics';

type RatingFilter = 'down' | 'up' | 'all';

const FILTERS: { value: RatingFilter; label: string }[] = [
	// 点踩 first: the downvoted rows are the ones worth correcting.
	{ value: 'down', label: '点踩' },
	{ value: 'up', label: '点赞' },
	{ value: 'all', label: '全部' },
];

const PAGE_SIZE = 100;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const RatingBadge = ({ rating }: { rating: FeedbackEntry['rating'] }) => (
	<span
		className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${
			rating === 'down'
				? 'bg-error-light text-error-text'
				: 'bg-action-light text-action-text'
		}`}
	>
		<Icon name={rating === 'down' ? IconName.Close : IconName.Check} className="h-3.5 w-3.5" />
		{rating === 'down' ? '点踩' : '点赞'}
	</span>
);

/** One feedback row: the user's 👍/👎, what they were shown, and — for a
 * downvote with SQL — the correction path into retrieval: the admin fixes the
 * SQL in place and saves it as a verified query (a CustomAnalysis). */
const FeedbackCard = ({ entry }: { entry: FeedbackEntry }) => {
	const { data: session } = useSession();
	const canSave = Boolean(
		session?.user &&
			userCan(
				{ id: session.user.id, role: session.user.role ?? null },
				{ analysis: ['manage'] },
			),
	);
	const [sqlDraft, setSqlDraft] = useState(entry.sql ?? '');
	const [saveState, setSaveState] = useState<SaveState>('idle');
	const [saveError, setSaveError] = useState<string | null>(null);

	const savable = isSavableSql(entry.sql);

	const saveVerifiedQuery = async () => {
		const sql = sqlDraft.trim();
		if (!sql || !savable || saveState === 'saving' || saveState === 'saved') return;
		setSaveState('saving');
		setSaveError(null);
		// Same retry contract as the answer bubble: attempt 0 uses the question
		// as the name; a 409 retries once with a numeric suffix; a second 409
		// is a SQL conflict (already saved) and surfaces the server message.
		for (const attempt of [0, 1]) {
			const res = await analyses.create(
				buildSaveVerifiedQueryPayload(entry.question ?? '', sql, attempt),
			);
			if (!res.error) {
				setSaveState('saved');
				return;
			}
			if (res.status === 409 && attempt === 0) continue;
			setSaveState('error');
			setSaveError(res.message || '保存失败');
			return;
		}
	};

	return (
		<li className="flex flex-col gap-2 rounded-xl border border-divider bg-surface-default p-4">
			<div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
				<RatingBadge rating={entry.rating} />
				<span className="text-body">{entry.user.name || entry.user.email}</span>
				<span>{formatDate(entry.created_at)}</span>
				{entry.target_db && (
					<span className="rounded-md bg-surface-header px-1.5 py-0.5">
						{entry.target_db}
					</span>
				)}
			</div>

			<p className="text-sm font-medium text-heading wrap-anywhere">
				{entry.question ?? '（未记录问题）'}
			</p>

			{entry.comment && (
				<p className="text-xs text-secondary wrap-anywhere">反馈说明：{entry.comment}</p>
			)}

			{entry.answer && (
				<details>
					<summary className="cursor-pointer text-xs text-link">查看当时的回答</summary>
					<p className="mt-1 whitespace-pre-wrap text-xs text-secondary wrap-anywhere">
						{entry.answer}
					</p>
				</details>
			)}

			{entry.sql && (
				<div className="flex flex-col gap-1.5">
					{canSave ? (
						<>
							<textarea
								value={sqlDraft}
								onChange={(e) => setSqlDraft(e.target.value)}
								rows={4}
								aria-label="可修正的 SQL"
								className="w-full resize-y rounded-lg border border-divider bg-surface-default px-2 py-1 font-mono text-xs text-body focus:border-action focus:outline-none"
							/>
							<div className="flex items-center gap-2">
								<Button
									theme={ButtonTheme.Outline}
									size={Size.SMALL}
									iconPosition="left"
									disabled={
										!savable || saveState === 'saving' || saveState === 'saved' || !sqlDraft.trim()
									}
									onClick={() => void saveVerifiedQuery()}
								>
									<Icon
										name={saveState === 'saved' ? IconName.Checked : IconName.Save}
										className="h-4 w-4"
									/>
									{saveState === 'saving'
										? '保存中…'
										: saveState === 'saved'
											? '已存为已验证查询'
											: '修正后存为已验证查询'}
								</Button>
								{saveError && <span className="text-xs text-error-text">{saveError}</span>}
							</div>
						</>
					) : (
						<details>
							<summary className="cursor-pointer text-xs text-link">查看 SQL</summary>
							<pre className="mt-1 overflow-x-auto font-mono text-xs text-body wrap-anywhere">
								{entry.sql}
							</pre>
						</details>
					)}
				</div>
			)}
		</li>
	);
};

/** The collected 👍/👎, at the foot of the analytics report. The loop this
 * closes: a user downvotes a wrong answer → the admin sees it here with the
 * SQL → fixes the SQL → saves it as a verified query → retrieval reuses it
 * on similar questions. */
export const FeedbackSection = () => {
	const [filter, setFilter] = useState<RatingFilter>('down');
	const [entries, setEntries] = useState<FeedbackEntry[] | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			setEntries(null);
			setError(null);
			const res = await feedbackApi.list({
				rating: filter === 'all' ? undefined : filter,
				limit: PAGE_SIZE,
			});
			if (cancelled) return;
			if (res.error) setError(res.message || '加载反馈失败');
			else setEntries(res.data);
		})();
		return () => {
			cancelled = true;
		};
	}, [filter]);

	return (
		<section aria-label="用户反馈" className="flex flex-col gap-3 border-t border-divider pt-6">
			<div className="flex items-center gap-3">
				<h2 className="text-sm font-semibold text-heading">用户反馈</h2>
				<div className="flex items-center gap-1">
					{FILTERS.map(({ value, label }) => (
						<Button
							key={value}
							theme={filter === value ? ButtonTheme.Secondary : ButtonTheme.Minimal}
							size={Size.SMALL}
							onClick={() => setFilter(value)}
						>
							{label}
						</Button>
					))}
				</div>
			</div>

			{entries === null && error == null && (
				<div role="status" aria-label="正在加载反馈" className="flex flex-col gap-2">
					<SkeletonBlock onPage variant={SkeletonVariant.RECTANGLE} className="h-28" />
					<SkeletonBlock onPage variant={SkeletonVariant.RECTANGLE} className="h-28" />
				</div>
			)}

			{error != null && <p className="text-sm text-error-text">{error}</p>}

			{entries != null && entries.length === 0 && (
				<EmptyState
					icon={IconName.ChatBubble}
					title="暂无反馈"
					description="在会话里点赞或点踩回答后，会出现在这里供管理员复核。"
				/>
			)}

			{entries != null && entries.length > 0 && (
				<ul className="flex flex-col gap-3">
					{entries.map((entry) => (
						<FeedbackCard key={entry.id} entry={entry} />
					))}
				</ul>
			)}
		</section>
	);
};
