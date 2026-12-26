// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { createHmac } from 'node:crypto';

/**
 * Proof, sent with every call to the Python backend and the ingestion service,
 * that the caller is part of this deployment.
 *
 * The user-id header says who is asking but proves nothing: anyone who can
 * reach the port can write it. This token is what the backend checks first. It
 * is an HMAC of a fixed label keyed by `AUTH_SECRET`, not the secret itself, so
 * a leaked token does not leak the session signing key. The backend derives the
 * same value in `auto_ontology/infra/gateway_auth.py`; the label must match.
 *
 * Server-only (`node:crypto`): never import this from code that runs in the
 * browser.
 */
export const GATEWAY_TOKEN_HEADER = 'x-auto-ontology-gateway-token';

export const GATEWAY_LABEL = 'auto-ontology-gateway-v1';

export const GATEWAY_LABEL_V2 = 'auto-ontology-gateway-v2';

// Only ASCII whitespace is trimmed from the secret. `String.prototype.trim()`
// and Python's `str.strip()` disagree about other characters (U+FEFF, the
// \x1c-\x1f separators), which would give each side a different key. Must
// match `_SECRET_PADDING` in auto_ontology/infra/gateway_auth.py.
const SECRET_PADDING = /^[ \t\r\n]+|[ \t\r\n]+$/g;

/** The legacy constant token. Kept because the pinned test vector below is a
 * contract with the backend's own test suite; traffic sends v2 now. */
export const deriveGatewayToken = (secret: string): string =>
	createHmac('sha256', secret).update(GATEWAY_LABEL).digest('hex');

/**
 * The v2 token: an HMAC over label, unix timestamp and the user-id header
 * this very request will carry. The backend re-derives it from those three
 * and a token older than its skew window is dead, so a leaked token neither
 * opens the API for another user nor stays usable forever. Must match
 * `gateway_token_v2` in auto_ontology/infra/gateway_auth.py.
 */
export const deriveGatewayTokenV2 = (secret: string, timestamp: number, userId: string): string =>
	createHmac('sha256', secret)
		.update(`${GATEWAY_LABEL_V2}.${timestamp}.${userId}`)
		.digest('hex');

/**
 * Computed per call from the environment rather than at import time: `next
 * build` imports route modules with no secret, and a value cached then would
 * be wrong for the life of the process.
 *
 * Pass the `userId` this request sends in `x-auto-ontology-user-id` so the
 * token is bound to it; calls that carry no identity (server components,
 * service-to-service) omit it and mint an anonymous token. The backend
 * refuses a v2 token whose user binding does not match the header beside it.
 */
export const buildGatewayHeaders = (userId?: string): Record<string, string> => {
	const secret = process.env.AUTH_SECRET?.replace(SECRET_PADDING, '');
	if (!secret) return {};
	const timestamp = Math.floor(Date.now() / 1000);
	const id = userId ?? '';
	return {
		[GATEWAY_TOKEN_HEADER]: `v2.${timestamp}.${deriveGatewayTokenV2(secret, timestamp, id)}`,
	};
};
