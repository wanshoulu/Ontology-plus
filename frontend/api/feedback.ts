// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { requests } from './requests';
import type { ResponseWithError } from './types';

import type { ChatFeedbackPayload } from '@/lib/verifiedQuery';
import type { FeedbackEntry } from '@/types/analytics';

/**
 * 👍/👎 on an assistant answer. Backed by the Next-owned
 * `app/api/chat/feedback` route (prisma `chat_feedback`), not the Python
 * backend — feedback is a frontend-schema concern like conversations.
 */
export const feedbackApi = {
	create: (
		payload: ChatFeedbackPayload,
	): Promise<ResponseWithError<{ data: { id: string } }>> =>
		requests.post<{ data: { id: string } }>('chat/feedback', payload),
	// The collected rows, for curation review on the analytics page.
	list: (params: { rating?: 'up' | 'down'; limit?: number } = {}) =>
		requests.get<{ data: FeedbackEntry[]; total: number }>(
			'chat/feedback',
			params,
		),
};
