import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Plus } from 'lucide-react';
import type { OperationsTask, UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import { formatCurrency } from '../lib/industryConfig';
import { makeId, saveWorkspaceDocument, updateWorkspaceDocument, writeAuditLog } from '../lib/workspaceService';
import { InlineAgentPanel } from '../components/InlineAgentPanel';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenKnowledgeGraph?: (entityHint?: string) => void;
}

export function OperationsIntelligencePage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenKnowledgeGraph,
}: Props) {
  const currency = dataset.profile?.currency || workspace.currency || 'USD';
  const canOperate = role !== 'VIEWER';

  const [adding, setAdding] = useState(false);
  const [processName, setProcessName] = useState('');
  const [department, setDepartment] = useState('Operations');
  const [cycleTimeHours, setCycleTimeHours] = useState(8);
  const [costImpact, setCostImpact] = useState(1200);
  const [isRepetitive, setIsRepetitive] = useState(false);
  const [savingTask, setSavingTask] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;
    const cleanProcess = processName.trim().slice(0, 160);
    const cleanDept = department.trim().slice(0, 80);
    const hours = Number(cycleTimeHours);
    const impact = Number(costImpact);
    if (!cleanProcess || !cleanDept) {
      setActionError('Process name and department are required.');
      return;
    }
    if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(impact) || impact < 0) {
      setActionError('Cycle time and cost impact must be non-negative numbers.');
      return;
    }

    setSavingTask(true);
    setActionError(null);
    try {
      const id = makeId('ops');
      await saveWorkspaceDocument(workspace, 'operationsTasks', id, {
        processName: cleanProcess,
        department: cleanDept,
        cycleTimeHours: hours,
        costImpact: impact,
        failureCount: 0,
        isRepetitive,
        status: 'ON_TRACK',
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'OPS_TASK_CREATED',
        id,
        `Logged process task "${cleanProcess}" in ${cleanDept}`,
      );
      setProcessName('');
      setAdding(false);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to log operational process.');
    } finally {
      setSavingTask(false);
    }
  };

  const handleStatusChange = async (
    task: OperationsTask,
    nextStatus: OperationsTask['status'],
  ) => {
    if (!canOperate) return;
    setUpdatingTaskId(task.id);
    setActionError(null);
    try {
      await updateWorkspaceDocument(workspace.id, 'operationsTasks', task.id, {
        status: nextStatus,
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'OPS_TASK_UPDATED',
        task.id,
        `Updated "${task.processName}" status to ${nextStatus}`,
      );
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update task status.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const bottlenecks = dataset.operationsTasks.filter(
    (t) => t.status === 'BLOCKED' || t.status === 'DELAYED' || (t.failureCount || 0) > 0,
  );
  const repetitiveCandidates = dataset.operationsTasks.filter((t) => t.isRepetitive);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Operations Intelligence
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Process cycle times, operational bottlenecks, repeated failure tracking, and automation opportunities.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onOpenKnowledgeGraph && (
            <button
              type="button"
              onClick={() =>
                onOpenKnowledgeGraph(dataset.operationsTasks[0]?.processName || 'Process')
              }
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              Trace Process Graph
            </button>
          )}
          {canOperate && (
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 self-start cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Process / Task
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div role="alert" className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200">
          {actionError}
        </div>
      )}

      {adding && (
        <form
          onSubmit={handleAddTask}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div className="space-y-1">
            <label className="text-xs font-medium">Process Name</label>
            <input
              type="text"
              required
              value={processName}
              onChange={(e) => setProcessName(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Department</label>
            <input
              type="text"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Cycle Time (hrs)</label>
            <input
              type="number"
              min={0}
              value={cycleTimeHours}
              onChange={(e) => setCycleTimeHours(Number(e.target.value))}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Cost Impact</label>
            <input
              type="number"
              min={0}
              value={costImpact}
              onChange={(e) => setCostImpact(Number(e.target.value))}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent tabular-nums"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={isRepetitive}
                onChange={(e) => setIsRepetitive(e.target.checked)}
              />
              Repetitive
            </label>
            <button
              type="submit"
              disabled={savingTask}
              className="px-4 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {savingTask ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Tracked Processes</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {dataset.operationsTasks.length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Bottlenecks / Delayed</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-red-600 dark:text-red-400">
            {bottlenecks.length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Automation Candidates</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {repetitiveCandidates.length}
          </div>
        </div>
      </div>

      <InlineAgentPanel
        agentType="OPERATIONS"
        defaultTask="Identify process bottlenecks, analyze delayed tasks and repeated failures, and recommend repetitive workflows suitable for automation."
        workspace={workspace}
        user={user}
        role={role}
        dataset={dataset}
        onRefresh={onRefresh}
      />

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <th className="py-2 text-left font-medium">Process / Workflow</th>
              <th className="py-2 text-left font-medium">Department</th>
              <th className="py-2 text-right font-medium">Cycle Time</th>
              <th className="py-2 text-right font-medium">Failures</th>
              <th className="py-2 text-right font-medium">Cost Impact</th>
              <th className="py-2 text-left font-medium pl-3">Repetitive</th>
              <th className="py-2 text-left font-medium pl-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {dataset.operationsTasks.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-slate-500">
                  No operational tasks recorded yet.
                </td>
              </tr>
            ) : (
              dataset.operationsTasks.map((t) => (
                <tr key={t.id}>
                  <td className="py-2.5 font-medium">{t.processName}</td>
                  <td className="py-2.5 text-slate-500">{t.department}</td>
                  <td className="py-2.5 text-right font-mono tabular-nums">{t.cycleTimeHours || 0}h</td>
                  <td className="py-2.5 text-right font-mono tabular-nums">{t.failureCount || 0}</td>
                  <td className="py-2.5 text-right font-mono tabular-nums">
                    {formatCurrency(t.costImpact || 0, currency)}
                  </td>
                  <td className="py-2.5 pl-3 text-slate-500">{t.isRepetitive ? 'Yes' : 'No'}</td>
                  <td className="py-2.5 pl-3">
                    {canOperate ? (
                      <select
                        disabled={updatingTaskId === t.id}
                        value={t.status}
                        onChange={(e) =>
                          handleStatusChange(t, e.target.value as OperationsTask['status'])
                        }
                        className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
                      >
                        <option value="ON_TRACK">ON_TRACK</option>
                        <option value="DELAYED">DELAYED</option>
                        <option value="BLOCKED">BLOCKED</option>
                        <option value="COMPLETED">COMPLETED</option>
                      </select>
                    ) : (
                      <span>{t.status}</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
