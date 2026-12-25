// SPDX-FileCopyrightText: Copyright (c) 2024-2026, NVIDIA CORPORATION & AFFILIATES.
// All rights reserved.
// SPDX-License-Identifier: Apache-2.0

'use client';

import { SettingsSection } from '@/components/settings/SettingsSection';
import { StickyPageHeader } from '@/common/StickyPageHeader';
import { Text } from '@/common/Text';
import { TextVariant } from '@/enums/text';
import { useEffect, useState } from 'react';
import { datasources } from '@/api/datasources';
import { modelInterchangeApi } from '@/api/modelInterchange';
import { Button } from '@/common/Button';
import { Checkbox } from '@/common/Checkbox';
import { Radio } from '@/common/Radio';
import { FileUpload } from '@/common/FileUpload';
import { Icon, IconName } from '@/common/icons';
import { ConfirmModal } from '@/common/modal';
import { Spinner } from '@/common/Spinner';
import { SkeletonRows } from '@/common/Skeleton';
import { Toast } from '@/common/Toast';
import { Toggle } from '@/common/Toggle';
import { ButtonTheme, Size } from '@/enums/button';
import { ModelFormat } from '@/enums/modelInterchange';
import { ToastVariant } from '@/enums/toast';
import { useSmoothProgress } from '@/lib/useSmoothProgress';
import type { Database } from '@/types/datasources';
import type { ImportEntityCounts, ImportSummary } from '@/types/modelInterchange';

const FORMAT_LABEL: Record<ModelFormat, string> = {
	[ModelFormat.AUTO_ONTOLOGY]: '原生 Auto Ontology',
	[ModelFormat.OSSIE]: 'Apache Ossie',
};

const EXPORT_FILENAME: Record<ModelFormat, string> = {
	[ModelFormat.AUTO_ONTOLOGY]: 'auto-ontology-model.yaml',
	[ModelFormat.OSSIE]: 'ossie-model.yaml',
};

// The Ossie semantic model, ontology and mapping, which are separate documents.
const OSSIE_WITH_ONTOLOGY_FILENAME = 'ossie-model.zip';

const FORMAT_OPTIONS: { value: ModelFormat; description: string }[] = [
	{
		value: ModelFormat.AUTO_ONTOLOGY,
		description:
			'Auto Ontology 存储的全部内容，包括 Ossie 无法命名的目录对象。',
	},
	{
		value: ModelFormat.OSSIE,
		description: 'Open Semantic Interchange 模型，可移植到其他 Ossie 工具。',
	},
];

const downloadBlob = (blob: Blob, filename: string) => {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
};

const createdCountEntries = (counts: ImportEntityCounts): [string, number][] =>
	Object.entries(counts).filter(([, value]) => value > 0);

const importSummaryText = (summary: ImportSummary): string => {
	const parts = [`已按 ${FORMAT_LABEL[summary.format]} 读取`];
	for (const [key, value] of createdCountEntries(summary.created)) {
		parts.push(`已创建 ${value} 个 ${key.replace(/_/g, ' ')}`);
	}
	if (summary.embeddings) {
		parts.push(
			summary.embeddings.skipped
				? '已跳过嵌入生成（未配置 embed API 密钥）'
				: `已嵌入 ${summary.embeddings.data_rows} 行数据和 ${summary.embeddings.semantic_rows} 行语义数据`,
		);
	}
	return parts.join('；');
};

const isYamlFile = (file: File): boolean => /\.ya?ml$/i.test(file.name);

const validateYamlFile = (file: File): string | null =>
	isYamlFile(file) ? null : '请选择 .yaml 或 .yml 文件。';

export const ImportExportView = () => {
	const [databases, setDatabases] = useState<Database[]>([]);
	const [databasesLoading, setDatabasesLoading] = useState(true);
	const [databasesError, setDatabasesError] = useState<string | null>(null);
	const [selectedDbIds, setSelectedDbIds] = useState<Set<string>>(new Set());

	const [exportFormat, setExportFormat] = useState<ModelFormat>(ModelFormat.AUTO_ONTOLOGY);
	const [includeOntology, setIncludeOntology] = useState(true);
	const [exporting, setExporting] = useState(false);
	const [exportError, setExportError] = useState<string | null>(null);
	const [exportMessage, setExportMessage] = useState<string | null>(null);
	const exportProgress = useSmoothProgress();

	const [importFile, setImportFile] = useState<File | null>(null);
	const [replace, setReplace] = useState(true);
	const [embed, setEmbed] = useState(true);
	const [confirmImportOpen, setConfirmImportOpen] = useState(false);
	const [importing, setImporting] = useState(false);
	const [importError, setImportError] = useState<string | null>(null);
	const [importMessage, setImportMessage] = useState<string | null>(null);
	const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);

	useEffect(() => {
		let active = true;
		void (async () => {
			setDatabasesLoading(true);
			const res = await datasources.getDBs();
			if (!active) return;
			if (res.error) {
				setDatabasesError(res.message ?? '加载数据库失败。');
				setDatabases([]);
			} else {
				const data = res.data ?? [];
				setDatabasesError(null);
				setDatabases(data);
				// Default to exporting everything.
				setSelectedDbIds(new Set(data.map((db) => db.id)));
			}
			setDatabasesLoading(false);
		})();
		return () => {
			active = false;
		};
	}, []);

	const allSelected = databases.length > 0 && selectedDbIds.size === databases.length;

	const toggleSelectAll = () => {
		setSelectedDbIds(allSelected ? new Set() : new Set(databases.map((db) => db.id)));
	};

	const toggleDatabase = (id: string) => {
		setSelectedDbIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});
	};

	const handleExport = async () => {
		if (selectedDbIds.size === 0 || exporting) return;
		const withOntology = exportFormat === ModelFormat.OSSIE && includeOntology;
		setExporting(true);
		setExportError(null);
		// The YAML arrives in one response, so this eases toward 90% while we
		// wait, then `complete()` snaps to 100% when the file is ready.
		exportProgress.start({
			tauMs:
				2200 + selectedDbIds.size * 450 + (exportFormat === ModelFormat.OSSIE ? 1200 : 0),
		});
		try {
			const res = await modelInterchangeApi.exportModel(
				Array.from(selectedDbIds),
				exportFormat,
				withOntology,
			);
			if (res.error) {
				exportProgress.fail();
				setExportError(res.message ?? '导出模型失败。');
				return;
			}
			await exportProgress.complete();
			downloadBlob(
				res.blob,
				withOntology ? OSSIE_WITH_ONTOLOGY_FILENAME : EXPORT_FILENAME[exportFormat],
			);
			setImportMessage(null);
			setExportMessage(
				withOntology
					? `模型已按 ${FORMAT_LABEL[exportFormat]} 格式导出，包含其本体和映射。`
					: `模型已按 ${FORMAT_LABEL[exportFormat]} 格式导出。`,
			);
		} catch {
			exportProgress.fail();
			setExportError('导出模型失败。');
		} finally {
			setExporting(false);
		}
	};

	const handleImportFileChange = (file: File | null) => {
		setImportFile(file);
		setImportError(null);
		setImportSummary(null);
	};

	const handleRequestImport = () => {
		if (!importFile || importing) return;
		setImportError(null);
		setConfirmImportOpen(true);
	};

	const handleCancelImport = () => {
		if (importing) return;
		setConfirmImportOpen(false);
	};

	const handleConfirmImport = async () => {
		if (!importFile) return;
		setImporting(true);
		setImportError(null);
		const res = await modelInterchangeApi.importModel(importFile, { replace, embed });
		setImporting(false);

		if (res.error) {
			setImportError(res.message ?? '导入模型失败。');
			return;
		}

		setImportSummary(res.summary);
		// One success toast at a time, so a new one never sits under an old one.
		setExportMessage(null);
		setImportMessage(importSummaryText(res.summary));
		setConfirmImportOpen(false);
		setImportFile(null);
	};

	return (
		<main className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-surface-system p-10">
			<StickyPageHeader contentClassName="max-w-[900px]">
				<div className="flex items-center gap-2">
					<Icon name={IconName.Upload} className="h-6 w-6 shrink-0 text-body" />
					<Text as="h1" variant={TextVariant.PageTitle}>
						导入 / 导出
					</Text>
				</div>
			</StickyPageHeader>

			<div className="mx-auto flex w-full max-w-[900px] flex-col gap-5">
				<SettingsSection
					title="导出模型"
					bodyClassName="flex flex-col gap-3"
					hint="将所选数据库的目录和语义层下载为 YAML 文件；包含 Ossie 本体时则打包为 .zip 文件。"
				>
					<fieldset>
						<legend className="text-sm font-semibold text-body">选择格式</legend>
						<div className="mt-3 flex flex-col gap-3">
							{FORMAT_OPTIONS.map(({ value, description }) => (
								<label
									key={value}
									className="flex cursor-pointer items-center gap-3 rounded-lg border border-divider bg-surface-default px-4 py-3"
								>
									<Radio
										name="export-format"
										value={value}
										checked={exportFormat === value}
										onChange={() => setExportFormat(value)}
									/>
									<span className="flex flex-col gap-0.5">
										<span className="block text-sm font-semibold text-body">
											{FORMAT_LABEL[value]}
										</span>
										<span className="block text-xs/[18px] text-secondary">
											{description}
										</span>
									</span>
								</label>
							))}
						</div>
					</fieldset>

					{exportFormat === ModelFormat.OSSIE ? (
						<div className="flex items-center justify-between gap-4 rounded-lg border border-divider bg-surface-default px-4 py-3">
							<div className="flex flex-col gap-0.5">
								<span className="text-sm font-semibold text-body">
									包含本体和映射
								</span>
								<span className="text-xs/[18px] text-secondary">
									同时将术语导出为 Ossie 本体，并附带其与语义模型的映射，打包为包含三个文件的 .zip。
								</span>
							</div>
							<Toggle
								checked={includeOntology}
								aria-label="包含本体和映射"
								onChange={setIncludeOntology}
							/>
						</div>
					) : null}

					<div className="-mb-2 flex items-center">
						<p className="text-sm font-semibold text-body">选择数据</p>
						{databases.length > 0 ? (
							<button
								type="button"
								onClick={toggleSelectAll}
								className="cursor-pointer p-2 text-sm text-link transition-colors hover:text-link-hover"
							>
								{allSelected ? '取消全选' : '全选'}
							</button>
						) : null}
					</div>

					{databasesLoading ? (
						<div>
							<SkeletonRows rows={3} />
						</div>
					) : databasesError ? (
						<p className="text-sm text-error-text">{databasesError}</p>
					) : databases.length === 0 ? (
						<p className="text-sm text-secondary">未找到数据库。</p>
					) : (
						<div className="flex max-h-72 flex-col gap-3 overflow-y-auto">
							{databases.map((db) => (
								<label
									key={db.id}
									className="flex cursor-pointer items-center gap-3 rounded-lg border border-divider bg-surface-default px-4 py-3"
								>
									<Checkbox
										checked={selectedDbIds.has(db.id)}
										onChange={() => toggleDatabase(db.id)}
										aria-label={db.name}
									/>
									<span className="flex flex-col gap-0.5">
										<span className="block text-sm font-semibold text-body">
											{db.name}
										</span>
										<span className="block text-xs/[18px] text-secondary">
											{db.description ||
												`${db.num_of_schemas} 个 Schema`}
										</span>
									</span>
								</label>
							))}
						</div>
					)}

					{exportError ? <p className="text-sm text-error-text">{exportError}</p> : null}

					<div className="flex items-center justify-end gap-3">
						{exporting ? (
							<span
								role="status"
								aria-label={`正在导出模型，${Math.round(exportProgress.value)}%`}
								className="flex items-center gap-2"
							>
								<Spinner aria-hidden />
								<Text
									variant={TextVariant.Body}
									text={`加载中 ${Math.round(exportProgress.value)}%`}
								/>
							</span>
						) : null}
						<Button
							theme={ButtonTheme.Primary}
							size={Size.REGULAR}
							type="button"
							onClick={() => {
								void handleExport();
							}}
							disabled={selectedDbIds.size === 0 || exporting || databasesLoading}
							iconPosition="left"
						>
							<Icon name={IconName.Download} className="h-6 w-6" />
							导出
						</Button>
					</div>
				</SettingsSection>

				<SettingsSection
					title="导入模型"
					bodyClassName="flex flex-col gap-3"
					hint="上传原生 Auto Ontology 或 Apache Ossie 模型的 YAML 文件，将其写入目录和语义层。格式将根据文件自动检测。"
				>
					<FileUpload
						value={importFile}
						uploading={importing}
						onChange={handleImportFileChange}
						error={confirmImportOpen ? null : importError}
						success={importSummary && !importFile ? '文件上传成功' : null}
						onError={setImportError}
						validate={validateYamlFile}
						accept=".yaml,.yml"
						description="YAML 文件（.yaml、.yml）"
						aria-label="上传 Auto Ontology 或 Apache Ossie 模型 YAML 文件"
					/>

					<div className="flex items-center justify-between gap-4 rounded-lg border border-divider bg-surface-default px-4 py-3">
						<div className="flex flex-col gap-0.5">
							<span className="text-sm font-semibold text-body">
								替换现有数据
							</span>
							<span className="text-xs/[18px] text-secondary">
								删除所导入数据库中不包含在此文件内的语义层数据。
							</span>
						</div>
						<Toggle
							checked={replace}
							aria-label="替换现有数据"
							onChange={setReplace}
						/>
					</div>

					<div className="flex items-center justify-between gap-4 rounded-lg border border-divider bg-surface-default px-4 py-3">
						<div className="flex flex-col gap-0.5">
							<span className="text-sm font-semibold text-body">
								重新生成嵌入
							</span>
							<span className="text-xs/[18px] text-secondary">
								为新建节点生成嵌入，并将其写入向量数据库。
							</span>
						</div>
						<Toggle
							checked={embed}
							aria-label="重新生成嵌入"
							onChange={setEmbed}
						/>
					</div>

					<div className="flex justify-end">
						<Button
							theme={ButtonTheme.Primary}
							size={Size.REGULAR}
							type="button"
							onClick={handleRequestImport}
							disabled={!importFile || importing}
							iconPosition="left"
						>
							<Icon name={IconName.Upload} className="h-6 w-6" />
							导入
						</Button>
					</div>
				</SettingsSection>
			</div>

			<ConfirmModal
				open={confirmImportOpen}
				title="导入模型"
				message={
					<>
						此操作将把 <strong>{importFile?.name}</strong> 写入目录和语义层。
						{replace ? (
							<>
								{' '}
								由于已开启<strong>替换现有数据</strong>，所导入数据库中不包含在此文件内的语义层数据将被删除。此操作无法撤销。
							</>
						) : null}
					</>
				}
				confirmLabel="导入"
				tone="default"
				icon={IconName.Upload}
				onConfirm={handleConfirmImport}
				onCancel={handleCancelImport}
				confirming={importing}
				error={importError}
			/>

			<Toast
				open={importMessage !== null}
				title={`模型已按 ${importSummary ? FORMAT_LABEL[importSummary.format] : ''} 格式成功导入：`}
				message={importMessage ?? ''}
				variant={ToastVariant.Success}
				onClose={() => setImportMessage(null)}
			/>

			<Toast
				open={exportMessage !== null}
				message={exportMessage ?? ''}
				variant={ToastVariant.Success}
				onClose={() => setExportMessage(null)}
			/>
		</main>
	);
};
