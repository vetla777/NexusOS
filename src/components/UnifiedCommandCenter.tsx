import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  Loader2,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type {
  Recommendation,
  UserPreferences,
  UserRole,
  WorkflowApproval,
  WorkflowDefinition,
  WorkflowExecution,
  WorkflowExecutionStep,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import type { NavRoute } from './LayoutShell';
import { apiPost } from '../lib/apiClient';
import {
  buildGlobalSearchResults,
  buildUnifiedActivityFeed,
  buildUnifiedNotifications,
} from '../lib/ecosystemHelpers';
import {
  makeId,
  persistApprovalDecision,
  saveWorkspaceDocument,
  updateWorkspaceDocument,
  writeAuditLog,
} from '../lib/workspaceService';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  dataset: WorkspaceDataset;
  navItems: Array<{ id: NavRoute; label: string }>;
  onNavigate: (route: NavRoute) => void;
  onOpenKnowledgeGraph: (entityHint?: string) => void;
}

export function GlobalSearchModal({
  open,
  onClose,
  dataset,
  navItems,
  onNavigate,
  onOpenKnowledgeGraph,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const results = useMemo(
    () => buildGlobalSearchResults(dataset, navItems, query),
    [dataset, navItems, query],
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4 bg-slate-950/60">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search modules, products, suppliers, customers, risks, decisions, workflows..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
            autoFocus
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            aria-label="Close global search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No matching records found for "{query}".
            </div>
          ) : (
            results.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.targetRoute === 'knowledge' && item.kgFocusHint) {
                    onOpenKnowledgeGraph(item.kgFocusHint);
                  } else {
                    onNavigate(item.targetRoute as NavRoute);
                  }
                  onClose();
                }}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {item.title}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {item.subtitle}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400 shrink-0">
                  {item.kind.replace('_', ' ')}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface UnifiedAiDrawerProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  dataset: WorkspaceDataset;
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
}

interface AssistantReply {
  answer: string;
  keyFindings: string[];
  supportingData: Array<{ metric: string; value: string; source: string }>;
  assumptions: string[];
  recommendedActions: string[];
  confidenceAndLimitations: string;
  invokedTools: string[];
}

const QUICK_AI_PROMPTS = [
  'Why is our gross profit declining, and what can we do about it?',
  'Which suppliers or inventory SKUs pose the highest near-term operational risk?',
  'What do prior management decisions and lessons tell us before our next reorder?',
];

export function UnifiedAiDrawer({
  open,
  onClose,
  workspace,
  dataset,
  activeRoute,
  onNavigate,
}: UnifiedAiDrawerProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState<AssistantReply | null>(null);

  if (!open) return null;

  const askAi = async (promptText: string) => {
    const clean = promptText.trim();
    if (clean.length < 2) return;
    setQuestion(clean);
    setLoading(true);
    setError(null);
    try {
      const res = await apiPost<AssistantReply>('/api/ai/assistant', {
        workspaceId: workspace.id,
        question: `[Context: ${activeRoute}] ${clean}`,
        dataset,
      });
      setReply(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Assistant.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Unified Executive AI Assistant
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('agents');
              }}
              className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              Full Command Center
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              aria-label="Close AI drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Cross-module prompts (Financials + Risk Engine + Knowledge Graph + Decision Memory)
            </div>
            <div className="flex flex-col gap-1.5">
              {QUICK_AI_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => void askAi(q)}
                  className="text-left px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askAi(question);
            }}
            className="space-y-2"
          >
            <textarea
              rows={3}
              maxLength={950}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask across financials, inventory, risks, workflows, knowledge graph, or decision history..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Read-only analysis · mutations require human confirmation
              </span>
              <button
                type="submit"
                disabled={loading || question.trim().length < 2}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {loading ? 'Synthesizing...' : 'Ask NexusOS'}
              </button>
            </div>
          </form>

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-200">
              {error}
            </div>
          )}

          {reply && (
            <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">Answer</div>
                <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                  {reply.answer}
                </p>
              </div>

              {reply.keyFindings.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Verified Findings
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {reply.keyFindings.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}

              {reply.supportingData.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Supporting Metrics
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {reply.supportingData.slice(0, 6).map((d, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div className="text-slate-500 dark:text-slate-400">{d.metric}</div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                          {d.value}
                        </div>
                        <div className="text-[11px] text-slate-500">{d.source}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {reply.assumptions.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                    Assumptions & Data Gaps
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {reply.assumptions.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}

              {reply.recommendedActions.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Recommended Actions
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                    {reply.recommendedActions.map((act, i) => (
                      <li key={i}>{act}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                <div>Confidence & Limitations: {reply.confidenceAndLimitations}</div>
                <div>Tools invoked: {reply.invokedTools.join(', ') || 'Workspace Snapshot'}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface NotificationsCenterDrawerProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  criticalRiskAlertsOnly: boolean;
  onNavigate: (route: NavRoute) => void;
  onRefresh: () => Promise<void>;
}

export function NotificationsCenterDrawer({
  open,
  onClose,
  workspace,
  user,
  role,
  dataset,
  criticalRiskAlertsOnly,
  onNavigate,
  onRefresh,
}: NotificationsCenterDrawerProps) {
  const [tab, setTab] = useState<'APPROVALS' | 'ALERTS' | 'ACTIVITY'>('APPROVALS');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canOperate = ['OWNER', 'ADMIN', 'ANALYST', 'OPERATIONS_MANAGER'].includes(role);
  const pendingWorkflowApprovals = useMemo(
    () =>
      (dataset.workflowApprovals || []).filter(
        (a) => a.status === 'PENDING' || a.status === 'CHANGES_REQUESTED',
      ),
    [dataset.workflowApprovals],
  );
  const pendingRecommendations = useMemo(
    () => (dataset.recommendations || []).filter((r) => r.status === 'PENDING'),
    [dataset.recommendations],
  );
  const notifications = useMemo(
    () => buildUnifiedNotifications(dataset, criticalRiskAlertsOnly),
    [dataset, criticalRiskAlertsOnly],
  );
  const activityFeed = useMemo(() => buildUnifiedActivityFeed(dataset), [dataset]);

  if (!open) return null;

  const handleWorkflowApproval = async (
    approval: WorkflowApproval,
    decision: 'APPROVE' | 'REJECT',
  ) => {
    if (!canOperate) return;
    const wf = (dataset.workflowDefinitions || []).find((w) => w.id === approval.workflowId) as
      | WorkflowDefinition
      | undefined;
    const exec = (dataset.workflowExecutions || []).find((e) => e.id === approval.executionId) as
      | WorkflowExecution
      | undefined;
    if (!wf || !exec) {
      setErrorMsg('Parent workflow or execution could not be located. Open Workflow Builder to review.');
      return;
    }
    setBusyId(approval.id);
    setErrorMsg(null);
    try {
      if (decision === 'APPROVE') {
        const res = await apiPost<{
          updatedApproval: WorkflowApproval;
          resumeResult: {
            execution: WorkflowExecution;
            steps: WorkflowExecutionStep[];
            authorizedSideEffects: Array<{
              collection: 'purchaseOrders' | 'operationsTasks' | 'auditLogs';
              record: Record<string, unknown>;
              summary: string;
            }>;
          };
        }>('/api/workflows/approve', {
          workspaceId: workspace.id,
          approval,
          workflow: wf,
          execution: exec,
          dataset,
          decisionNote: 'Approved from Unified Approvals Center',
        });
        await persistApprovalDecision(
          workspace,
          user,
          res.updatedApproval,
          res.resumeResult.execution,
          res.resumeResult.steps,
          res.resumeResult.authorizedSideEffects,
        );
      } else {
        const res = await apiPost<{
          updatedApproval: WorkflowApproval;
          updatedExecution: WorkflowExecution;
        }>('/api/workflows/reject', {
          workspaceId: workspace.id,
          approval,
          execution: exec,
          decisionNote: 'Rejected from Unified Approvals Center',
          requestChanges: false,
        });
        await persistApprovalDecision(workspace, user, res.updatedApproval, res.updatedExecution, [], []);
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRecommendation = async (rec: Recommendation, decision: 'APPROVED' | 'REJECTED') => {
    if (!canOperate) return;
    setBusyId(rec.id);
    setErrorMsg(null);
    try {
      let note = decision === 'REJECTED' ? 'Rejected from Unified Approvals Center.' : 'Approved.';
      if (decision === 'APPROVED') {
        const taskId = makeId('task');
        await saveWorkspaceDocument(workspace, 'operationsTasks', taskId, {
          processName: rec.title.slice(0, 160),
          department:
            rec.agentType === 'FINANCE'
              ? 'Finance'
              : rec.agentType === 'INVENTORY'
                ? 'Supply Chain'
                : 'Operations',
          assignee: user.displayName || user.email || 'Workspace Owner',
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          status: 'ON_TRACK',
          isRepetitive: false,
        });
        note = `Approved & created OperationsTask ${taskId}.`;
      }
      await updateWorkspaceDocument(workspace.id, 'recommendations', rec.id, {
        status: decision,
        decidedBy: user.uid,
        executionNote: note,
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        decision === 'APPROVED' ? 'RECOMMENDATION_APPROVED' : 'RECOMMENDATION_REJECTED',
        rec.id,
        `${decision} ${rec.agentType} recommendation "${rec.title}" from Unified Center`,
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Recommendation decision failed.');
    } finally {
      setBusyId(null);
    }
  };

  const approvalCount = pendingWorkflowApprovals.length + pendingRecommendations.length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Approvals, Alerts & Activity Center
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            aria-label="Close notifications drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-4 text-xs font-medium">
          {(
            [
              ['APPROVALS', `Approvals (${approvalCount})`],
              ['ALERTS', `Alerts & Reviews (${notifications.length})`],
              ['ACTIVITY', `Event & Audit Feed (${activityFeed.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
                tab === id
                  ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-200">
              {errorMsg}
            </div>
          )}

          {tab === 'APPROVALS' && (
            <div className="space-y-4">
              {approvalCount === 0 && (
                <div className="py-10 text-center text-xs text-slate-500">
                  No pending workflow approvals or AI agent proposals.
                </div>
              )}

              {pendingWorkflowApprovals.map((appr) => (
                <div
                  key={appr.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                        WORKFLOW APPROVAL GATE
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {appr.actionTitle}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('workflows');
                      }}
                      className="text-xs text-slate-500 hover:text-indigo-600 cursor-pointer"
                    >
                      Open
                    </button>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{appr.reason}</p>
                  {canOperate && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyId === appr.id}
                        onClick={() => void handleWorkflowApproval(appr, 'APPROVE')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Approve & Execute
                      </button>
                      <button
                        type="button"
                        disabled={busyId === appr.id}
                        onClick={() => void handleWorkflowApproval(appr, 'REJECT')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {pendingRecommendations.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                        AI AGENT PROPOSAL · {rec.agentType}
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {rec.title}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('agents');
                      }}
                      className="text-xs text-slate-500 hover:text-indigo-600 cursor-pointer"
                    >
                      Inspect
                    </button>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{rec.rationale}</p>
                  {canOperate && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => void handleRecommendation(rec, 'APPROVED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Approve & Stage Task
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => void handleRecommendation(rec, 'REJECTED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'ALERTS' && (
            <div className="space-y-2.5">
              {notifications.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No open alerts, overdue decision reviews, connector errors, or contradictions.
                </div>
              ) : (
                notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigate(n.targetRoute as NavRoute);
                    }}
                    className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-500">
                        {n.kind === 'RISK_ALERT' ? (
                          <ShieldAlert className="w-3.5 h-3.5 text-red-600" />
                        ) : (
                          <BookOpenCheck className="w-3.5 h-3.5 text-indigo-600" />
                        )}
                        {n.kind.replace('_', ' ')} · {n.severity}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono">
                        {n.timestamp.slice(0, 10)}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                      {n.title}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300">{n.summary}</div>
                  </button>
                ))
              )}
            </div>
          )}

          {tab === 'ACTIVITY' && (
            <div className="space-y-2">
              {activityFeed.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No cross-module business events or audit log entries recorded yet.
                </div>
              ) : (
                activityFeed.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Activity className="w-3 h-3 text-indigo-500" />
                        {item.badgeText}
                      </span>
                      <span>{item.timestamp ? item.timestamp.slice(0, 19).replace('T', ' ') : ''}</span>
                    </div>
                    <div className="text-xs font-medium text-slate-900 dark:text-white">
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">{item.detail}</div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface UserPreferencesModalProps {
  open: boolean;
  onClose: () => void;
  preferences: UserPreferences;
  onSave: (prefs: UserPreferences) => Promise<void>;
}

export function UserPreferencesModal({
  open,
  onClose,
  preferences,
  onSave,
}: UserPreferencesModalProps) {
  const [draft, setDraft] = useState<UserPreferences>({
    defaultDatePreset: preferences.defaultDatePreset || '12m',
    darkMode: Boolean(preferences.darkMode),
    compactDensity: Boolean(preferences.compactDensity),
    criticalRiskAlertsOnly: Boolean(preferences.criticalRiskAlertsOnly),
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft({
      defaultDatePreset: preferences.defaultDatePreset || '12m',
      darkMode: Boolean(preferences.darkMode),
      compactDensity: Boolean(preferences.compactDensity),
      criticalRiskAlertsOnly: Boolean(preferences.criticalRiskAlertsOnly),
    });
  }, [preferences, open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-slate-950/60">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Operator Preferences
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Default Executive Date Horizon
            </span>
            <select
              value={draft.defaultDatePreset || '12m'}
              onChange={(e) =>
                setDraft({ ...draft, defaultDatePreset: e.target.value as UserPreferences['defaultDatePreset'] })
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="12m">Last 12 Months</option>
            </select>
          </label>

          <label className="flex items-center justify-between gap-3 py-2 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
            <span className="text-slate-700 dark:text-slate-300">Dark Interface Theme</span>
            <input
              type="checkbox"
              checked={Boolean(draft.darkMode)}
              onChange={(e) => setDraft({ ...draft, darkMode: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
          </label>

          <label className="flex items-center justify-between gap-3 py-2 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
            <span className="text-slate-700 dark:text-slate-300">Compact Table Density</span>
            <input
              type="checkbox"
              checked={Boolean(draft.compactDensity)}
              onChange={(e) => setDraft({ ...draft, compactDensity: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
          </label>

          <label className="flex items-center justify-between gap-3 py-2 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
            <span className="text-slate-700 dark:text-slate-300">
              Show Critical Risk Alerts Only in Notification Counter
            </span>
            <input
              type="checkbox"
              checked={Boolean(draft.criticalRiskAlertsOnly)}
              onChange={(e) => setDraft({ ...draft, criticalRiskAlertsOnly: e.target.checked })}
              className="w-4 h-4 accent-indigo-600"
            />
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </div>
    </div>
  );
}
