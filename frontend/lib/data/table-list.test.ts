// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import type { Table } from '../../types/datasources';
import { searchTables, tablesToCsv } from './table-list';

const table = (name: string, extra: Partial<Table> = {}): Table => ({
	id: name,
	name,
	database_name: 'db',
	schema_name: 'public',
	columns_count: 3,
	columns: [],
	table_type: null,
	...extra,
});

const tables = [table('Accounts'), table('opportunity'), table('=cmd')];

describe('searchTables', () => {
	it('matches the name ignoring case and surrounding space', () => {
		expect(searchTables(tables, ' OPP').map((t) => t.name)).toEqual(['opportunity']);
	});

	it('returns every table for a blank query', () => {
		expect(searchTables(tables, '  ')).toEqual(tables);
	});
});

describe('tablesToCsv', () => {
	it('writes name, tags, owner, certified and columns, guarding formula-like names', () => {
		const csv = tablesToCsv(
			[
				table('Accounts', {
					owner_id: 'u1',
					description_certified: true,
					tags: [
						{ id: 't1', name: 'DevOps' },
						{ id: 't2', name: 'PII' },
					],
				}),
				table('=cmd'),
			],
			[{ id: 'u1', name: 'Ada' } as never],
		);
		expect(csv.split('\r\n')).toEqual([
			'"名称","标签","负责人","已认证","列"',
			'"Accounts","DevOps; PII","Ada","是","3"',
			'"\'=cmd","","未分配","否","3"',
		]);
	});
});
