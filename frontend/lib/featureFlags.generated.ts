// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// GENERATED FILE - DO NOT EDIT.
// Source: auto_ontology/infra/feature_flags.json
// Regenerate: uv run python -m dev_tools.generate_frontend_feature_flags

export const FEATURE_FLAG_DEFAULTS = {
	data_profiling_enabled: true,
	columns_sample_values_enabled: true,
	distinct_value_probing_enabled: true,
	description_sample_values_enabled: false,
	description_generation_enabled: true,
	date_time_format_detection_enabled: true,
	pii_detection_enabled: false,
	table_sql_attributes_enabled: false,
	sql_attributes_from_history_enabled: true,
	junction_tables_enabled: true,
	bridge_tables_enabled: true,
	term_families_enabled: true,
	semantic_fk_validation_enabled: true,
	custom_analysis_enabled: true,
	semantic_compilation_enabled: false,
	visualization_enabled: true,
	kumo_prediction_enabled: false,
	conversation_verify_enabled: false,
	conversation_enabled: false,
	app_conversation_enabled: false,
	conversation_briefing_enabled: true,
	ontology_grounding_enabled: true,
};

export type FeatureFlagKey = keyof typeof FEATURE_FLAG_DEFAULTS;

export interface FeatureFlagDetails {
	name: string;
	group: string;
	category: string;
	description: string;
}

export const FEATURE_FLAG_DETAILS: Record<FeatureFlagKey, FeatureFlagDetails> = {
	data_profiling_enabled: {
		name: "\u6570\u636e\u5256\u6790",
		group: "Catalog Ingest",
		category: "Structured - population",
		description: "\u8bb0\u5f55\u6bcf\u5217\u662f\u5426\u552f\u4e00\uff0c\u53ca\u5176\u4e0d\u540c\u503c\u6bd4\u4f8b\u3002",
	},
	columns_sample_values_enabled: {
		name: "\u5217\u793a\u4f8b\u503c",
		group: "Catalog Ingest",
		category: "Structured - population",
		description: "\u91c7\u96c6\u6bcf\u5217\u7684\u793a\u4f8b\u503c\uff0c\u7528\u4e8e\u63cf\u8ff0\u751f\u6210\u548c\u7c7b\u679a\u4e3e\u5b57\u6bb5\u3002",
	},
	distinct_value_probing_enabled: {
		name: "\u5217\u53bb\u91cd\u793a\u4f8b\u503c",
		group: "Catalog Ingest",
		category: "Structured - population",
		description: "\u91c7\u96c6\u6bcf\u5217\u7684\u4e0d\u540c\u503c\u96c6\u5408\uff0c\u7528\u4e8e\u68c0\u6d4b\u7c7b\u679a\u4e3e\u5b57\u6bb5\u3002",
	},
	description_sample_values_enabled: {
		name: "\u4ece\u63cf\u8ff0\u63d0\u53d6\u793a\u4f8b\u503c",
		group: "Catalog Ingest",
		category: "Structured - population",
		description: "\u4ece\u6bcf\u5217\u7684\u63cf\u8ff0\u4e2d\u63d0\u53d6\u793a\u4f8b\u503c\uff08\u5982\u300c\u53ef\u80fd\u503c\uff1a\u2026\u300d\u300c\u793a\u4f8b\uff1a\u2026\u300d\uff09\u5e76\u5c06\u5176\u79fb\u51fa\u63cf\u8ff0\u3002\u4e0d\u518d\u4ece\u6570\u4ed3\u91c7\u96c6\u793a\u4f8b\u503c\uff0c\u4e14\u8df3\u8fc7\u4e0d\u540c\u503c\u63a2\u6d4b\u4e0e\u952e\u503c\u63a2\u6d4b\u3002\u300c\u6570\u636e\u5256\u6790\u300d\u548c\u300c\u65e5\u671f\u65f6\u95f4\u5b57\u6bb5 - \u65e5\u671f\u683c\u5f0f\u300d\u4ecd\u53ef\u80fd\u8bfb\u53d6\u6709\u9650\u884c\u6837\u672c\u3002\u5373\u4f7f\u5df2\u8ba4\u8bc1\u4e5f\u4f1a\u7f16\u8f91\u63cf\u8ff0\uff0c\u56e0\u6b64\u4ec5\u7528\u4e8e\u65e0\u4eba\u624b\u5de5\u7ef4\u62a4\u7684\u6570\u636e\u5b58\u50a8\uff08\u5982\u57fa\u51c6\u6570\u636e\u96c6\uff09\u3002",
	},
	description_generation_enabled: {
		name: "\u63cf\u8ff0\u751f\u6210",
		group: "Catalog Ingest",
		category: "Structured - population",
		description: "\u7531 LLM \u4e3a\u8868\u548c\u5217\u64b0\u5199\u63cf\u8ff0\u3002",
	},
	date_time_format_detection_enabled: {
		name: "\u65e5\u671f\u65f6\u95f4\u5b57\u6bb5 - \u65e5\u671f\u683c\u5f0f",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u68c0\u6d4b\u65e5\u671f/\u65f6\u95f4\u5217\u5e76\u63a8\u65ad\u5176\u5b58\u50a8\u683c\u5f0f\u3002",
	},
	pii_detection_enabled: {
		name: "PII \u68c0\u6d4b",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u4ee5\u89c4\u5219\u4f18\u5148\u5c06\u5217\u5206\u7c7b\u4e3a PII\uff0cLLM \u4f5c\u4e3a\u515c\u5e95\u3002",
	},
	table_sql_attributes_enabled: {
		name: "SQL \u5c5e\u6027 - \u8868\u805a\u5408",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u5c06\u8868\u5b57\u6bb5\u516c\u5f0f\u5f52\u5e76\u4e3a\u672c\u4f53\u5c42\u7ea7\u7684\u901a\u7528\u805a\u5408\u3002",
	},
	sql_attributes_from_history_enabled: {
		name: "\u57fa\u4e8e SQL \u5386\u53f2\u751f\u6210 SQL \u5c5e\u6027",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u4ece\u7528\u6237\u7684 SQL \u5386\u53f2\u6784\u5efa SQL \u5c5e\u6027\u3002",
	},
	junction_tables_enabled: {
		name: "\u8054\u7ed3\u8868\u8bc6\u522b",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u68c0\u6d4b\u591a\u5bf9\u591a\u8054\u7ed3\u8868\u3002",
	},
	bridge_tables_enabled: {
		name: "\u6865\u63a5\u8868\u751f\u6210 SQL \u5c5e\u6027",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u4e3a\u542b\u4e24\u4e2a\u5916\u952e\u5217\u7684\u8868\u6784\u5efa SQL \u5c5e\u6027\u3002",
	},
	term_families_enabled: {
		name: "\u672f\u8bed\u65cf",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u6309\u5171\u540c\u7ed3\u6784\u5bf9\u672f\u8bed\u5206\u7ec4\u3002",
	},
	semantic_fk_validation_enabled: {
		name: "\u8bed\u4e49\u5916\u952e\u5173\u7cfb\u6821\u9a8c",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u67e5\u8be2\u6570\u4ed3\u4ee5\u786e\u8ba4\u63a8\u65ad\u7684\u5916\u952e\uff1a\u5728\u5b58\u50a8\u63a8\u65ad\u5916\u952e\u524d\uff0c\u5bf9\u952e\u5217\u505a\u53d6\u503c\u63a2\u6d4b\u5e76\u6267\u884c\u4e00\u6b21\u8fde\u63a5\u68c0\u67e5\u3002",
	},
	custom_analysis_enabled: {
		name: "\u81ea\u5b9a\u4e49\u5206\u6790",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u8de8\u8868\u7684 SQL \u7247\u6bb5\u3002",
	},
	semantic_compilation_enabled: {
		name: "\u8bed\u4e49\u7f16\u8bd1",
		group: "Semantic Layer",
		category: "Structured - population",
		description: "\u662f\u5426\u8fd0\u884c\u8bed\u4e49\u7f16\u8bd1\u7684\u603b\u5f00\u5173\u3002",
	},
	visualization_enabled: {
		name: "\u67e5\u8be2\u7ed3\u679c\u53ef\u89c6\u5316",
		group: "Retrieval",
		category: "Structured - Retrieval",
		description: "SQL \u7ed3\u679c\u7684\u56fe\u5f62\u3001\u6307\u6807\u548c\u8868\u683c\u89c6\u56fe\u3002",
	},
	kumo_prediction_enabled: {
		name: "Kumo \u9884\u6d4b",
		group: "Retrieval",
		category: "Structured - Retrieval",
		description: "\u901a\u8fc7 KumoRFM \u56de\u7b54\u9884\u6d4b\u6027\u95ee\u9898\u3002",
	},
	conversation_verify_enabled: {
		name: "\u6821\u9a8c\u5bf9\u8bdd\u8bb0\u5fc6",
		group: "Retrieval",
		category: "Conversations - population",
		description: "\u5c06\u57fa\u4e8e\u5386\u53f2\u5bf9\u8bdd\u6784\u5efa\u7684\u8bb0\u5fc6\u4e0e\u539f\u59cb\u8f6e\u6b21\u8fdb\u884c\u4e8c\u6b21\u6838\u5bf9\u3002\u6784\u5efa\u66f4\u6162\u3002",
	},
	conversation_enabled: {
		name: "\u5bf9\u8bdd\u8bb0\u5fc6",
		group: "Retrieval",
		category: "Conversations - retrieval",
		description: "\u5141\u8bb8\u804a\u5929\u4ee3\u7406\u57fa\u4e8e\u5bf9\u8bdd\u8bb0\u5fc6\u56de\u7b54\uff1a\u4ec5\u4f7f\u7528\u63d0\u95ee\u7528\u6237\u81ea\u5df1\u7559\u5b58\u7684\u5e94\u7528\u5bf9\u8bdd\u53ca\u5176\u4e0a\u4f20\u7684\u8f6c\u5f55\uff0c\u7edd\u4e0d\u4f7f\u7528\u5176\u4ed6\u7528\u6237\u7684\u3002",
	},
	app_conversation_enabled: {
		name: "\u4ece\u5e94\u7528\u5bf9\u8bdd\u5b66\u4e60",
		group: "Retrieval",
		category: "Conversations - population",
		description: "\u5f53\u67d0\u6b21\u5bf9\u8bdd 30 \u5206\u949f\u6ca1\u6709\u65b0\u56de\u7b54\u540e\uff0c\u5c06\u5176\u8f6c\u5316\u4e3a\u6240\u5c5e\u6570\u636e\u5e93\u7684\u5bf9\u8bdd\u8bb0\u5fc6\u3002\u6bcf\u6b21\u5bf9\u8bdd\u4ec5\u5bf9\u5176\u672c\u4eba\u53ef\u53ec\u56de\uff1a\u4e00\u4e2a\u7528\u6237\u7684\u95ee\u9898\u3001\u56de\u7b54\u548c SQL \u7edd\u4e0d\u4f1a\u5c55\u793a\u7ed9\u5176\u4ed6\u7528\u6237\u3002\u5220\u9664\u5bf9\u8bdd\u5373\u5220\u9664\u5176\u8bb0\u5fc6\u3002",
	},
	conversation_briefing_enabled: {
		name: "\u5bf9\u8bdd\u6982\u89c8",
		group: "Retrieval",
		category: "Conversations - retrieval",
		description: "\u5728\u6784\u5efa\u5386\u53f2\u5bf9\u8bdd\u8bb0\u5fc6\u65f6\u4e3a\u5176\u64b0\u5199\u5e26\u65e5\u671f\u7684\u7b14\u8bb0\uff0c\u5e76\u5141\u8bb8\u4ee3\u7406\u5728\u68c0\u7d22\u524d\u5148\u5217\u51fa\u5176\u4e3b\u9898\u3001\u5927\u7eb2\u548c\u7b14\u8bb0\u3002",
	},
	ontology_grounding_enabled: {
		name: "\u672c\u4f53\u63a5\u5730\u68c0\u7d22",
		group: "Retrieval",
		category: "Structured - Retrieval",
		description: "\u68c0\u7d22\u65f6\u5411\u4ee3\u7406\u63d0\u4f9b\u672f\u8bed\u3001\u5217\u5c5e\u6027\u3001\u8ba4\u8bc1\u5b9a\u4e49\u4e0e\u81ea\u5b9a\u4e49\u5206\u6790\u7b49\u8bed\u4e49\u5c42\u5185\u5bb9\u3002\u5173\u95ed\u540e\u4ee3\u7406\u53ea\u80fd\u68c0\u7d22\u7269\u7406\u8868\u4e0e\u5217\uff0c\u7528\u4e8e\u8bc4\u6d4b\u7684 schema-only \u5bf9\u7167\u81c2\u3002",
	},
};
