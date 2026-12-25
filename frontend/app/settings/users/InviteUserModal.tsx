// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Dropdown, TextInput } from '@/common/Input';
import { useState } from 'react';
import { ModalCreateNewItem } from '@/common/modal/ModalCreateNewItem';
import { IconName } from '@/common/icons';
import { Role } from '@/enums/auth';

const ROLE_OPTIONS = [
	{ value: Role.Viewer, label: '查看者' },
	{ value: Role.Admin, label: '管理员' },
];

export type InviteUserInput = {
	email: string;
	name: string;
	role: Role;
};

type InviteUserModalProps = {
	submitting: boolean;
	error: string | null;
	onClose: () => void;
	onInvite: (input: InviteUserInput) => void;
};

export const InviteUserModal = ({ submitting, error, onClose, onInvite }: InviteUserModalProps) => {
	const [email, setEmail] = useState('');
	const [role, setRole] = useState<Role>(Role.Viewer);

	return (
		<ModalCreateNewItem
			open
			onClose={onClose}
			error={error}
			icon={IconName.Envelope}
			title="邀请用户"
			submitLabel={submitting ? '邀请中…' : '邀请'}
			canSubmit={!submitting && email.trim() !== ''}
			submitting={submitting}
			onSubmit={() => onInvite({ email, name: '', role })}
		>
			<p className="text-sm text-body">
				通过邮箱为特定用户创建一次性链接，并自行发送。链接将在 2 天后过期。
			</p>
			<label className="block space-y-1" htmlFor="invite-email">
				<span className="block text-sm font-semibold text-body">邮箱</span>
				<TextInput
					id="invite-email"
					type="email"
					required
					autoComplete="off"
					value={email}
					onChange={(event) => setEmail(event.target.value)}
				/>
			</label>
			<label className="block space-y-1" htmlFor="invite-role">
				<span className="block text-sm font-semibold text-body">角色</span>
				<Dropdown id="invite-role" value={role} options={ROLE_OPTIONS} onChange={setRole} />
			</label>{' '}
		</ModalCreateNewItem>
	);
};
