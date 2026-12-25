// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import { ConversationUploadStatus } from '@/enums/conversationUploads';
import type { ConversationUpload } from '@/types/conversationUploads';

export type FileSortField = 'name' | 'status' | 'size' | 'uploadedBy' | 'uploadedAt';

/** What an upload's uploader renders as; no account reads as the rest of the app's authors do. */
export const uploaderName = (upload: ConversationUpload): string =>
	upload.uploaded_by_user?.name || upload.uploaded_by_user?.email || '自动生成';

/** Its turns are in, so its graph can be built again: a ready one, or one whose build failed. */
export const canRebuild = (upload: ConversationUpload): boolean =>
	upload.turns > 0 &&
	(upload.status === ConversationUploadStatus.Ready ||
		upload.status === ConversationUploadStatus.Failed);

export const STATUS_LABEL: Record<ConversationUploadStatus, string> = {
	[ConversationUploadStatus.Ingesting]: '摄取中',
	[ConversationUploadStatus.Ingested]: '等待构建图谱',
	[ConversationUploadStatus.Building]: '正在构建图谱',
	[ConversationUploadStatus.Ready]: '就绪',
	[ConversationUploadStatus.Failed]: '失败',
	[ConversationUploadStatus.Deleting]: '删除中',
};

/** A failed build kept its turns; a failed ingest has none. A failed delete stays deleting. */
export const statusLabel = (upload: ConversationUpload): string => {
	if (upload.status === ConversationUploadStatus.Deleting && upload.error) return '删除失败';
	if (upload.status !== ConversationUploadStatus.Failed) return STATUS_LABEL[upload.status];
	return upload.turns > 0 ? '图谱构建失败' : '摄取失败';
};

export const formatFileSize = (bytes: number): string => {
	if (bytes < 1024) return `${bytes} B`;
	const units = ['KB', 'MB', 'GB'];
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
};
