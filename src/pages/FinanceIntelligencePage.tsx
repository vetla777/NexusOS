import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2 } from 'lucide-react';
import type { Invoice, UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import { computeWorkspaceMetrics } from '../../server/engines/metricsEngine';
import { formatCurrency, formatPct } from '../lib/industryConfig';
import { updateWorkspaceDocument, writeAuditLog } from '../lib/workspaceService';
import { InlineAgentPanel } from '../components/InlineAgentPanel';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenKnowledgeGraph?: (entityHint?: string) => void;
}

export function FinanceIntelligencePage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenKnowledgeGraph,
}: Props) {
  const currency = dataset.profile?.currency || workspace.currency || 'USD';
  const metrics = useMemo(() => computeWorkspaceMetrics(dataset), [dataset]);
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | 'RECEIVABLE' | 'PAYABLE' | 'OVERDUE'>('ALL');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canWrite = role === 'ADMIN' || role === 'OWNER' || role === 'ANALYST';

  const filteredInvoices = useMemo(() => {
    return dataset.invoices.filter((inv) => {
      if (invoiceFilter === 'ALL') return true;
      if (invoiceFilter === 'OVERDUE') return inv.status === 'OVERDUE';
      return inv.type === invoiceFilter;
    });
  }, [dataset.invoices, invoiceFilter]);

  const handleMarkPaid = async (inv: Invoice) => {
    if (!canWrite) return;
    setUpdatingId(inv.id);
    setActionError(null);
    try {
      await updateWorkspaceDocument(workspace.id, 'invoices', inv.id, {
        paidAmount: inv.amount,
        status: 'PAID',
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'INVOICE_MARKED_PAID',
        inv.id,
        `Marked invoice ${inv.invoiceNumber} (${inv.counterparty}) as PAID`,
      );
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to mark invoice as paid.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Finance Intelligence
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Verified P&L accounting, cash movement tracking, expense structure, and receivable/payable aging.
          </p>
        </div>
        {onOpenKnowledgeGraph && (
          <button
            type="button"
            onClick={() => onOpenKnowledgeGraph('Invoice')}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer self-start sm:self-auto"
          >
            Trace in Knowledge Graph
          </button>
        )}
      </div>

      {actionError && (
        <div role="alert" className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200">
          {actionError}
        </div>
      )}

      {/* Accounting Formulas Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Net Revenue</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {formatCurrency(metrics.kpis.totalRevenue, currency)}
          </div>
          <div className="text-[11px] text-slate-500">
            After {formatCurrency(metrics.kpis.totalDiscountsAndReturns, currency)} discounts & returns
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Gross Profit ({formatPct(metrics.kpis.grossMarginPct)})</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {formatCurrency(metrics.kpis.grossProfit, currency)}
          </div>
          <div className="text-[11px] text-slate-500">
            Net Revenue − COGS ({formatCurrency(metrics.kpis.totalCogs, currency)})
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Operating Profit</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums ${
              metrics.kpis.operatingProfit < 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {formatCurrency(metrics.kpis.operatingProfit, currency)}
          </div>
          <div className="text-[11px] text-slate-500">
            Gross Profit − Opex ({formatCurrency(metrics.kpis.operatingExpenses, currency)})
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Net Cash Movement</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {metrics.kpis.cashBalance === null
              ? 'No Cash Data'
              : formatCurrency(metrics.kpis.cashBalance, currency)}
          </div>
          <div className="text-[11px] text-slate-500">
            Inflows {formatCurrency(metrics.kpis.cashInflows, currency)} − Outflows{' '}
            {formatCurrency(metrics.kpis.cashOutflows, currency)}
          </div>
        </div>
      </div>

      <InlineAgentPanel
        agentType="FINANCE"
        defaultTask="Analyze monthly revenue changes, unusual expense spikes, cash movements, and overdue invoices."
        workspace={workspace}
        user={user}
        role={role}
        dataset={dataset}
        onRefresh={onRefresh}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold">Monthly P&L vs Cash Flow</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="grossProfit" name="Gross Profit" fill="#4F46E5" />
                <Bar dataKey="operatingProfit" name="Operating Profit" fill="#10B981" />
                <Bar dataKey="cashFlow" name="Cash Flow" fill="#0EA5E9" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold">Expense Categorization</h2>
          <div className="space-y-3">
            {metrics.expenseByCategory.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No expense records imported.</p>
            ) : (
              metrics.expenseByCategory.map((cat) => (
                <div key={cat.category} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {cat.category}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCurrency(cat.amount, currency)} ({cat.sharePct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 rounded-full"
                      style={{ width: `${Math.min(100, cat.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Invoice Ledger */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold">
              Accounts Receivable & Payable Tracking
            </h2>
            <p className="text-xs text-slate-500">
              Overdue receivables: {formatCurrency(metrics.kpis.overdueReceivables, currency)}
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(['ALL', 'RECEIVABLE', 'PAYABLE', 'OVERDUE'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setInvoiceFilter(f)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  invoiceFilter === f
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left font-medium">Invoice #</th>
                <th className="py-2 text-left font-medium">Type</th>
                <th className="py-2 text-left font-medium">Counterparty</th>
                <th className="py-2 text-left font-medium">Due Date</th>
                <th className="py-2 text-right font-medium">Amount</th>
                <th className="py-2 text-right font-medium">Outstanding</th>
                <th className="py-2 text-left font-medium pl-3">Status</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No matching invoices found.
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => {
                  const outstanding = Math.max(0, inv.amount - inv.paidAmount);
                  return (
                    <tr key={inv.id}>
                      <td className="py-2.5 font-mono font-medium">{inv.invoiceNumber}</td>
                      <td className="py-2.5 text-slate-500">{inv.type}</td>
                      <td className="py-2.5 font-medium">{inv.counterparty}</td>
                      <td className="py-2.5 font-mono tabular-nums">{inv.dueDate}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(inv.amount, currency)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(outstanding, currency)}
                      </td>
                      <td className="py-2.5 pl-3">
                        <span
                          className={`font-medium ${
                            inv.status === 'OVERDUE'
                              ? 'text-red-600 dark:text-red-400'
                              : inv.status === 'PAID'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {inv.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        {inv.status !== 'PAID' && canWrite && (
                          <button
                            type="button"
                            disabled={updatingId === inv.id}
                            onClick={() => handleMarkPaid(inv)}
                            className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Mark Paid
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
