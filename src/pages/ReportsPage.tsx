import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { jsPDF } from 'jspdf';
import { Download, FileText } from 'lucide-react';
import type { Workspace, WorkspaceDataset } from '../types/nexus';
import { computeWorkspaceMetrics } from '../../server/engines/metricsEngine';
import { formatCurrency, formatPct } from '../lib/industryConfig';
import { sanitizeCsvCell } from '../lib/importValidator';
import { writeAuditLog } from '../lib/workspaceService';

type ReportKind =
  | 'Daily Business Report'
  | 'Weekly Business Report'
  | 'Monthly Business Report'
  | 'Financial Summary'
  | 'Inventory Report'
  | 'Customer Report'
  | 'Executive Summary'
  | 'Scenario Comparison Report';

const REPORT_TYPES: ReportKind[] = [
  'Executive Summary',
  'Financial Summary',
  'Monthly Business Report',
  'Weekly Business Report',
  'Daily Business Report',
  'Inventory Report',
  'Customer Report',
  'Scenario Comparison Report',
];

interface Props {
  workspace: Workspace;
  user: User;
  dataset: WorkspaceDataset;
}

export function ReportsPage({ workspace, user, dataset }: Props) {
  const [selectedReport, setSelectedReport] = useState<ReportKind>('Executive Summary');
  const [exportError, setExportError] = useState<string | null>(null);
  const currency = dataset.profile?.currency || workspace.currency || 'USD';
  const metrics = useMemo(() => computeWorkspaceMetrics(dataset), [dataset]);

  const reportRows = useMemo(() => {
    const rows: Array<{ section: string; metric: string; value: string; source: string }> = [
      {
        section: 'Financials',
        metric: 'Net Revenue',
        value: formatCurrency(metrics.kpis.totalRevenue, currency),
        source: `${metrics.recordCounts.sales} sales records`,
      },
      {
        section: 'Financials',
        metric: 'Cost of Goods Sold',
        value: formatCurrency(metrics.kpis.totalCogs, currency),
        source: 'Sum of sales COGS',
      },
      {
        section: 'Financials',
        metric: 'Gross Profit & Margin',
        value: `${formatCurrency(metrics.kpis.grossProfit, currency)} (${formatPct(metrics.kpis.grossMarginPct)})`,
        source: 'Revenue - COGS',
      },
      {
        section: 'Financials',
        metric: 'Operating Expenses',
        value: formatCurrency(metrics.kpis.operatingExpenses, currency),
        source: `${metrics.recordCounts.expenses} expense records`,
      },
      {
        section: 'Financials',
        metric: 'Operating Profit',
        value: formatCurrency(metrics.kpis.operatingProfit, currency),
        source: 'Gross Profit - Operating Expenses',
      },
      {
        section: 'Cash & AR/AP',
        metric: 'Outstanding Receivables',
        value: formatCurrency(metrics.kpis.outstandingReceivables, currency),
        source: `${metrics.overdueInvoices.length} overdue`,
      },
      {
        section: 'Cash & AR/AP',
        metric: 'Outstanding Payables',
        value: formatCurrency(metrics.kpis.outstandingPayables, currency),
        source: `${metrics.recordCounts.invoices} total invoices`,
      },
      {
        section: 'Inventory',
        metric: 'Inventory Valuation',
        value: formatCurrency(metrics.kpis.totalInventoryValue, currency),
        source: `${metrics.recordCounts.inventory} warehouse SKUs`,
      },
      {
        section: 'Inventory',
        metric: 'Low-Stock SKUs',
        value: String(metrics.lowStockItems.length),
        source: metrics.lowStockItems.map((i) => i.sku).join(', ') || 'None',
      },
      {
        section: 'Customers',
        metric: 'Customer Count & Repeat Rate',
        value: `${metrics.kpis.customerCount} (${formatPct(metrics.kpis.repeatCustomerRatePct)} repeat)`,
        source: `${metrics.recordCounts.customers} profiles`,
      },
      {
        section: 'Operations',
        metric: 'Operational Bottlenecks',
        value: String(metrics.operationsBottlenecks.length),
        source: `${metrics.recordCounts.operationsTasks} tracked processes`,
      },
    ];

    if (selectedReport === 'Inventory Report') {
      return rows.filter((r) => r.section === 'Inventory');
    }
    if (selectedReport === 'Customer Report') {
      return rows.filter((r) => r.section === 'Customers');
    }
    if (selectedReport === 'Financial Summary') {
      return rows.filter((r) => r.section === 'Financials' || r.section === 'Cash & AR/AP');
    }
    if (selectedReport === 'Scenario Comparison Report') {
      return dataset.scenarios.map((s) => ({
        section: 'Saved Scenario',
        metric: s.name,
        value: `Rev ${formatCurrency(s.projected.revenue, currency)} | Op. Profit ${formatCurrency(s.projected.operatingProfit, currency)}`,
        source: 'Deterministic Simulator',
      }));
    }
    return rows;
  }, [selectedReport, metrics, currency, dataset.scenarios]);

  const safeFileSlug = (label: string) =>
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'report';

  const exportCsv = async () => {
    setExportError(null);
    try {
      const header = 'Section,Metric,Value,Source\n';
      const body = reportRows
        .map(
          (r) =>
            `${sanitizeCsvCell(r.section)},${sanitizeCsvCell(r.metric)},${sanitizeCsvCell(r.value)},${sanitizeCsvCell(r.source)}`,
        )
        .join('\n');
      const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeFileSlug(workspace.name)}_${safeFileSlug(selectedReport)}.csv`;
      a.click();
      URL.revokeObjectURL(url);

      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'REPORT_EXPORTED_CSV',
        selectedReport,
        `Exported ${selectedReport} to CSV`,
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export CSV report.');
    }
  };

  const exportPdf = async () => {
    setExportError(null);
    try {
      const pdf = new jsPDF();
      pdf.setFontSize(16);
      pdf.text(`NexusOS — ${selectedReport}`, 14, 18);
      pdf.setFontSize(10);
      pdf.text(`Workspace: ${workspace.name} | Generated: ${new Date().toISOString().slice(0, 10)}`, 14, 25);

      let y = 36;
      for (const row of reportRows) {
        if (y > 275) {
          pdf.addPage();
          y = 20;
        }
        pdf.setFont('helvetica', 'bold');
        pdf.text(`${row.section}: ${row.metric}`, 14, y);
        pdf.setFont('helvetica', 'normal');
        pdf.text(`Value: ${row.value} (${row.source})`, 14, y + 5);
        y += 13;
      }

      pdf.save(`${safeFileSlug(workspace.name)}_${safeFileSlug(selectedReport)}.pdf`);
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'REPORT_EXPORTED_PDF',
        selectedReport,
        `Exported ${selectedReport} to PDF`,
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export PDF report.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Management Reports
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Traceable operational, financial, inventory, customer, and scenario comparison exports in CSV and PDF.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={exportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {exportError && (
        <div role="alert" className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200">
          {exportError}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {REPORT_TYPES.map((rt) => (
          <button
            key={rt}
            type="button"
            onClick={() => setSelectedReport(rt)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              selectedReport === rt
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {rt}
          </button>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
          <h2 className="font-display text-lg font-semibold">{selectedReport}</h2>
          <p className="text-xs text-slate-500">
            Workspace: {workspace.name} · Currency: {currency} · Source-verified metrics
          </p>
        </div>

        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <th className="py-2 text-left font-medium">Section</th>
              <th className="py-2 text-left font-medium">Metric / Line Item</th>
              <th className="py-2 text-right font-medium">Verified Value</th>
              <th className="py-2 text-left font-medium pl-4">Source / Calculation</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {reportRows.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-6 text-center text-slate-500">
                  No records available for this report type yet.
                </td>
              </tr>
            ) : (
              reportRows.map((row, idx) => (
                <tr key={idx}>
                  <td className="py-2.5 text-slate-500">{row.section}</td>
                  <td className="py-2.5 font-medium text-slate-900 dark:text-white">{row.metric}</td>
                  <td className="py-2.5 text-right font-mono tabular-nums font-medium">{row.value}</td>
                  <td className="py-2.5 pl-4 text-slate-500">{row.source}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
