// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';

import {
	FEEDBACK_LIMITS,
	VERIFIED_QUERY_NAME_MAX,
	buildFeedbackPayload,
	buildSaveVerifiedQueryPayload,
	buildVerifiedQueryName,
	isSavableSql,
} from './verifiedQuery';

describe('buildVerifiedQueryName', () => {
	it('uses the question itself for short names', () => {
		expect(buildVerifiedQueryName('各城市客户数')).toBe('各城市客户数');
	});

	it('collapses whitespace runs', () => {
		expect(buildVerifiedQueryName('  how   many\tcustomers? ')).toBe('how many customers?');
	});

	it('falls back when the question is blank', () => {
		expect(buildVerifiedQueryName('   ')).toBe('未命名已验证查询');
	});

	it('clips long questions at the cap and prefers a word boundary', () => {
		const long = 'word '.repeat(40).trim(); // 199 chars
		const name = buildVerifiedQueryName(long);
		expect(name.length).toBeLessThanOrEqual(VERIFIED_QUERY_NAME_MAX);
		expect(name.endsWith('word')).toBe(true); // cut at a space, not mid-word
	});

	it('keeps CJK clipping inside the cap', () => {
		const long = '客'.repeat(100);
		expect(buildVerifiedQueryName(long).length).toBe(VERIFIED_QUERY_NAME_MAX);
	});

	it('appends a retry suffix that still fits the cap', () => {
		const long = 'word '.repeat(40).trim();
		const name = buildVerifiedQueryName(long, 1);
		expect(name.endsWith('(2)')).toBe(true);
		expect(name.length).toBeLessThanOrEqual(VERIFIED_QUERY_NAME_MAX);
	});
});

describe('isSavableSql', () => {
	it('accepts ordinary SELECTs', () => {
		expect(isSavableSql('SELECT count(*) FROM t')).toBe(true);
	});

	it('rejects empty and missing SQL', () => {
		expect(isSavableSql('')).toBe(false);
		expect(isSavableSql('   ')).toBe(false);
		expect(isSavableSql(null)).toBe(false);
		expect(isSavableSql(undefined)).toBe(false);
	});

	it('rejects Kumo PREDICT statements (case-insensitive)', () => {
		expect(isSavableSql('PREDICT rfm_score WITH rfm USING customer')).toBe(false);
		expect(isSavableSql('  predict x with y using z')).toBe(false);
	});
});

describe('buildSaveVerifiedQueryPayload', () => {
	it('carries the full question as the description for embedding recall', () => {
		const payload = buildSaveVerifiedQueryPayload('  What   is the total? ', 'SELECT 1');
		expect(payload).toEqual({ name: 'What is the total?', description: 'What is the total?', sql: 'SELECT 1' });
	});

	it('threads the retry attempt into the name only', () => {
		const payload = buildSaveVerifiedQueryPayload('q', 'SELECT 1', 2);
		expect(payload.name).toBe('q (3)');
		expect(payload.description).toBe('q');
	});
});

describe('buildFeedbackPayload', () => {
	it('passes a minimal rating through', () => {
		expect(buildFeedbackPayload({ rating: 'up' })).toEqual({
			rating: 'up',
			comment: null,
			conversationId: null,
			messageId: null,
			question: null,
			answer: null,
			sql: null,
			targetDb: null,
		});
	});

	it('clamps oversized snapshots', () => {
		const payload = buildFeedbackPayload({
			rating: 'down',
			comment: 'x'.repeat(FEEDBACK_LIMITS.comment + 50),
			question: 'q'.repeat(FEEDBACK_LIMITS.question + 10),
			answer: 'a'.repeat(FEEDBACK_LIMITS.answer + 10),
			sql: 's'.repeat(FEEDBACK_LIMITS.sql + 10),
		});
		expect(payload.comment?.length).toBe(FEEDBACK_LIMITS.comment);
		expect(payload.question?.length).toBe(FEEDBACK_LIMITS.question);
		expect(payload.answer?.length).toBe(FEEDBACK_LIMITS.answer);
		expect(payload.sql?.length).toBe(FEEDBACK_LIMITS.sql);
	});

	it('collapses blank comments to null but keeps ids', () => {
		const payload = buildFeedbackPayload({
			rating: 'down',
			comment: '   ',
			conversationId: 'c1',
			messageId: 'm1',
		});
		expect(payload.comment).toBeNull();
		expect(payload.conversationId).toBe('c1');
		expect(payload.messageId).toBe('m1');
	});
});
