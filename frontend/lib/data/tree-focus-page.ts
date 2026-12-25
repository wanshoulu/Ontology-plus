// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { entitySidePanel } from '@/common/SidePanel';
import type { SinglePageFormat } from '@/common/SinglePageView';
import { IconName } from '@/common/icons';
import { catalogNodeInfo } from '@/components/dataPage/catalog-node-utils';
import { getTableType } from '@/components/dataPage/get-table-type';
import {
	ComposerColumnType,
	ComposerSectionKind,
	DataModels,
	TreeFocusState,
} from '@/enums/datasources';
import type { Column, Database, Schema, Table } from '@/types/datasources';
import type { ComposerCertification, ComposerSection } from '@/types/composer-section';
import type { TagChip } from '@/types/tags';
import { isCatalogBranchLoadedForFocus } from '@/lib/data/catalog-branch-loaded';
import { fieldStatus } from '@/lib/certification';
import { entityOwnerSection } from '@/lib/owners';
import { entityTagsSection } from '@/lib/tags';
import { OwnerPermission, type Owner } from '@/types/owners';
import { sampleValuesEditable, sampleValuesReadOnlyHint } from '@/lib/column-types';

export type TreeResolved =
	| { type: TreeFocusState.NONE }
	| { type: TreeFocusState.LOADING }
	| { type: DataModels.DB; database: Database }
	| { type: DataModels.SCHEMA; database: Database; schema: Schema }
	| { type: DataModels.TABLE; database: Database; schema: Schema; table: Table }
	| {
			type: DataModels.COLUMN;
			database: Database;
			schema: Schema;
			table: Table;
			column: Column;
	  };

function splitFocusSegments(focusId: string): string[] {
	return focusId.split('|').filter((segment) => segment.length > 0);
}

function resolvePendingColumnFocus(focusId: string, databases: Database[]): TreeResolved {
	const segments = splitFocusSegments(focusId);
	if (segments.length !== 4) return { type: TreeFocusState.NONE };
	const databaseId = segments[0];
	if (!databaseId || !databases.some((database) => database.id === databaseId))
		return { type: TreeFocusState.NONE };
	if (isCatalogBranchLoadedForFocus(databases, focusId)) return { type: TreeFocusState.NONE };
	return { type: TreeFocusState.LOADING };
}

export function resolveTreeNode(focusId: string | null, databases: Database[]): TreeResolved {
	if (!focusId) return { type: TreeFocusState.NONE };
	const segments = splitFocusSegments(focusId);
	if (segments.length === 0) return { type: TreeFocusState.NONE };

	for (const database of databases) {
		if (segments[0] !== database.id) continue;
		if (segments.length === 1) return { type: DataModels.DB, database };

		for (const schema of database.schemas) {
			if (segments[1] !== schema.id) continue;
			if (segments.length === 2) return { type: DataModels.SCHEMA, database, schema };

			for (const table of schema.tables) {
				if (segments[2] !== table.id) continue;
				if (segments.length === 3)
					return { type: DataModels.TABLE, database, schema, table };

				for (const column of table.columns) {
					if (segments.length === 4 && segments[3] === column.id) {
						return { type: DataModels.COLUMN, database, schema, table, column };
					}
				}
			}
		}
	}

	if (segments.length === 4 && databases.some((database) => database.id === segments[0])) {
		return resolvePendingColumnFocus(focusId, databases);
	}

	return { type: TreeFocusState.NONE };
}

function baseCardsForEntity(
	description: string,
	items: { label: string; value: string; icon?: IconName }[],
	certification?: ComposerCertification,
): ComposerSection[] {
	return [
		{
			type: ComposerSectionKind.TEXT_CARD,
			id: 'description',
			title: '描述',
			body: description,
			editable: true,
			certification,
		},
		{
			type: ComposerSectionKind.INFO_GRID,
			id: 'information',
			title: '信息',
			items,
		},
	];
}

/**
 * The page for whichever catalog node *focusId* names, built from the tree the
 * caller already holds.
 *
 * *tagOptions* is every tag that exists, which the picker on a table's or a
 * column's page offers; the other kinds carry no tags, so an empty list is the
 * right answer for a caller that knows the focus is one of those.
 */
export function buildTreeFocusPageFormat(
	focusId: string | null,
	databases: Database[],
	tagOptions: TagChip[] = [],
	owners: Owner[] = [],
): SinglePageFormat {
	const resolvedFocus = resolveTreeNode(focusId, databases);

	if (resolvedFocus.type === TreeFocusState.LOADING) {
		const sections: ComposerSection[] = [
			{
				type: ComposerSectionKind.LOADING_PANEL,
				id: 'tree-focus-loading',
				message: '正在加载目录详情…',
			},
		];
		return {
			sections,
			header: { header: { title: '加载中…' } },
		};
	}

	if (resolvedFocus.type === TreeFocusState.NONE) {
		const sections: ComposerSection[] = [
			{
				type: ComposerSectionKind.TEXT_CARD,
				id: 'catalog-intro',
				title: '目录',
				body:
					databases.length === 0
						? '暂无可用的数据库。'
						: '在树中选择一个数据库，或从下方表格中挑选。',
			},
		];
		if (databases.length > 0) {
			sections.push({
				type: ComposerSectionKind.DATA_TABLE,
				id: 'all-databases',
				title: `数据库（${databases.length}）`,
				rowIdKey: 'id',
				columns: [
					{ key: 'name', label: '名称' },
					{ key: 'schemas', label: '模式' },
				],
				rows: databases.map((database) => ({
					id: database.id,
					name: database.name,
					schemas: String(database.num_of_schemas),
				})),
			});
		}
		return {
			sections,
			header: { header: { title: '全部数据', icon: IconName.Database } },
		};
	}

	const sections: ComposerSection[] = [];

	switch (resolvedFocus.type) {
		case DataModels.DB: {
			const { database } = resolvedFocus;
			sections.push(
				...baseCardsForEntity(database.description ?? '', [
					{ label: '模式', value: String(database.schemas.length) },
				]),
			);
			sections.push({
				type: ComposerSectionKind.DATA_TABLE,
				id: 'child-schemas',
				title: `模式（${database.schemas.length}）`,
				rowIdKey: 'id',
				columns: [
					{ key: 'name', label: '名称' },
					{ key: 'tables', label: '表' },
				],
				rows: database.schemas.map((schema) => ({
					id: schema.id,
					name: schema.schema_name,
					tables: String(schema.tables_count),
				})),
			});
			return {
				sections,
				header: {
					header: {
						title: database.name,
						icon: catalogNodeInfo[DataModels.DB].icon,
						entityId: database.id,
					},
				},
			};
		}
		case DataModels.SCHEMA: {
			const { database, schema } = resolvedFocus;
			sections.push(
				...baseCardsForEntity(schema.description ?? '', [
					{ label: '模式', value: schema.schema_name },
					{ label: '数据库', value: database.name },
					{ label: '表', value: String(schema.tables_count) },
				]),
			);
			sections.push({
				type: ComposerSectionKind.DATA_TABLE,
				id: 'child-tables',
				title: `表（${schema.tables.length}）`,
				rowIdKey: 'id',
				columns: [
					{ key: 'name', label: '名称' },
					{ key: 'columns', label: '列' },
					{
						key: 'certification',
						label: '认证',
						type: ComposerColumnType.CERTIFICATION,
					},
				],
				rows: schema.tables.map((table) => ({
					id: table.id,
					name: table.name,
					columns: String(table.columns_count),
					certification: fieldStatus(table.description_certified === true),
					owner_id: table.owner_id ?? '',
				})),
			});
			return {
				sections,
				header: {
					header: {
						title: schema.schema_name,
						icon: catalogNodeInfo[DataModels.SCHEMA].icon,
						entityId: schema.id,
					},
				},
				rightPanel: entitySidePanel({
					owner: entityOwnerSection(
						schema.owner_id,
						owners,
						OwnerPermission.catalog,
						undefined,
						'模式负责人',
					),
					tags: entityTagsSection(schema.tags, tagOptions),
				}),
			};
		}
		case DataModels.TABLE: {
			const { database, table } = resolvedFocus;
			const tableInfo = catalogNodeInfo[getTableType(table.table_type)];
			const tableTypeLabel = tableInfo.title;
			sections.push(
				...baseCardsForEntity(
					table.description ?? '',
					[
						{ label: '类型', value: tableTypeLabel, icon: tableInfo.icon },
						{ label: '模式', value: table.schema_name, icon: IconName.Schema },
						{ label: '数据库', value: table.database_name, icon: IconName.Database },
						{
							label: '列',
							value: String(table.columns_count),
							icon: IconName.Column,
						},
					],
					{
						certified: table.description_certified === true,
						entity: { label: '表', icon: IconName.Table },
					},
				),
			);
			sections.push({
				type: ComposerSectionKind.DATA_TABLE,
				id: 'child-columns',
				title: `列（${table.columns.length}）`,
				rowIdKey: 'id',
				columns: [
					{
						key: 'data_type',
						label: '类型',
						type: ComposerColumnType.DATA_TYPE,
					},
					{ key: 'name', label: '名称' },
					{
						key: 'certification',
						label: '认证',
						type: ComposerColumnType.CERTIFICATION,
					},
					{ key: 'tags', label: '标签', type: ComposerColumnType.TAGS },
				],
				rows: table.columns.map((column) => ({
					id: column.id,
					name: column.column_name,
					data_type: column.data_type?.trim() ? column.data_type : '—',
					certification: fieldStatus(column.description_certified === true),
					tags: (column.tags ?? []).map((tag) => tag.name),
				})),
			});
			return {
				sections,
				header: {
					header: {
						title: table.name,
						icon: tableInfo.icon,
						entityId: table.id,
						status: fieldStatus(table.description_certified === true),
					},
				},
				rightPanel: entitySidePanel({
					owner: entityOwnerSection(
						table.owner_id,
						owners,
						OwnerPermission.catalog,
						undefined,
						'表负责人',
					),
					tags: entityTagsSection(table.tags, tagOptions),
					exploration: {
						tableId: table.id,
						databaseId: database.id,
						tableName: table.name,
						tableType: table.table_type,
					},
				}),
			};
		}
		case DataModels.COLUMN: {
			const { column, database, table } = resolvedFocus;
			const samplesEditable = sampleValuesEditable(column.data_type);
			sections.push(
				{
					type: ComposerSectionKind.TEXT_CARD,
					id: 'description',
					title: '描述',
					body: column.description ?? '',
					editable: true,
					certification: {
						certified: column.description_certified === true,
						entity: { label: '列', icon: IconName.Column },
					},
				},
				{
					type: ComposerSectionKind.TAG_LIST,
					id: 'sample_values',
					title: '示例值',
					values: Array.isArray(column.sample_values) ? column.sample_values : [],
					editable: samplesEditable,
					hint: samplesEditable ? undefined : sampleValuesReadOnlyHint(column.data_type),
				},
				{
					type: ComposerSectionKind.INFO_GRID,
					id: 'information',
					title: '信息',
					items: [
						{ label: '列', value: column.column_name, icon: IconName.Column },
						{
							label: '数据类型',
							value: column.data_type?.trim() ? column.data_type : '—',
							icon: IconName.Info,
						},
						{ label: '表', value: column.table_name, icon: IconName.Table },
						{
							label: '位置',
							value: String(column.ordinal_position),
							icon: IconName.Description,
						},
					],
				},
			);
			return {
				sections,
				header: {
					header: {
						title: column.column_name,
						icon: catalogNodeInfo[DataModels.COLUMN].icon,
						entityId: column.id,
						status: fieldStatus(column.description_certified === true),
					},
				},
				rightPanel: entitySidePanel({
					owner: entityOwnerSection(
						table.owner_id,
						owners,
						OwnerPermission.catalog,
						false,
						'表负责人',
					),
					tags: entityTagsSection(column.tags, tagOptions),
					// Exploration draws a column through its table, so the card opens that table.
					exploration: {
						tableId: table.id,
						databaseId: database.id,
						tableName: table.name,
						tableType: table.table_type,
					},
				}),
			};
		}
	}
}
