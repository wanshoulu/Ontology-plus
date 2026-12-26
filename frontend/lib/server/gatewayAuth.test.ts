// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	buildGatewayHeaders,
	deriveGatewayToken,
	deriveGatewayTokenV2,
	GATEWAY_TOKEN_HEADER,
} from './gatewayAuth';

/** Split a `v2.<ts>.<hmac>` token into its parts. */
const parseV2 = (token: string) => {
	const [prefix, ts, hmac] = token.split('.');
	expect(prefix).toBe('v2');
	return { ts: Number(ts), hmac };
};

afterEach(() => vi.unstubAllEnvs());

describe('gateway token', () => {
	// The same vector is asserted in auto_ontology/infra/tests/test_gateway_auth.py.
	// If one side changes how the token is derived, both tests fail.
	it('matches the backend derivation for a known secret', () => {
		expect(deriveGatewayToken('a-long-test-secret')).toBe(
			'1c25e07888233181080913d6a290a98c88f17ace4cf8b4360fb4a20bf7d88fc1',
		);
	});

	it('matches the backend v2 derivation for a known secret, timestamp and user', () => {
		// The same vector is asserted in auto_ontology/infra/tests/test_gateway_auth.py.
		expect(deriveGatewayTokenV2('a-long-test-secret', 1767140000, 'user-1')).toBe(
			'c0494880275d7d72c54647b2ac78f50ff92ec9e829704eb74bd1975a2e60bf99',
		);
	});

	it('is not the secret', () => {
		const token = deriveGatewayToken('a-long-test-secret');
		expect(token).not.toContain('a-long-test-secret');
	});

	it('is sent under the gateway header as a fresh v2 token when the secret is set', () => {
		vi.stubEnv('AUTH_SECRET', 'a-long-test-secret');
		vi.useFakeTimers();
		vi.setSystemTime(1767140000 * 1000);
		try {
			expect(buildGatewayHeaders()).toEqual({
				[GATEWAY_TOKEN_HEADER]: `v2.1767140000.${deriveGatewayTokenV2(
					'a-long-test-secret',
					1767140000,
					'',
				)}`,
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it('binds the token to the user id it is given', () => {
		vi.stubEnv('AUTH_SECRET', 'a-long-test-secret');
		const token = buildGatewayHeaders('user-1')[GATEWAY_TOKEN_HEADER];
		const { ts, hmac } = parseV2(token);
		expect(hmac).toBe(deriveGatewayTokenV2('a-long-test-secret', ts, 'user-1'));
		expect(hmac).not.toBe(deriveGatewayTokenV2('a-long-test-secret', ts, ''));
	});

	it('trims only ASCII whitespace from the secret, as the backend does', () => {
		vi.stubEnv('AUTH_SECRET', ' \t secret\r\n');
		const padded = parseV2(buildGatewayHeaders()[GATEWAY_TOKEN_HEADER]);
		expect(padded.hmac).toBe(deriveGatewayTokenV2('secret', padded.ts, ''));
		// U+FEFF is trimmed by String.prototype.trim() but not by Python's strip().
		vi.stubEnv('AUTH_SECRET', '\ufeffsecret');
		const bom = parseV2(buildGatewayHeaders()[GATEWAY_TOKEN_HEADER]);
		expect(bom.hmac).toBe(deriveGatewayTokenV2('\ufeffsecret', bom.ts, ''));
	});

	it('is omitted, not empty, when there is no secret', () => {
		vi.stubEnv('AUTH_SECRET', '   ');
		expect(buildGatewayHeaders()).toEqual({});
	});
});
