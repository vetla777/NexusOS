import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, CheckCircle2, RefreshCw } from 'lucide-react';
import type { Insight, UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import { computeWorkspaceMetrics } from '../../server/engines/metricsEngine';
import {
  makeId,
  saveWorkspaceDocument,
  updateWorkspaceDocument,
  writeAuditLog,
} from '../lib/workspaceService';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenKnowledgeGraph?: (entityHint?: string) => void;
}

export function InsightsPage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenKnowledgeGraph,
}: Props) {
  const canOperate = role !== 'VIEWER';
  const [filter, setFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('ALL');
  const [scanning, setScanning] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const visibleInsights = dataset.insights.filter((i) => {
    if (filter === 'OPEN') return !i.resolved;
    if (filter === 'RESOLVED') return i.resolved;
    return true;
  });

  const handleToggle = async (ins: Insight, field: 'reviewed' | 'resolved', val: boolean) => {
    if (!canOperate) return;
    setUpdatingId(ins.id);
    setActionError(null);
    try {
      await updateWorkspaceDocument(workspace.id, 'insights', ins.id, {
        [field]: val,
        ...(field === 'resolved' && val ? { reviewed: true } : {}),
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        `INSIGHT_${field.toUpperCase()}`,
        ins.id,
        `Marked insight "${ins.title}" ${field}=${String(val)}`,
      );
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update insight status.');
    } finally {
      setUpdatingId(null);
    }
  };

  // Deterministic anomaly scanner grounded strictly in current workspace data
  const handleRunDiagnosticScan = async () => {
    if (!canOperate) return;
    setScanning(true);
    setActionError(null);
    try {
      const m = computeWorkspaceMetrics(dataset);
      const existingTitles = new Set(dataset.insights.map((i) => i.title));
      let created = 0;

      if (m.lowStockItems.length > 0) {
        const title = `Inventory Reorder Alert: ${m.lowStockItems.length} SKU(s) Below Threshold`;
        if (!existingTitles.has(title)) {
          await saveWorkspaceDocument(workspace, 'insights', makeId('ins'), {
            title: title.slice(0, 200),
            description: `${m.lowStockItems.map((i) => `${i.sku} (${i.quantityOnHand}/${i.reorderThreshold})`).join(', ')} are at or below reorder threshold.`.slice(0, 2000),
            evidence: `Computed directly from ${m.recordCounts.inventory} inventory warehouse records.`.slice(0, 2000),
            sourcePeriod: 'Current Snapshot',
            affectedMetric: 'Inventory Availability',
            severity: 'HIGH',
            suggestedAction: 'Review recommended reorder quantities in Inventory Intelligence.',
            reviewed: false,
            resolved: false,
          });
          created += 1;
        }
      }

      if (m.overdueInvoices.length > 0) {
        const title = `Overdue Invoices Detected (${m.overdueInvoices.length} open)`;
        if (!existingTitles.has(title)) {
          await saveWorkspaceDocument(workspace, 'insights', makeId('ins'), {
            title: title.slice(0, 200),
            description: `Total overdue receivables stand at ${m.kpis.overdueReceivables.toLocaleString()}.`.slice(0, 2000),
            evidence: `Invoices: ${m.overdueInvoices.map((i) => i.invoiceNumber).join(', ')}.`.slice(0, 2000),
            sourcePeriod: 'Current AR Ledger',
            affectedMetric: 'Outstanding Receivables',
            severity: 'MEDIUM',
            suggestedAction: 'Initiate collection follow-up in Finance Intelligence.',
            reviewed: false,
            resolved: false,
          });
          created += 1;
        }
      }

      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'DIAGNOSTIC_INSIGHT_SCAN',
        workspace.id,
        `Executed deterministic anomaly scan; created ${created} new evidence-backed insight(s).`,
      );
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Diagnostic scan failed.');
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Insights & Recommendations
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Evidence-backed alerts tied to actual workspace periods, metrics, and source records.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(['ALL', 'OPEN', 'RESOLVED'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  filter === f
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {canOperate && (
            <button
              type="button"
              disabled={scanning}
              onClick={handleRunDiagnosticScan}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Scan Records
            </button>
          )}
          {onOpenKnowledgeGraph && (
            <button
              type="button"
              onClick={() => onOpenKnowledgeGraph('Decision')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Decision Memory Graph
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div role="alert" className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200">
          {actionError}
        </div>
      )}

      <div className="space-y-4">
        {visibleInsights.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
            No insights match the selected view. Import business data and run Scan Records to surface anomalies.
          </div>
        ) : (
          visibleInsights.map((ins) => (
            <div
              key={ins.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-3 text-xs">
                  <span
                    className={`font-semibold ${
                      ins.severity === 'CRITICAL' || ins.severity === 'HIGH'
                        ? 'text-red-600 dark:text-red-400'
                        : ins.severity === 'MEDIUM'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {ins.severity}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-500">{ins.affectedMetric || 'General'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-500">{ins.sourcePeriod || 'Current'}</span>
                </div>
                <div className="text-xs text-slate-500">
                  {ins.resolved ? 'Resolved' : ins.reviewed ? 'Reviewed' : 'Unreviewed'}
                </div>
              </div>

              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {ins.title}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {ins.description}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <span className="font-semibold text-slate-700 dark:text-slate-200">Evidence: </span>
                  <span className="text-slate-600 dark:text-slate-400">{ins.evidence}</span>
                </div>
                {ins.suggestedAction && (
                  <div>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">Suggested Action: </span>
                    <span className="text-slate-600 dark:text-slate-400">{ins.suggestedAction}</span>
                  </div>
                )}
              </div>

              {canOperate && (
                <div className="flex items-center gap-2 pt-1">
                  {!ins.reviewed && (
                    <button
                      type="button"
                      disabled={updatingId === ins.id}
                      onClick={() => handleToggle(ins, 'reviewed', true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Mark Reviewed
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={updatingId === ins.id}
                    onClick={() => handleToggle(ins, 'resolved', !ins.resolved)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-indigo-600 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {ins.resolved ? 'Reopen Insight' : 'Mark Resolved'}
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
