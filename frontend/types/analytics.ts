// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import type { User } from '@/types/auth';

export type ConversationAnalytics = {
	id: string;
	user: User;
	source: string;
	question: string;
	question_timestamp: string;
	response: string | null;
	response_timestamp: string | null;
	sql: string | null;
	status: string | null;
	duration_ms: number | null;
};

export type FeedbackEntry = {
	id: string;
	rating: 'up' | 'down';
	comment: string | null;
	question: string | null;
	answer: string | null;
	sql: string | null;
	target_db: string | null;
	created_at: string;
	user: { name: string; email: string };
};
