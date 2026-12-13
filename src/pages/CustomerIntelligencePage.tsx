import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import type { UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import { computeWorkspaceMetrics } from '../../server/engines/metricsEngine';
import { formatCurrency, formatPct } from '../lib/industryConfig';
import { InlineAgentPanel } from '../components/InlineAgentPanel';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

export function CustomerIntelligencePage({ workspace, user, role, dataset, onRefresh }: Props) {
  const currency = dataset.profile?.currency || workspace.currency || 'USD';
  const metrics = useMemo(() => computeWorkspaceMetrics(dataset), [dataset]);
  const [riskFilter, setRiskFilter] = useState<'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'>('ALL');

  const filtered = useMemo(() => {
    return metrics.customerInsights.filter(
      (c) => riskFilter === 'ALL' || c.retentionRisk === riskFilter,
    );
  }, [metrics.customerInsights, riskFilter]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
          Customer Intelligence
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Explainable recency, frequency, and spend analysis. Scoring uses transaction behavior and feedback only—no protected characteristics.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Tracked Customers</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {metrics.kpis.customerCount}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Repeat Purchase Rate</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {formatPct(metrics.kpis.repeatCustomerRatePct)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">High Retention-Risk Accounts</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-red-600 dark:text-red-400">
            {metrics.customerInsights.filter((c) => c.retentionRisk === 'HIGH').length}
          </div>
        </div>
      </div>

      <InlineAgentPanel
        agentType="CUSTOMER"
        defaultTask="Identify high-value accounts, customers with declining purchase frequency or negative feedback, and retention opportunities."
        workspace={workspace}
        user={user}
        role={role}
        dataset={dataset}
        onRefresh={onRefresh}
      />

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold">
            Customer RFM & Explainable Retention Risk
          </h2>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(['ALL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRiskFilter(r)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                  riskFilter === r
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left font-medium">Customer</th>
                <th className="py-2 text-left font-medium">Segment</th>
                <th className="py-2 text-left font-medium">Region</th>
                <th className="py-2 text-right font-medium">Orders</th>
                <th className="py-2 text-right font-medium">Lifetime Spend</th>
                <th className="py-2 text-right font-medium">Days Since Order</th>
                <th className="py-2 text-left font-medium pl-3">Risk</th>
                <th className="py-2 text-left font-medium pl-3">Explainable Basis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No customer profiles match the selected filter.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr key={c.name}>
                    <td className="py-2.5 font-medium">{c.name}</td>
                    <td className="py-2.5 text-slate-500">{c.segment}</td>
                    <td className="py-2.5 text-slate-500">{c.region}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{c.orderCount}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {formatCurrency(c.totalSpend, currency)}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {c.daysSinceLastOrder ?? '—'}
                    </td>
                    <td className="py-2.5 pl-3 font-medium">
                      <span
                        className={
                          c.retentionRisk === 'HIGH'
                            ? 'text-red-600 dark:text-red-400'
                            : c.retentionRisk === 'MEDIUM'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {c.retentionRisk}
                      </span>
                    </td>
                    <td className="py-2.5 pl-3 text-slate-600 dark:text-slate-300">{c.riskReason}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
