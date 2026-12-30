// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Hint } from '@/common/Hint';
import { useMemo, useState } from 'react';
import type { ChatMessage } from '@/types/chat';
import { Button, CopyButton } from '@/common/Button';
import { ButtonTheme, Size } from '@/enums/button';
import { formatDate } from '@/common/date';
import { parseSqlResponse, type ParsedTable } from '@/lib/parseSqlResponse';
import { SqlBlock } from '@/common/SqlBlock';
import { downloadCsvText, tableToCsv } from '@/components/ResultChart';
import { useSession } from '@/auth/auth-client';
import { userCan } from '@/auth/permissions';
import { analyses } from '@/api/analyses';
import { feedbackApi } from '@/api/feedback';
import {
	buildFeedbackPayload,
	buildSaveVerifiedQueryPayload,
	isSavableSql,
	type FeedbackRating,
} from '@/lib/verifiedQuery';
import { DynamicTable } from './DynamicTable';
import { FormattedContent } from './FormattedContent';
import { Icon, IconName } from '@/common/icons';

type SingleCellResult = { column: string; value: string };

type QueryResultsSectionProps = {
	sqlResponse: string | undefined;
	parsedTable: ParsedTable | null;
	singleCell: SingleCellResult | null;
	timestamp: ChatMessage['timestamp'];
	className?: string;
};

const exportTable = (table: ParsedTable, timestamp: ChatMessage['timestamp']) => {
	const { filename, csv } = tableToCsv(
		table,
		`query-results-${formatDate(timestamp, 'YYYYMMDD-HHmm')}`,
	);
	downloadCsvText(filename, csv);
};

const QueryResultsSection = ({
	sqlResponse,
	parsedTable,
	singleCell,
	timestamp,
	className,
}: QueryResultsSectionProps) => (
	<div className={className}>
		<div className="mb-1 flex items-center justify-between">
			<span className="text-xs font-semibold text-secondary">查询结果</span>
			{parsedTable && (
				<Hint text="将查询结果下载为 CSV">
					<Button
						theme={ButtonTheme.Secondary}
						size={Size.SMALL}
						iconPosition="left"
						onClick={() => exportTable(parsedTable, timestamp)}
					>
						<Icon name={IconName.Download} className="h-6 w-6" />
						CSV
					</Button>
				</Hint>
			)}
		</div>
		{!sqlResponse && <p className="text-xs italic text-secondary">暂无数据</p>}
		{sqlResponse && singleCell && (
			<div className="rounded-lg border border-divider bg-surface-default px-3 py-2">
				<span className="text-xs text-secondary">{singleCell.column}: </span>
				<span className="text-sm font-semibold text-heading">{singleCell.value}</span>
			</div>
		)}
		{sqlResponse && parsedTable && !singleCell && <DynamicTable table={parsedTable} />}
		{sqlResponse && !parsedTable && (
			<div className="group relative overflow-hidden rounded-lg bg-surface-code">
				<div className="flex items-center justify-between border-b border-divider px-3 py-1.5">
					{/* Dark in both themes, so the light-theme text tokens do not apply here. */}
					<span className="text-xs font-semibold text-disabled">原始响应</span>
					<CopyButton className="text-disabled!" text={sqlResponse} />
				</div>
				<pre className="overflow-x-auto p-3 text-xs text-light">
					<code>{sqlResponse}</code>
				</pre>
			</div>
		)}
	</div>
);

type MessageBubbleProps = {
	message: ChatMessage;
	/** The user question this assistant answer replied to (illumex Message 1). */
	question?: string | null;
	conversationId?: string | null;
	/** Server-page analysis flag; the role check happens here via the session. */
	canSaveAnalyses?: boolean;
};

/** True when the assistant message embeds a ResultChart fence (illumex Message 2). */
const hasEmbeddedChart = (content: string): boolean =>
	/(^|\n)```(?:chart|chart-carousel)\b/.test(content);

export const MessageBubble = ({
	message,
	question = null,
	conversationId = null,
	canSaveAnalyses = false,
}: MessageBubbleProps) => {
	const isUser = message.role === 'user';
	const parsedTable = useMemo(() => parseSqlResponse(message.sqlResponse), [message.sqlResponse]);

	const singleCellResult = useMemo<SingleCellResult | null>(() => {
		if (!parsedTable) return null;
		if (parsedTable.rows.length !== 1 || parsedTable.columns.length !== 1) return null;
		const [column] = parsedTable.columns;
		return { column, value: parsedTable.rows[0][column] ?? '' };
	}, [parsedTable]);

	// Illumex layout:
	// Message 1 — text + SQL (no table)
	// Message 2 — charts only, OR table only
	const showCharts = !isUser && hasEmbeddedChart(message.content);
	const showSql = !isUser && Boolean(message.sql) && !showCharts;
	const showQueryResults = !isUser && !showCharts && Boolean(message.sqlResponse);
	const showText = Boolean(message.content.trim());

	// Stretch assistant bubbles that carry SQL / charts / tables to the same
	// width so Message 2 matches Message 1's SQL block.
	const wideAssistant = !isUser && (showSql || showCharts || showQueryResults);

	// ---- Answer actions (P1-2 M2): 👍/👎 feedback + save as verified query ----
	// Only on Message 1 — the answer bubble. Message 2 (chart/table) and user
	// bubbles get no actions; a fallback/error bubble with no SQL still accepts
	// feedback (that is exactly what 👎 is for) but offers nothing to save. The
	// one exception: system failures (model outage, `errorKind`) are not
	// answers to rate — 👍/👎 on an outage notice is noise, not a quality
	// signal, so those bubbles get no actions either.
	const isAnswerBubble = !isUser && !showCharts && !message.errorKind;
	const { data: session } = useSession();
	const canSave = Boolean(
		canSaveAnalyses &&
			isSavableSql(message.sql) &&
			session?.user &&
			userCan(
				{ id: session.user.id, role: session.user.role ?? null },
				{ analysis: ['manage'] },
			),
	);

	const [vote, setVote] = useState<FeedbackRating | null>(null);
	const [voteBusy, setVoteBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const [commentOpen, setCommentOpen] = useState(false);
	const [comment, setComment] = useState('');
	const [commentBusy, setCommentBusy] = useState(false);
	const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

	const submitVote = async (rating: FeedbackRating) => {
		if (voteBusy || vote === rating) return;
		setVoteBusy(true);
		setActionError(null);
		const res = await feedbackApi.create(
			buildFeedbackPayload({
				rating,
				conversationId,
				messageId: message.id,
				question,
				answer: message.content,
				sql: message.sql,
				targetDb: message.targetDb,
			}),
		);
		setVoteBusy(false);
		if (res.error) {
			setActionError(res.message || '反馈提交失败');
			return;
		}
		setVote(rating);
		setCommentOpen(rating === 'down');
	};

	const submitComment = async () => {
		if (commentBusy || !comment.trim()) return;
		setCommentBusy(true);
		setActionError(null);
		const res = await feedbackApi.create(
			buildFeedbackPayload({
				rating: 'down',
				comment,
				conversationId,
				messageId: message.id,
				question,
				answer: message.content,
				sql: message.sql,
				targetDb: message.targetDb,
			}),
		);
		setCommentBusy(false);
		if (res.error) {
			setActionError(res.message || '反馈提交失败');
			return;
		}
		setCommentOpen(false);
		setComment('');
	};

	const saveVerifiedQuery = async () => {
		if (!message.sql || saveState === 'saving' || saveState === 'saved') return;
		setSaveState('saving');
		setActionError(null);
		// Attempt 0 uses the question as the name; a 409 name-conflict retries
		// once with a numeric suffix. A second 409 is a SQL conflict (the exact
		// query is saved already) — surface the server message instead.
		for (const attempt of [0, 1]) {
			const res = await analyses.create(
				buildSaveVerifiedQueryPayload(question || message.content, message.sql, attempt),
			);
			if (!res.error) {
				setSaveState('saved');
				return;
			}
			if (res.status === 409 && attempt === 0) continue;
			setSaveState('error');
			setActionError(res.message || '保存失败');
			return;
		}
	};

	return (
		<div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
			<div
				className={`max-w-[80%] rounded-2xl px-4 py-3 ${wideAssistant ? 'w-full' : ''} ${
					isUser ? 'bg-action text-on-main' : 'bg-surface-header text-heading'
				}`}
			>
				{showText && <FormattedContent content={message.content} className="text-sm" />}

				{showSql && (
					<SqlBlock
						sql={message.sql!}
						label={
							message.sql!.trim().toUpperCase().startsWith('PREDICT') ? 'PQL' : 'SQL'
						}
						className={showText ? 'mt-3' : undefined}
					/>
				)}

				{showQueryResults && (
					<QueryResultsSection
						sqlResponse={message.sqlResponse}
						parsedTable={parsedTable}
						singleCell={singleCellResult}
						timestamp={message.timestamp}
						className={showText || showSql ? 'mt-3' : undefined}
					/>
				)}

				{isAnswerBubble && (
					<div className="mt-2 flex flex-wrap items-center gap-1 border-t border-divider pt-1.5">
						<Hint text="这个回答正确">
							<Button
								theme={ButtonTheme.Minimal}
								size={Size.SMALL}
								iconPosition="left"
								disabled={voteBusy}
								onClick={() => void submitVote('up')}
							>
								<Icon
									name={IconName.Check}
									className={`h-4 w-4 ${vote === 'up' ? 'text-action-fill' : ''}`}
								/>
								{vote === 'up' ? '已反馈' : '正确'}
							</Button>
						</Hint>
						<Hint text="这个回答有问题">
							<Button
								theme={ButtonTheme.Minimal}
								size={Size.SMALL}
								iconPosition="left"
								disabled={voteBusy}
								onClick={() => void submitVote('down')}
							>
								<Icon
									name={IconName.Close}
									className={`h-4 w-4 ${vote === 'down' ? 'text-error-text' : ''}`}
								/>
								{vote === 'down' ? '已反馈' : '有误'}
							</Button>
						</Hint>
						{canSave && (
							<Hint text="把这条 SQL 存为已验证查询，之后相似问题会优先复用它">
								<Button
									theme={ButtonTheme.Minimal}
									size={Size.SMALL}
									iconPosition="left"
									disabled={saveState === 'saving' || saveState === 'saved'}
									onClick={() => void saveVerifiedQuery()}
								>
									<Icon
										name={saveState === 'saved' ? IconName.Checked : IconName.Save}
										className="h-4 w-4"
									/>
									{saveState === 'saving'
										? '保存中…'
										: saveState === 'saved'
											? '已保存'
											: '保存为已验证查询'}
								</Button>
							</Hint>
						)}
						{actionError && <span className="text-xs text-error-text">{actionError}</span>}
					</div>
				)}

				{isAnswerBubble && commentOpen && vote === 'down' && (
					<div className="mt-1.5 flex items-start gap-1.5">
						<textarea
							value={comment}
							onChange={(e) => setComment(e.target.value)}
							placeholder="哪里不对？（可选，帮助管理员改进）"
							rows={2}
							className="min-w-0 flex-1 resize-y rounded-lg border border-divider bg-surface-default px-2 py-1 text-xs text-body placeholder:text-disabled focus:border-action focus:outline-none"
						/>
						<div className="flex flex-col gap-1">
							<Button
								theme={ButtonTheme.Secondary}
								size={Size.SMALL}
								disabled={commentBusy || !comment.trim()}
								onClick={() => void submitComment()}
							>
								提交
							</Button>
							<Button
								theme={ButtonTheme.Minimal}
								size={Size.SMALL}
								disabled={commentBusy}
								onClick={() => {
									setCommentOpen(false);
									setComment('');
								}}
							>
								取消
							</Button>
						</div>
					</div>
				)}

				<time className="mt-1.5 block text-right text-xs opacity-50">
					{formatDate(message.timestamp, 'HH:mm')}
				</time>
			</div>
		</div>
	);
};
