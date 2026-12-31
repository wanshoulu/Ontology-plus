// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { NextResponse } from 'next/server';

import { withPermission } from '@/auth/with-auth';
import { getPrisma } from '@/lib/prisma';
import { FEEDBACK_LIMITS, type FeedbackRating } from '@/lib/verifiedQuery';

const isRating = (value: unknown): value is FeedbackRating =>
	value === 'up' || value === 'down';

const clamp = (value: unknown, max: number): string | null => {
	if (typeof value !== 'string' || !value.trim()) return null;
	return value.length > max ? value.slice(0, max) : value;
};

/**
 * GET /api/chat/feedback — the collected 👍/👎 rows for curation review.
 *
 * Rows carry other users' question/answer/SQL snapshots, which is an
 * analytics-style report, so it requires analytics:read like /api/analytics
 * (the page that consumes it is admin-only). Downvotes with their SQL are
 * the interesting ones: corrected there, they go back into retrieval as
 * verified queries (POST /api/custom-analyses).
 */
export const GET = withPermission({ analytics: ['read'] })(async (request) => {
	const prisma = getPrisma();
	const { searchParams } = new URL(request.url);

	const rating = searchParams.get('rating');
	const where = rating === 'up' || rating === 'down' ? { rating } : {};

	const limitParam = Number.parseInt(searchParams.get('limit') ?? '', 10);
	const limit = Number.isFinite(limitParam)
		? Math.min(Math.max(limitParam, 1), 500)
		: 200;

	const total = await prisma.chatFeedback.count({ where });
	const data = await prisma.chatFeedback.findMany({
		where,
		orderBy: { created_at: 'desc' },
		take: limit,
		select: {
			id: true,
			rating: true,
			comment: true,
			question: true,
			answer: true,
			sql: true,
			target_db: true,
			created_at: true,
			user: { select: { name: true, email: true } },
		},
	});

	return NextResponse.json({ data, total });
});

/**
 * POST /api/chat/feedback — 👍/👎 on one assistant answer.
 *
 * Conversation-read permission is enough: rating your own answer is part of
 * using chat, not a curation act (saving it as a verified query is — that
 * stays behind analysis:manage on POST /api/custom-analyses). One row per
 * (user, message): the 👎-then-comment flow posts twice within a page
 * session, and a changed vote replaces the old rating — both update the
 * existing row instead of inserting a second one. An upvote supersedes a
 * stale 👎 comment; a bare 👎 keeps whatever detail was already given.
 */
export const POST = withPermission({ conversation: ['read'] })(async (req, { user }) => {
	let body: Record<string, unknown>;
	try {
		body = (await req.json()) as Record<string, unknown>;
	} catch {
		return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
	}

	if (!isRating(body.rating)) {
		return NextResponse.json(
			{ error: "rating must be 'up' or 'down'." },
			{ status: 422 },
		);
	}

	const values = {
		rating: body.rating,
		comment: clamp(body.comment, FEEDBACK_LIMITS.comment),
		conversation_id: clamp(body.conversationId, 64),
		message_id: clamp(body.messageId, 128),
		question: clamp(body.question, FEEDBACK_LIMITS.question),
		answer: clamp(body.answer, FEEDBACK_LIMITS.answer),
		sql: clamp(body.sql, FEEDBACK_LIMITS.sql),
		target_db: clamp(body.targetDb, FEEDBACK_LIMITS.targetDb),
	};

	// Without a message_id (none in practice — the client always sends uid())
	// there is no key to dedupe on, so those submissions still insert.
	const prisma = getPrisma();
	const existing = values.message_id
		? await prisma.chatFeedback.findFirst({
				where: { user_id: user.id, message_id: values.message_id },
				select: { id: true },
			})
		: null;

	if (existing != null) {
		const row = await prisma.chatFeedback.update({
			where: { id: existing.id },
			data: {
				rating: values.rating,
				...(values.rating === 'up' || values.comment !== null
					? { comment: values.comment }
					: {}),
				conversation_id: values.conversation_id,
				question: values.question,
				answer: values.answer,
				sql: values.sql,
				target_db: values.target_db,
			},
			select: { id: true },
		});
		return NextResponse.json({ data: { id: row.id } }, { status: 200 });
	}

	const row = await prisma.chatFeedback.create({
		data: { user_id: user.id, ...values },
		select: { id: true },
	});
	return NextResponse.json({ data: { id: row.id } }, { status: 201 });
});
