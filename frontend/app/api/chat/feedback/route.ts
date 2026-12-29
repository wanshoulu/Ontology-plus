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
 * POST /api/chat/feedback — 👍/👎 on one assistant answer.
 *
 * Conversation-read permission is enough: rating your own answer is part of
 * using chat, not a curation act (saving it as a verified query is — that
 * stays behind analysis:manage on POST /api/custom-analyses). One row per
 * submission; the UI keeps only the latest vote per message client-side.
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

	const prisma = getPrisma();
	const row = await prisma.chatFeedback.create({
		data: {
			user_id: user.id,
			rating: body.rating,
			comment: clamp(body.comment, FEEDBACK_LIMITS.comment),
			conversation_id: clamp(body.conversationId, 64),
			message_id: clamp(body.messageId, 128),
			question: clamp(body.question, FEEDBACK_LIMITS.question),
			answer: clamp(body.answer, FEEDBACK_LIMITS.answer),
			sql: clamp(body.sql, FEEDBACK_LIMITS.sql),
			target_db: clamp(body.targetDb, FEEDBACK_LIMITS.targetDb),
		},
		select: { id: true },
	});
	return NextResponse.json({ data: { id: row.id } }, { status: 201 });
});
