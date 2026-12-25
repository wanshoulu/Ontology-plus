// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/common/Button';
import { Icon, IconName } from '@/common/icons';
import { authClient } from '@/auth/auth-client';
import {
	deliverLoopbackCallback,
	followOAuthRedirect,
	isLoopbackCallback,
} from '@/auth/oauth-loopback';
import { OauthStatus } from '@/app/oauth/OauthStatus';
import { ButtonTheme, Size } from '@/enums/button';

const ConsentForm = () => {
	const params = useSearchParams();
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [outcome, setOutcome] = useState<'granted' | 'denied' | null>(null);
	const clientId = params.get('client_id') ?? '该 MCP 客户端';
	const scopes = (params.get('scope') ?? '')
		.split(' ')
		.map((scope) => scope.trim())
		.filter(Boolean);

	const submit = async (accept: boolean) => {
		setSubmitting(true);
		setError(null);
		const result = await authClient.oauth2.consent({ accept });
		if (result.data?.redirect && result.data.url) {
			let callback: URL | null = null;
			try {
				callback = new URL(result.data.url, window.location.origin);
			} catch {
				callback = null;
			}
			if (callback && isLoopbackCallback(callback)) {
				await deliverLoopbackCallback(callback.toString());
				setOutcome(accept ? 'granted' : 'denied');
				setSubmitting(false);
				return;
			}
			followOAuthRedirect(result.data.url);
			return;
		}
		setError(result.error?.message ?? '无法完成授权。');
		setSubmitting(false);
	};

	if (outcome === 'granted') {
		return (
			<OauthStatus title="谢谢">
				认证成功，您可以关闭此页面。
			</OauthStatus>
		);
	}

	if (outcome === 'denied') {
		return (
			<OauthStatus title="授权已取消">
				您可以关闭此页面，并返回发起登录的应用程序。
			</OauthStatus>
		);
	}

	return (
		<div className="flex w-full max-w-md flex-col gap-5">
			<div className="space-y-2 text-center">
				<h1 className="text-xl font-semibold text-heading">授权 MCP 访问</h1>
				<p className="text-sm text-body dark:text-secondary">
					{clientId} 正在请求以您的账户访问 Auto Ontology。
				</p>
			</div>

			{scopes.length ? (
				<div className="rounded-md border border-divider p-4">
					<p className="mb-2 text-xs font-semibold text-body dark:text-secondary">
						请求的访问权限
					</p>
					<ul className="space-y-1 text-sm text-heading">
						{scopes.map((scope) => (
							<li key={scope}>{scope}</li>
						))}
					</ul>
				</div>
			) : null}

			{error ? <p className="text-center text-xs text-error-text">{error}</p> : null}

			<div className="flex justify-center gap-3">
				<Button
					theme={ButtonTheme.Minimal}
					size={Size.REGULAR}
					type="button"
					disabled={submitting}
					onClick={() => submit(false)}
				>
					取消
				</Button>
				<Button
					theme={ButtonTheme.Primary}
					size={Size.REGULAR}
					type="button"
					disabled={submitting}
					onClick={() => submit(true)}
				>
					{submitting ? '授权中…' : '授权'}
				</Button>
			</div>
		</div>
	);
};

const ConsentPage = () => (
	<div className="flex h-full w-full items-center justify-center bg-surface-default p-6">
		<div className="flex flex-col items-center gap-6">
			<div className="flex items-center gap-2">
				<Icon name={IconName.NvidiaLogo} className="h-6 w-6" />
				<span className="text-xl font-semibold text-heading">Auto Ontology</span>
			</div>
			<Suspense fallback={null}>
				<ConsentForm />
			</Suspense>
		</div>
	</div>
);

export default ConsentPage;
