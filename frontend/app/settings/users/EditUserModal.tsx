// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { Dropdown, TextInput } from '@/common/Input';
import { Text } from '@/common/Text';
import { TextVariant } from '@/enums/text';
import { useState } from 'react';
import { ModalCreateNewItem } from '@/common/modal/ModalCreateNewItem';
import { IconName } from '@/common/icons';
import { Role } from '@/enums/auth';
import type { UpdateUserInput, User } from '@/types/auth';

type EditUserModalProps = {
	user: User;
	roleLockedReason: string | null;
	submitting: boolean;
	error: string | null;
	onClose: () => void;
	onEdit: (input: UpdateUserInput) => void;
};

const ROLE_OPTIONS = [
	{ value: Role.Viewer, label: '查看者' },
	{ value: Role.Admin, label: '管理员' },
];

export const EditUserModal = ({
	user,
	roleLockedReason,
	submitting,
	error,
	onClose,
	onEdit,
}: EditUserModalProps) => {
	const [name, setName] = useState(user.name);
	const [role, setRole] = useState<Role>(user.role);

	return (
		<ModalCreateNewItem
			open
			onClose={onClose}
			error={error}
			icon={IconName.User}
			title="编辑用户"
			submitLabel={submitting ? '保存中…' : '保存'}
			canSubmit={!submitting && name.trim() !== ''}
			submitting={submitting}
			onSubmit={() => onEdit({ name: name.trim(), role })}
		>
			<Text as="p" variant={TextVariant.Caption}>
				{user.email}
			</Text>

			<label className="block space-y-1" htmlFor="edit-user-name">
				<span className="block text-sm font-semibold text-body">名称</span>
				<TextInput
					id="edit-user-name"
					type="text"
					required
					autoComplete="off"
					value={name}
					onChange={(event) => setName(event.target.value)}
				/>
			</label>

			<label className="block space-y-1" htmlFor="edit-user-role">
				<span className="block text-sm font-semibold text-body">角色</span>
				<Dropdown
					id="edit-user-role"
					value={role}
					disabled={roleLockedReason !== null}
					options={ROLE_OPTIONS}
					onChange={setRole}
				/>
			</label>

			{roleLockedReason ? <p className="text-xs text-secondary">{roleLockedReason}</p> : null}
		</ModalCreateNewItem>
	);
};
