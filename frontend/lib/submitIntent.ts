// SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

/**
 * Label fallbacks for submit-button icons. Callers should prefer passing an
 * explicit `icon`; these helpers exist so the label vocabulary (English and
 * Simplified Chinese) lives in one place, and no component sniffs localized
 * strings inline. A label reword only ever touches this file.
 */

const SAVE_RE = /^(Save|保存)/;
const CREATE_RE = /^(Creat|Add|Invit|创建|新建|添加|邀请)/;

/** A submit that persists edits ("Save", "保存"), which draws the save icon. */
export const isSaveLabel = (label: string): boolean => SAVE_RE.test(label);

/** A submit that makes something ("Create", "Add", "Invite", "创建"…), which draws the item's icon. */
export const isCreateLabel = (label: string): boolean => CREATE_RE.test(label);
