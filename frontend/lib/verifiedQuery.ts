// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Pure helpers for the two answer-bubble actions added by the Verified Query
// Repository loop (P1-2 M2): saving an answer's SQL as a CustomAnalysis
// ("已验证查询"), and rating the answer 👍/👎. Kept framework-free so they can
// be unit-tested with plain vitest — see verifiedQuery.test.ts.

import type { CustomAnalysisCreatePayload } from '@/api/analyses';

/** CustomAnalysis.name is capped in practice by UI column widths; 60 chars is
 * enough to recognise the question, short enough for the analyses table. */
export const VERIFIED_QUERY_NAME_MAX = 60;

/** Snapshot columns in frontend.chat_feedback are clamped server-side too;
 * client clamping keeps the request body sane before it is sent. */
export const FEEDBACK_LIMITS = {
	rating: ['up', 'down'] as const,
	question: 2000,
	answer: 4000,
	sql: 8000,
	comment: 1000,
	targetDb: 200,
} as const;

export type FeedbackRating = (typeof FEEDBACK_LIMITS.rating)[number];

export type ChatFeedbackPayload = {
	rating: FeedbackRating;
	comment?: string | null;
	conversationId?: string | null;
	messageId?: string | null;
	question?: string | null;
	answer?: string | null;
	sql?: string | null;
	targetDb?: string | null;
};

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

/**
 * Name for a saved verified query: the question itself, whitespace-collapsed
 * and clipped at a word-ish boundary. `attempt > 0` appends a short numeric
 * suffix — the caller retries with it when the backend answers 409 because
 * another saved query already uses the plain name (name is a unique key).
 */
export const buildVerifiedQueryName = (question: string, attempt = 0): string => {
	const base = collapseWhitespace(question) || '未命名已验证查询';
	const suffix = attempt > 0 ? ` (${attempt + 1})` : '';
	const room = VERIFIED_QUERY_NAME_MAX - suffix.length;
	let name = base;
	if (name.length > room) {
		const clipped = base.slice(0, room);
		// Prefer cutting at the last whitespace so we don't end mid-word.
		const lastSpace = clipped.lastIndexOf(' ');
		name = (lastSpace > room / 2 ? clipped.slice(0, lastSpace) : clipped).trimEnd();
	}
	return `${name}${suffix}`;
};

/** PREDICT(...) answers are Kumo forecasts, not catalog SQL — the
 * custom-analyses validator would reject them (no known tables). */
export const isSavableSql = (sql: string | null | undefined): boolean => {
	const text = (sql ?? '').trim();
	if (!text) return false;
	return !/^predict\b/i.test(text);
};

export const buildSaveVerifiedQueryPayload = (
	question: string,
	sql: string,
	attempt = 0,
): CustomAnalysisCreatePayload => ({
	name: buildVerifiedQueryName(question, attempt),
	description: collapseWhitespace(question),
	sql,
});

const clamp = (value: string | null | undefined, max: number): string | null => {
	if (value == null) return null;
	const text = String(value);
	return text.length > max ? text.slice(0, max) : text;
};

/** Normalise a feedback submission: rating validated by the type, every free
 * field clamped, blanks collapsed to null so the row stays tidy. */
export const buildFeedbackPayload = (input: ChatFeedbackPayload): ChatFeedbackPayload => ({
	rating: input.rating,
	comment: clamp(collapseWhitespace(input.comment ?? '') || null, FEEDBACK_LIMITS.comment),
	conversationId: input.conversationId || null,
	messageId: input.messageId || null,
	question: clamp(input.question, FEEDBACK_LIMITS.question),
	answer: clamp(input.answer, FEEDBACK_LIMITS.answer),
	sql: clamp(input.sql, FEEDBACK_LIMITS.sql),
	targetDb: clamp(input.targetDb, FEEDBACK_LIMITS.targetDb),
});
