import { useState } from 'react';
import type { User } from 'firebase/auth';
import { AlertCircle, Bot, CheckCircle2, Play, Wrench } from 'lucide-react';
import type {
  AgentToolCallTrace,
  AgentType,
  DelegatedSubRunSummary,
  UserRole,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from '../lib/apiClient';
import { makeId, saveWorkspaceDocument, writeAuditLog } from '../lib/workspaceService';

interface AgentResultResponse {
  agentType: AgentType;
  modelUsed?: string;
  task: string;
  durationMs?: number;
  invokedTools: string[];
  toolCallTrace?: AgentToolCallTrace[];
  delegatedSubRuns?: DelegatedSubRunSummary[];
  summary: string;
  observedFacts?: string[];
  correlations?: string[];
  hypotheses?: string[];
  confirmedCauses?: string[];
  findings: string[];
  proposedRecommendations: Array<{
    title: string;
    rationale: string;
    evidence: string;
    proposedAction: string;
    actionDomain?: string;
  }>;
  sourceReferences: string[];
  confidenceNote: string;
}

interface Props {
  agentType: AgentType;
  defaultTask: string;
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

export function InlineAgentPanel({
  agentType,
  defaultTask,
  workspace,
  user,
  role,
  dataset,
  onRefresh,
}: Props) {
  const canExecuteAgent =
    role === 'ADMIN' ||
    role === 'OWNER' ||
    role === 'ANALYST' ||
    (role === 'OPERATIONS_MANAGER' && (agentType === 'INVENTORY' || agentType === 'OPERATIONS'));

  const [task, setTask] = useState(defaultTask);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgentResultResponse | null>(null);

  const handleRun = async () => {
    if (!canExecuteAgent) return;
    const cleanTask = task.trim().slice(0, 1000);
    if (cleanTask.length < 3) {
      setError('Task instruction must be at least 3 characters.');
      return;
    }

    setRunning(true);
    setError(null);
    const runId = makeId('run');
    try {
      const res = await apiPost<AgentResultResponse>('/api/ai/agent', {
        workspaceId: workspace.id,
        agentType,
        task: cleanTask,
        dataset,
      });
      setResult(res);

      await saveWorkspaceDocument(workspace, 'agentRuns', runId, {
        agentType,
        ...(res.modelUsed ? { modelUsed: res.modelUsed.slice(0, 80) } : {}),
        task: cleanTask,
        status: 'COMPLETED',
        ...(typeof res.durationMs === 'number' ? { durationMs: res.durationMs } : {}),
        invokedTools: (res.invokedTools || []).slice(0, 30),
        toolCallTrace: (res.toolCallTrace || []).slice(0, 30),
        delegatedSubRuns: (res.delegatedSubRuns || []).slice(0, 10),
        summary: (res.summary || 'Completed').slice(0, 5000),
        observedFacts: (res.observedFacts || []).slice(0, 30),
        correlations: (res.correlations || []).slice(0, 30),
        hypotheses: (res.hypotheses || []).slice(0, 30),
        confirmedCauses: (res.confirmedCauses || []).slice(0, 30),
        findings: (res.findings || []).slice(0, 30),
        confidenceNote: (res.confidenceNote || '').slice(0, 1000),
        triggeredBy: user.uid,
      });

      for (const rec of (res.proposedRecommendations || []).slice(0, 3)) {
        const recId = makeId('rec');
        await saveWorkspaceDocument(workspace, 'recommendations', recId, {
          agentType,
          title: (rec.title || 'Proposed Action').slice(0, 200),
          rationale: (rec.rationale || 'Evidence-backed agent proposal').slice(0, 2000),
          evidence: (rec.evidence || '').slice(0, 1000),
          proposedAction: (rec.proposedAction || '').slice(0, 1000),
          ...(rec.actionDomain ? { actionDomain: rec.actionDomain.slice(0, 64) } : {}),
          status: 'PENDING',
        });
      }

      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'AI_AGENT_RUN',
        runId,
        `${agentType} agent executed "${cleanTask}" using tools: ${res.invokedTools.join(', ') || 'none'}`,
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Agent execution failed.';
      setError(msg);
      try {
        await saveWorkspaceDocument(workspace, 'agentRuns', runId, {
          agentType,
          task: cleanTask,
          status: 'FAILED',
          summary: `Execution failed without fabricated fallback: ${msg}`.slice(0, 5000),
          errorMessage: msg.slice(0, 1500),
          triggeredBy: user.uid,
        });
        await writeAuditLog(
          workspace.id,
          user,
          workspace.authorizedUids,
          'AI_AGENT_FAILED',
          runId,
          `${agentType} agent failed: ${msg}`.slice(0, 2000),
        );
        await onRefresh();
      } catch {
        // Preserve original error message if audit logging fails
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bot className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              AI {agentType.charAt(0) + agentType.slice(1).toLowerCase()} Agent (Read-Only Analysis)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Queries verified backend tools via Gemini function calling. Proposed actions require human approval.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={running || !canExecuteAgent}
          onClick={handleRun}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? 'Running Agent...' : `Run ${agentType} Agent`}
        </button>
      </div>

      <input
        type="text"
        value={task}
        onChange={(e) => setTask(e.target.value)}
        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100"
      />

      {error && (
        <div className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <Wrench className="w-3.5 h-3.5" />
              <span>Tools invoked: {result.invokedTools.join(' · ') || 'None'}</span>
            </div>
            {result.durationMs !== undefined && (
              <span className="font-mono text-[11px] flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-3 h-3" />
                {result.durationMs} ms
              </span>
            )}
          </div>
          <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
            {result.summary}
          </p>
          {(result.observedFacts?.length || 0) > 0 && (
            <div className="space-y-1">
              <div className="font-semibold text-slate-700 dark:text-slate-300">Observed Facts</div>
              <ul className="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-300">
                {result.observedFacts!.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}
          {(result.confirmedCauses?.length || 0) > 0 && (
            <div className="space-y-1">
              <div className="font-semibold text-indigo-600 dark:text-indigo-400">Confirmed Causes</div>
              <ul className="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-300">
                {result.confirmedCauses!.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Confidence & Limitations: {result.confidenceNote}
          </div>
        </div>
      )}
    </div>
  );
}
