import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/browser';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type { DataImport, UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import { apiPost } from '../lib/apiClient';
import {
  DATASET_SCHEMAS,
  recommendMappings,
  sanitizeCsvCell,
  validateAndTransformImportRows,
  type TargetDataset,
} from '../lib/importValidator';
import {
  commitImportedRecords,
  makeId,
  rollbackImportBatch,
  saveWorkspaceDocument,
  writeAuditLog,
} from '../lib/workspaceService';
import { emitWorkspaceEvent } from '../lib/eventBusService';

const MAX_TABULAR_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_IMPORT_ROWS = 5000;
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Unable to read PDF file content.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Failed to read PDF file.'));
    reader.readAsDataURL(file);
  });
}



interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

export function DataCenterPage({ workspace, user, role, dataset, onRefresh }: Props) {
  const canWrite = role === 'ADMIN' || role === 'OWNER' || role === 'ANALYST';

  const [tab, setTab] = useState<'tabular' | 'pdf' | 'history'>('tabular');
  const [targetDataset, setTargetDataset] = useState<TargetDataset>('sales');
  const [fileName, setFileName] = useState('');
  const [fileType, setFileType] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'overwrite_confirmed'>('skip');
  const [confirmImportChecked, setConfirmImportChecked] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importReport, setImportReport] = useState<{
    importId: string;
    imported: number;
    duplicates: number;
    failed: number;
    errors: string[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // PDF Invoice Extraction State
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfFileName, setPdfFileName] = useState('');
  const [extractedInvoice, setExtractedInvoice] = useState<{
    invoiceNumber: string;
    type: 'RECEIVABLE' | 'PAYABLE';
    counterparty: string;
    issueDate: string;
    dueDate: string;
    amount: number;
    paidAmount: number;
    status: 'PAID' | 'OPEN' | 'OVERDUE' | 'PARTIAL';
    confidenceNote: string;
  } | null>(null);
  const [savingPdfInvoice, setSavingPdfInvoice] = useState(false);
  const [pdfSuccess, setPdfSuccess] = useState<string | null>(null);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setImportReport(null);
    setConfirmImportChecked(false);
    setFileName(file.name);

    try {
      if (file.size > MAX_TABULAR_BYTES) {
        throw new Error('File exceeds the 5 MB tabular upload limit.');
      }
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      if (ext === 'csv') {
        setFileType('CSV');
        const text = await file.text();
        const parsed = Papa.parse<Record<string, unknown>>(text, {
          header: true,
          skipEmptyLines: true,
        });
        if (parsed.data.length > MAX_IMPORT_ROWS) {
          throw new Error(`CSV contains ${parsed.data.length} rows, exceeding the ${MAX_IMPORT_ROWS}-row per-batch safety limit.`);
        }
        const cols = parsed.meta.fields || [];
        setHeaders(cols);
        setRawRows(parsed.data);
        setMappings(recommendMappings(cols, targetDataset));
      } else if (ext === 'xlsx') {
        setFileType('EXCEL');
        const sheetRows = await readSheet(file);
        if (sheetRows.length < 2) {
          throw new Error('Excel sheet must contain a header row and at least one data row.');
        }
        if (sheetRows.length - 1 > MAX_IMPORT_ROWS) {
          throw new Error(`Workbook contains ${sheetRows.length - 1} rows, exceeding the ${MAX_IMPORT_ROWS}-row per-batch safety limit.`);
        }
        const headerRow = sheetRows[0].map((cell, i) => {
          const val = String(cell ?? '').trim();
          return val || `Column_${i + 1}`;
        });
        const rows = sheetRows.slice(1).map((r) => {
          const obj: Record<string, unknown> = {};
          headerRow.forEach((col, i) => {
            const cell = r[i];
            obj[col] = cell instanceof Date ? cell.toISOString().slice(0, 10) : (cell ?? '');
          });
          return obj;
        });
        setHeaders(headerRow);
        setRawRows(rows);
        setMappings(recommendMappings(headerRow, targetDataset));
      } else if (ext === 'xls') {
        throw new Error('Legacy binary .xls files are not supported for security reasons. Please save as .xlsx or .csv.');
      } else {
        throw new Error('Unsupported file format. Please upload .csv or .xlsx.');
      }
    } catch (err) {
      setHeaders([]);
      setRawRows([]);
      setError(err instanceof Error ? err.message : 'Unable to parse file.');
    }
  };

  const handleDatasetChange = (next: TargetDataset) => {
    setTargetDataset(next);
    setConfirmImportChecked(false);
    if (headers.length > 0) {
      setMappings(recommendMappings(headers, next));
    }
  };

  // Live validation & duplicate detection across all 8 target datasets
  const validationPreview = useMemo(() => {
    return validateAndTransformImportRows(rawRows, mappings, targetDataset, dataset, duplicatePolicy);
  }, [rawRows, mappings, targetDataset, dataset, duplicatePolicy]);

  const handleConfirmImport = async () => {
    if (!canWrite) {
      setError('Your role does not permit importing business datasets.');
      return;
    }
    if (!confirmImportChecked) {
      setError('Please confirm validation preview before committing records.');
      return;
    }
    if (validationPreview.valid.length === 0) {
      setError('No valid records ready to import.');
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const summary = `Imported ${validationPreview.valid.length} rows, skipped ${validationPreview.duplicates} duplicates, ${validationPreview.errors.length} validation errors.`;
      const importId = await commitImportedRecords(
        workspace,
        user,
        targetDataset,
        fileName,
        fileType,
        validationPreview.valid,
        validationPreview.duplicates,
        validationPreview.errors.length,
        summary,
      );
      setImportReport({
        importId,
        imported: validationPreview.valid.length,
        duplicates: validationPreview.duplicates,
        failed: validationPreview.errors.length,
        errors: validationPreview.errors.slice(0, 10),
      });
      const eventType =
        targetDataset === 'sales'
          ? 'sales.record.created'
          : targetDataset === 'inventory'
            ? 'inventory.stock.updated'
            : targetDataset === 'invoices'
              ? 'invoice.overdue.detected'
              : 'connector.sync.completed';
      void emitWorkspaceEvent({
        workspace,
        user,
        dataset,
        eventType,
        sourceEntity: targetDataset,
        sourceEntityId: importId,
        idempotencyKey: `${workspace.id}:import:${importId}`,
        payload: {
          importId,
          targetDataset,
          importedCount: validationPreview.valid.length,
          fileName,
        },
      });
      setRawRows([]);
      setHeaders([]);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleRollback = async (imp: DataImport) => {
    if (!canWrite) return;
    try {
      await rollbackImportBatch(workspace, user, imp);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed.');
    }
  };

  const downloadTemplate = (ds: TargetDataset) => {
    const schema = DATASET_SCHEMAS[ds];
    const headerRow = schema.map((f) => sanitizeCsvCell(f.key)).join(',');
    const sampleRow = schema
      .map((f) => {
        if (f.key === 'date' || f.key === 'dueDate') return '2026-12-01';
        if (f.key === 'type') return 'RECEIVABLE';
        if (f.key === 'status') return ds === 'invoices' ? 'OPEN' : 'ON_TRACK';
        if (f.key === 'paymentStatus') return 'PAID';
        if (f.type === 'number') return '100';
        if (f.type === 'boolean') return 'true';
        return `Sample_${f.key}`;
      })
      .join(',');
    const blob = new Blob([`${headerRow}\n${sampleRow}\n`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexusos_${ds}_template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setPdfSuccess(null);
    setExtractedInvoice(null);
    setPdfFileName(file.name);
    setPdfLoading(true);
    try {
      if (file.size > MAX_PDF_BYTES) {
        throw new Error('PDF exceeds the 10 MB file size limit.');
      }
      const headerBytes = new Uint8Array(await file.slice(0, 5).arrayBuffer());
      const sig = String.fromCharCode(...headerBytes);
      if (sig !== '%PDF-') {
        throw new Error('Uploaded file is not a valid PDF document (%PDF- header missing).');
      }
      const base64Data = await fileToBase64(file);
      const res = await apiPost<{
        invoiceNumber: string;
        type: 'RECEIVABLE' | 'PAYABLE';
        counterparty: string;
        issueDate?: string;
        dueDate: string;
        amount: number;
        paidAmount?: number;
        status: 'PAID' | 'OPEN' | 'OVERDUE' | 'PARTIAL';
        confidenceNote: string;
      }>('/api/ai/extract-pdf', {
        workspaceId: workspace.id,
        base64Data,
        mimeType: 'application/pdf',
        fileName: file.name,
      });

      const cleanAmt = Number.isFinite(Number(res.amount)) ? Math.max(0, Number(res.amount)) : 0;
      const cleanPaid = Number.isFinite(Number(res.paidAmount))
        ? Math.min(cleanAmt, Math.max(0, Number(res.paidAmount)))
        : 0;

      setExtractedInvoice({
        invoiceNumber: (res.invoiceNumber || `INV-${Date.now().toString().slice(-4)}`).trim().slice(0, 64),
        type: res.type === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE',
        counterparty: (res.counterparty || 'Unknown Party').trim().slice(0, 200),
        issueDate: res.issueDate || new Date().toISOString().slice(0, 10),
        dueDate: res.dueDate || new Date().toISOString().slice(0, 10),
        amount: cleanAmt,
        paidAmount: cleanPaid,
        status: ['PAID', 'OPEN', 'OVERDUE', 'PARTIAL'].includes(res.status) ? res.status : 'OPEN',
        confidenceNote: (res.confidenceNote || 'Review extracted fields carefully before saving.').slice(0, 1000),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF extraction failed.');
    } finally {
      setPdfLoading(false);
    }
  };

  const handleSaveExtractedInvoice = async () => {
    if (!extractedInvoice || !canWrite) return;
    const invNum = extractedInvoice.invoiceNumber.trim().slice(0, 64);
    const party = extractedInvoice.counterparty.trim().slice(0, 200);
    const amt = Math.max(0, Number(extractedInvoice.amount) || 0);
    const paid = Math.min(amt, Math.max(0, Number(extractedInvoice.paidAmount) || 0));
    if (!invNum || !party) {
      setError('Invoice number and counterparty are required.');
      return;
    }

    setSavingPdfInvoice(true);
    setError(null);
    try {
      const id = makeId('inv');
      await saveWorkspaceDocument(workspace, 'invoices', id, {
        invoiceNumber: invNum,
        type: extractedInvoice.type,
        counterparty: party,
        issueDate: extractedInvoice.issueDate,
        dueDate: extractedInvoice.dueDate,
        amount: amt,
        paidAmount: paid,
        status: extractedInvoice.status,
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'PDF_INVOICE_CONFIRMED',
        id,
        `Confirmed & saved PDF invoice ${invNum} from ${pdfFileName}`,
      );
      setPdfSuccess(`Invoice ${invNum} saved to workspace.`);
      void emitWorkspaceEvent({
        workspace,
        user,
        dataset,
        eventType: 'invoice.overdue.detected',
        sourceEntity: 'Invoice',
        sourceEntityId: id,
        idempotencyKey: `${workspace.id}:pdf_invoice:${id}`,
        payload: {
          invoiceNumber: invNum,
          amount: amt,
          status: extractedInvoice.status,
        },
      });
      setExtractedInvoice(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save extracted invoice.');
    } finally {
      setSavingPdfInvoice(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Data Center
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            10-step validated CSV & Excel ingestion, PDF invoice extraction, and batch rollback control.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {(
            [
              ['tabular', 'CSV / Excel Import'],
              ['pdf', 'PDF Invoice Extraction'],
              ['history', `Import History (${dataset.imports.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {tab === 'tabular' && (
        <div className="space-y-6">
          {/* Step 1-2: Upload & Target Selection */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  01. Select Target Dataset & Upload File
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Supports .csv and .xlsx files (up to 5 MB / 5,000 rows per batch). Imported records are isolated to {workspace.name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => downloadTemplate(targetDataset)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download {targetDataset} CSV Template
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Target Collection
                </label>
                <select
                  value={targetDataset}
                  onChange={(e) => handleDatasetChange(e.target.value as TargetDataset)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="sales">Sales Transactions</option>
                  <option value="expenses">Expense Records</option>
                  <option value="products">Product Catalog</option>
                  <option value="inventory">Inventory Stock Levels</option>
                  <option value="customers">Customer Records</option>
                  <option value="suppliers">Supplier Information</option>
                  <option value="invoices">Invoices (AR / AP)</option>
                  <option value="operationsTasks">Operational Processes & Tasks</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Upload CSV or Excel File
                </label>
                <label className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 cursor-pointer text-sm text-slate-600 dark:text-slate-300">
                  <Upload className="w-4 h-4 text-indigo-600" />
                  <span>{fileName ? `${fileName} (${rawRows.length} rows)` : 'Choose CSV / XLSX file...'}</span>
                  <input
                    type="file"
                    accept=".csv,.xlsx"
                    onChange={handleFileUpload}
                    className="hidden"
                    disabled={!canWrite}
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Steps 3-8: Column Mapping, Preview, Validation & Confirmation */}
          {headers.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    02. Column Mapping & Validation Preview
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Detected {fileType} · {rawRows.length} total rows · {validationPreview.valid.length} valid ·{' '}
                    {validationPreview.duplicates} duplicates · {validationPreview.errors.length} failed
                  </p>
                </div>

                <select
                  value={duplicatePolicy}
                  onChange={(e) =>
                    setDuplicatePolicy(e.target.value as 'skip' | 'overwrite_confirmed')
                  }
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="skip">Skip Duplicate Records (Recommended)</option>
                  <option value="overwrite_confirmed">Import All Including Duplicates (Confirmed)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {DATASET_SCHEMAS[targetDataset].map((field) => (
                  <div key={field.key} className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {field.label} {field.required && <span className="text-red-500">*</span>}
                    </label>
                    <select
                      value={mappings[field.key] || ''}
                      onChange={(e) =>
                        setMappings((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">-- Unmapped --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {validationPreview.errors.length > 0 && (
                <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                  <div className="font-semibold">Validation Warnings (first 5 shown):</div>
                  {validationPreview.errors.slice(0, 5).map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                </div>
              )}

              {/* Data Preview Table */}
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950">
                    <tr>
                      {DATASET_SCHEMAS[targetDataset]
                        .filter((f) => mappings[f.key])
                        .map((f) => (
                          <th key={f.key} className="px-3 py-2 text-left font-medium text-slate-600 dark:text-slate-300">
                            {f.label}
                          </th>
                        ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {validationPreview.valid.slice(0, 6).map((row, idx) => (
                      <tr key={idx}>
                        {DATASET_SCHEMAS[targetDataset]
                          .filter((f) => mappings[f.key])
                          .map((f) => (
                            <td key={f.key} className="px-3 py-2 font-mono text-slate-700 dark:text-slate-200">
                              {String(row[f.key] ?? '—')}
                            </td>
                          ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmImportChecked}
                    onChange={(e) => setConfirmImportChecked(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    I confirm the column mappings and approve saving {validationPreview.valid.length} validated records.
                  </span>
                </label>

                <button
                  type="button"
                  disabled={importing || !confirmImportChecked || validationPreview.valid.length === 0 || !canWrite}
                  onClick={handleConfirmImport}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {importing ? 'Importing Batch...' : `Commit ${validationPreview.valid.length} Records`}
                </button>
              </div>
            </div>
          )}

          {/* Step 10: Import Report */}
          {importReport && (
            <div className="bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 rounded-xl p-5 space-y-2">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-semibold text-sm">
                <CheckCircle2 className="w-5 h-5" />
                <span>Import Batch Completed ({importReport.importId})</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Saved {importReport.imported} records · {importReport.duplicates} duplicates skipped ·{' '}
                {importReport.failed} rows failed validation.
              </p>
            </div>
          )}
        </div>
      )}

      {tab === 'pdf' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              PDF Invoice Extraction (Human Confirmation Required)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload a PDF invoice. Gemini extracts structured fields for your explicit review before saving to Firestore.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-500 cursor-pointer text-sm">
            <FileText className="w-4 h-4 text-indigo-600" />
            <span>{pdfLoading ? 'Extracting fields with Gemini...' : 'Select PDF Invoice...'}</span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              onChange={handlePdfUpload}
              className="hidden"
              disabled={!canWrite || pdfLoading}
            />
          </label>

          {pdfSuccess && (
            <div className="p-3 rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-200">
              {pdfSuccess}
            </div>
          )}

          {extractedInvoice && (
            <div className="space-y-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Extraction Note: {extractedInvoice.confidenceNote}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Invoice Number</label>
                  <input
                    type="text"
                    value={extractedInvoice.invoiceNumber}
                    onChange={(e) =>
                      setExtractedInvoice({ ...extractedInvoice, invoiceNumber: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Type</label>
                  <select
                    value={extractedInvoice.type}
                    onChange={(e) =>
                      setExtractedInvoice({
                        ...extractedInvoice,
                        type: e.target.value as 'RECEIVABLE' | 'PAYABLE',
                      })
                    }
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="RECEIVABLE">RECEIVABLE</option>
                    <option value="PAYABLE">PAYABLE</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Counterparty</label>
                  <input
                    type="text"
                    value={extractedInvoice.counterparty}
                    onChange={(e) =>
                      setExtractedInvoice({ ...extractedInvoice, counterparty: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Due Date</label>
                  <input
                    type="date"
                    value={extractedInvoice.dueDate}
                    onChange={(e) =>
                      setExtractedInvoice({ ...extractedInvoice, dueDate: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Total Amount</label>
                  <input
                    type="number"
                    value={extractedInvoice.amount}
                    onChange={(e) =>
                      setExtractedInvoice({ ...extractedInvoice, amount: Number(e.target.value) })
                    }
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Status</label>
                  <select
                    value={extractedInvoice.status}
                    onChange={(e) =>
                      setExtractedInvoice({
                        ...extractedInvoice,
                        status: e.target.value as 'PAID' | 'OPEN' | 'OVERDUE' | 'PARTIAL',
                      })
                    }
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="OPEN">OPEN</option>
                    <option value="PAID">PAID</option>
                    <option value="OVERDUE">OVERDUE</option>
                    <option value="PARTIAL">PARTIAL</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                disabled={savingPdfInvoice}
                onClick={handleSaveExtractedInvoice}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
              >
                {savingPdfInvoice ? 'Saving...' : 'Confirm & Save Invoice'}
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left font-medium">File Name</th>
                <th className="py-2 text-left font-medium">Target</th>
                <th className="py-2 text-right font-medium">Imported</th>
                <th className="py-2 text-right font-medium">Duplicates</th>
                <th className="py-2 text-right font-medium">Failed</th>
                <th className="py-2 text-left font-medium pl-3">Status</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {dataset.imports.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    No file imports recorded in this workspace yet.
                  </td>
                </tr>
              ) : (
                dataset.imports.map((imp) => (
                  <tr key={imp.id}>
                    <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {imp.fileName}
                    </td>
                    <td className="py-2.5 text-slate-500">{imp.targetDataset}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{imp.importedRows}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{imp.duplicateRows || 0}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{imp.failedRows || 0}</td>
                    <td className="py-2.5 pl-3 font-medium">
                      <span
                        className={
                          imp.status === 'COMPLETED'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500'
                        }
                      >
                        {imp.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      {imp.status === 'COMPLETED' && canWrite && (
                        <button
                          type="button"
                          onClick={() => handleRollback(imp)}
                          className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Rollback
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
