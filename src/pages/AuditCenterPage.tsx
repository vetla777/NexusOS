import { useMemo, useState } from 'react';
import { Lock, Search } from 'lucide-react';
import type { WorkspaceDataset } from '../types/nexus';

interface Props {
  dataset: WorkspaceDataset;
}

export function AuditCenterPage({ dataset }: Props) {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');

  const actionTypes = useMemo(() => {
    const set = new Set<string>();
    dataset.auditLogs.forEach((l) => set.add(l.actionType));
    return ['ALL', ...Array.from(set).sort()];
  }, [dataset.auditLogs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dataset.auditLogs.filter((l) => {
      if (actionFilter !== 'ALL' && l.actionType !== actionFilter) return false;
      if (!q) return true;
      return (
        l.summary.toLowerCase().includes(q) ||
        l.actionType.toLowerCase().includes(q) ||
        (l.actorEmail || '').toLowerCase().includes(q)
      );
    });
  }, [dataset.auditLogs, search, actionFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Audit & Governance Center
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Append-only workspace audit trail enforced by Firestore security rules. Updates and deletions are blocked.
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <Lock className="w-3.5 h-3.5" />
          <span>Immutable Append-Only Ledger</span>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search audit events, actors, or summaries..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            {actionTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left font-medium">Action Type</th>
                <th className="py-2 text-left font-medium">Actor</th>
                <th className="py-2 text-left font-medium">Target</th>
                <th className="py-2 text-left font-medium">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">
                    No audit log entries recorded yet.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 font-mono font-medium text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                      {log.actionType}
                    </td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-300">
                      {log.actorEmail || log.actorUid}
                    </td>
                    <td className="py-2.5 font-mono text-slate-500">{log.targetEntity || '—'}</td>
                    <td className="py-2.5 text-slate-700 dark:text-slate-200">{log.summary}</td>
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
