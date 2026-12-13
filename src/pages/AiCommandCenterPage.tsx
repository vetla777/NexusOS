import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FlaskConical,
  GitBranch,
  Mic,
  Play,
  Send,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AgentRun,
  AgentToolCallTrace,
  AgentType,
  DelegatedSubRunSummary,
  Recommendation,
  UserRole,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from '../lib/apiClient';
import {
  makeId,
  saveWorkspaceDocument,
  updateWorkspaceDocument,
  writeAuditLog,
} from '../lib/workspaceService';

interface AssistantResponse {
  answer: string;
  keyFindings: string[];
  supportingData: Array<{ metric: string; value: string; source: string }>;
  assumptions: string[];
  recommendedActions: string[];
  confidenceAndLimitations: string;
  invokedTools: string[];
  toolCallTrace?: AgentToolCallTrace[];
}

interface AgentApiResponse {
  agentType: AgentType;
  modelUsed: string;
  task: string;
  status: 'COMPLETED';
  durationMs: number;
  invokedTools: string[];
  toolCallTrace: AgentToolCallTrace[];
  delegatedSubRuns: DelegatedSubRunSummary[];
  summary: string;
  observedFacts: string[];
  correlations: string[];
  hypotheses: string[];
  confirmedCauses: string[];
  findings: string[];
  proposedRecommendations: Array<{
    title: string;
    rationale: string;
    evidence: string;
    proposedAction: string;
    actionDomain: string;
    requiresApproval: boolean;
  }>;
  sourceReferences: string[];
  confidenceNote: string;
}

const AGENTS_META: Array<{
  type: AgentType;
  title: string;
  roleScope: string;
  responsibility: string;
  tools: string[];
  defaultTask: string;
  presets: string[];
}> = [
  {
    type: 'EXECUTIVE',
    title: 'Executive Intelligence Agent',
    roleScope: 'Multi-Agent Orchestrator',
    responsibility:
      'Delegates tasks across Finance, Inventory, Customer, and Operations agents, then synthesizes observed facts, correlations, hypotheses, and confirmed causes.',
    tools: [
      'delegateFinanceAnalysis',
      'delegateInventoryAnalysis',
      'delegateCustomerAnalysis',
      'delegateOperationsAnalysis',
      'generateBusinessReport',
      'runBusinessSimulation',
    ],
    defaultTask: 'Why is our business performing poorly or losing margin?',
    presets: [
      'Why is our business performing poorly?',
      'Diagnose cross-functional risks and recommend top 3 actions.',
      'Investigate our highest-risk predictive alerts across Finance, Inventory, Customer, and Operations.',
    ],
  },
  {
    type: 'FINANCE',
    title: 'Finance Intelligence Agent',
    roleScope: 'Revenue, Margin & Cash',
    responsibility:
      'Analyzes revenue trends, COGS, expense category drivers, overdue receivables/payables, and deterministic what-if financial scenarios.',
    tools: [
      'getFinancialSummary',
      'getRevenueTrend',
      'getExpenseBreakdown',
      'getOutstandingInvoices',
      'runBusinessSimulation',
    ],
    defaultTask: 'Explain monthly profit shifts, unusual expenses, and overdue invoice risks.',
    presets: [
      'Why did operating profit change recently?',
      'Which overdue invoices require immediate collection follow-up?',
    ],
  },
  {
    type: 'INVENTORY',
    title: 'Inventory Intelligence Agent',
    roleScope: 'Stock & Supply Exposure',
    responsibility:
      'Evaluates warehouse SKU coverage, stockout exposure, slow-moving inventory, product unit demand, and supplier lead times.',
    tools: ['getInventorySummary', 'getProductDemand', 'getSupplierPerformance'],
    defaultTask: 'Flag imminent stockouts, slow-moving stock, and recommended reorder quantities.',
    presets: [
      'Which products are likely to run out of stock?',
      'Which SKUs hold excess slow-moving working capital?',
    ],
  },
  {
    type: 'CUSTOMER',
    title: 'Customer Intelligence Agent',
    roleScope: 'Retention & Demand Signals',
    responsibility:
      'Identifies repeat purchase rates, recency gaps, negative feedback risks, and segment/product demand patterns.',
    tools: ['getCustomerRetention', 'getProductDemand', 'getRevenueTrend'],
    defaultTask: 'Identify customers at retention risk and high-margin growth segments.',
    presets: [
      'Which customers are at risk of leaving and why?',
      'Which products and segments drive our highest gross margin?',
    ],
  },
  {
    type: 'OPERATIONS',
    title: 'Operations Intelligence Agent',
    roleScope: 'Bottlenecks & Supplier SLAs',
    responsibility:
      'Detects delayed or blocked processes, cycle time spikes, repeated failures, and upstream supplier SLA delivery risks.',
    tools: ['getOperationsBottlenecks', 'getSupplierPerformance', 'getInventorySummary'],
    defaultTask: 'Pinpoint delayed processes, failure hotspots, and repetitive tasks for automation.',
    presets: [
      'Which business processes consume the most resources or cause delays?',
      'Which suppliers are creating delivery risks?',
    ],
  },
];

const QUICK_QUESTIONS = [
  'Why did the company lose money or margin recently?',
  'Which products are likely to run out of stock?',
  'Which customers are at risk of leaving?',
  'What happens if product prices increase by 10%?',
  'Which suppliers are creating delivery risks?',
  'What actions could improve business performance?',
];

const PROGRESS_STAGES = [
  'Verifying workspace isolation & RBAC permissions',
  'Invoking Gemini function calling over domain tools',
  'Executing sub-agent delegation & evidence checks',
  'Structuring observed facts, correlations, hypotheses & causes',
  'Writing immutable audit trail & approval proposals',
];

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenVoiceAssistant?: () => void;
  onRecordDecisionFromRecommendation?: (rec: Recommendation) => void;
  onOpenDemoRunner?: () => void;
}

export function AiCommandCenterPage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenVoiceAssistant,
  onRecordDecisionFromRecommendation,
  onOpenDemoRunner,
}: Props) {
  const canApprove = role !== 'VIEWER';
  const canExecuteAgent = (agentType: AgentType) =>
    role === 'ADMIN' ||
    role === 'OWNER' ||
    role === 'ANALYST' ||
    (role === 'OPERATIONS_MANAGER' && (agentType === 'INVENTORY' || agentType === 'OPERATIONS'));

  // Assistant State
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [assistantRes, setAssistantRes] = useState<AssistantResponse | null>(null);
  const [assistantErr, setAssistantErr] = useState<string | null>(null);

  // Agent Orchestration State
  const [runningAgent, setRunningAgent] = useState<AgentType | null>(null);
  const [progressStage, setProgressStage] = useState(0);
  const [agentTasks, setAgentTasks] = useState<Record<AgentType, string>>({
    EXECUTIVE: AGENTS_META[0].defaultTask,
    FINANCE: AGENTS_META[1].defaultTask,
    INVENTORY: AGENTS_META[2].defaultTask,
    CUSTOMER: AGENTS_META[3].defaultTask,
    OPERATIONS: AGENTS_META[4].defaultTask,
  });
  const [latestResult, setLatestResult] = useState<AgentApiResponse | null>(null);
  const [agentErr, setAgentErr] = useState<string | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);

  const agentLastRunMap = useMemo(() => {
    const map = new Map<AgentType, AgentRun>();
    const sorted = [...dataset.agentRuns].sort((a, b) => (b.id > a.id ? 1 : -1));
    for (const r of sorted) {
      if (!map.has(r.agentType)) map.set(r.agentType, r);
    }
    return map;
  }, [dataset.agentRuns]);

  const sortedRuns = useMemo(
    () => [...dataset.agentRuns].sort((a, b) => (b.id > a.id ? 1 : -1)),
    [dataset.agentRuns],
  );

  const pendingRecsCount = useMemo(
    () => dataset.recommendations.filter((r) => r.status === 'PENDING').length,
    [dataset.recommendations],
  );

  const handleAskAssistant = async (qOverride?: string) => {
    const q = (qOverride ?? question).trim();
    if (!q) return;
    if (qOverride) setQuestion(qOverride);
    setAsking(true);
    setAssistantErr(null);
    try {
      const res = await apiPost<AssistantResponse>('/api/ai/assistant', {
        workspaceId: workspace.id,
        question: q,
        dataset,
      });
      setAssistantRes(res);
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'AI_ASSISTANT_QUERY',
        'assistant',
        `Asked: "${q}" (Tools: ${res.invokedTools.join(', ') || 'none'})`,
      );
      await onRefresh();
    } catch (err) {
      setAssistantErr(err instanceof Error ? err.message : 'Assistant request failed.');
    } finally {
      setAsking(false);
    }
  };

  const handleRunAgent = async (agentType: AgentType) => {
    if (!canExecuteAgent(agentType)) return;
    const task = agentTasks[agentType].trim().slice(0, 1000);
    if (task.length < 3) {
      setAgentErr('Task instruction must be at least 3 characters.');
      return;
    }

    setRunningAgent(agentType);
    setProgressStage(0);
    setAgentErr(null);

    const timer = window.setInterval(() => {
      setProgressStage((prev) => (prev < PROGRESS_STAGES.length - 2 ? prev + 1 : prev));
    }, 1100);

    const runId = makeId('run');
    try {
      setProgressStage(1);
      const res = await apiPost<AgentApiResponse>('/api/ai/agent', {
        workspaceId: workspace.id,
        agentType,
        task,
        dataset,
      });

      setProgressStage(4);
      setLatestResult(res);

      await saveWorkspaceDocument(workspace, 'agentRuns', runId, {
        agentType,
        modelUsed: (res.modelUsed || '').slice(0, 80),
        task,
        status: 'COMPLETED',
        durationMs: res.durationMs,
        invokedTools: (res.invokedTools || []).slice(0, 30),
        toolCallTrace: (res.toolCallTrace || []).slice(0, 30),
        delegatedSubRuns: (res.delegatedSubRuns || []).slice(0, 10),
        summary: (res.summary || 'Analysis completed.').slice(0, 5000),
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
          rationale: (rec.rationale || 'Evidence-backed proposal').slice(0, 2000),
          evidence: (rec.evidence || '').slice(0, 1000),
          proposedAction: (rec.proposedAction || '').slice(0, 1000),
          actionDomain: (rec.actionDomain || 'FINANCIAL_REVIEW').slice(0, 64),
          status: 'PENDING',
        });
      }

      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'AI_AGENT_RUN',
        runId,
        `${agentType} agent executed "${task}" (${res.invokedTools.length} tool calls, ${res.delegatedSubRuns.length} delegations)`,
      );
      await onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Agent execution failed.';
      setAgentErr(msg);
      try {
        await saveWorkspaceDocument(workspace, 'agentRuns', runId, {
          agentType,
          task,
          status: 'FAILED',
          summary: `Agent execution failed cleanly without fabricated outputs: ${msg}`.slice(0, 5000),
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
        // Keep primary error surfaced
      }
    } finally {
      window.clearInterval(timer);
      setRunningAgent(null);
    }
  };

  const handleRecommendationDecision = async (
    rec: Recommendation,
    decision: 'APPROVED' | 'REJECTED',
    stageFollowUpTask = false,
  ) => {
    if (!canApprove) return;
    setApprovalBusyId(rec.id);
    try {
      let executionNote =
        decision === 'APPROVED'
          ? 'Approved by authorized human operator; logged in audit center.'
          : 'Rejected by authorized human operator.';

      if (decision === 'APPROVED' && stageFollowUpTask) {
        const taskId = makeId('ops');
        await saveWorkspaceDocument(workspace, 'operationsTasks', taskId, {
          processName: rec.title.slice(0, 160),
          department: rec.agentType === 'FINANCE' ? 'Finance' : rec.agentType === 'INVENTORY' ? 'Supply Chain' : 'Operations',
          assignee: user.displayName || user.email || 'Workspace Owner',
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          status: 'ON_TRACK',
          isRepetitive: false,
        });
        executionNote = `Approved & staged safe operational follow-up task (${taskId}).`;
        await writeAuditLog(
          workspace.id,
          user,
          workspace.authorizedUids,
          'APPROVED_WORKFLOW_STAGED',
          taskId,
          `Staged OperationsTask "${rec.title}" from approved ${rec.agentType} recommendation`,
        );
      }

      await updateWorkspaceDocument(workspace.id, 'recommendations', rec.id, {
        status: decision,
        decidedBy: user.uid,
        executionNote: executionNote.slice(0, 500),
      });

      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        decision === 'APPROVED' ? 'RECOMMENDATION_APPROVED' : 'RECOMMENDATION_REJECTED',
        rec.id,
        `${decision} ${rec.agentType} recommendation: "${rec.title}"`,
      );
      await onRefresh();
    } finally {
      setApprovalBusyId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            AI Agent Command Center & Multi-Agent Orchestrator
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Five autonomous read-only Gemini agents, Executive multi-agent delegation, tool call inspector, and human-in-the-loop approvals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          {onOpenVoiceAssistant && (
            <button
              type="button"
              onClick={onOpenVoiceAssistant}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Executive Voice Assistant</span>
            </button>
          )}
          {onOpenDemoRunner && (
            <button
              type="button"
              onClick={onOpenDemoRunner}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Run 12-Step E2E Demo</span>
            </button>
          )}
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Read-Only Policy Enforced · Payments, Deletions & External Messages Blocked</span>
          </div>
        </div>
      </div>

      {/* Conversational Business Assistant */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold">Conversational Business Assistant</h2>
          <p className="text-xs text-slate-500">
            Queries verified workspace tools via Gemini function calling and returns evidence-grounded answers.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => handleAskAssistant(q)}
              disabled={asking}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAskAssistant();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about revenue, margins, stockouts, customer churn, or what-if impacts..."
            className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
          />
          <button
            type="submit"
            disabled={asking || !question.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            {asking ? 'Analyzing...' : 'Ask'}
          </button>
        </form>

        {assistantErr && (
          <div className="p-3 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{assistantErr}</span>
          </div>
        )}

        {assistantRes && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-500">
              <Wrench className="w-3.5 h-3.5" />
              <span>Backend tools called: {assistantRes.invokedTools.join(' · ') || 'None'}</span>
            </div>

            <div className="space-y-1">
              <div className="font-semibold text-indigo-600 dark:text-indigo-400">ANSWER</div>
              <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                {assistantRes.answer}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <div className="font-semibold text-slate-700 dark:text-slate-200">KEY FINDINGS</div>
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {assistantRes.keyFindings.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </div>

              <div className="space-y-1">
                <div className="font-semibold text-slate-700 dark:text-slate-200">RECOMMENDED ACTIONS</div>
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {assistantRes.recommendedActions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
            </div>

            {assistantRes.supportingData.length > 0 && (
              <div className="space-y-1">
                <div className="font-semibold text-slate-700 dark:text-slate-200">SUPPORTING DATA</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {assistantRes.supportingData.map((d, i) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                    >
                      <div className="text-[11px] text-slate-500">{d.metric}</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">{d.value}</div>
                      <div className="text-[10px] text-slate-400">{d.source}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-200">ASSUMPTIONS</div>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-500">
                  {assistantRes.assumptions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-200">CONFIDENCE & LIMITATIONS</div>
                <p className="text-slate-500">{assistantRes.confidenceAndLimitations}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 5 Specialized Agents + Live Status */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">
            Available Agents & Multi-Agent Orchestration
          </h2>
          <span className="text-xs text-slate-500 flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5" />
            Workspace: {workspace.id} · Your Role: {role}
          </span>
        </div>

        {/* Live Execution Progress Banner */}
        {runningAgent && (
          <div className="p-4 rounded-xl border border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-semibold text-indigo-800 dark:text-indigo-200">
                <Activity className="w-4 h-4 animate-pulse" />
                <span>
                  {runningAgent === 'EXECUTIVE'
                    ? 'Executive Agent orchestrating specialized domain agents...'
                    : `${runningAgent} Agent actively inspecting workspace records...`}
                </span>
              </div>
              <span className="font-mono text-indigo-700 dark:text-indigo-300">
                Stage {progressStage + 1}/{PROGRESS_STAGES.length}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              {PROGRESS_STAGES.map((label, idx) => (
                <div
                  key={label}
                  className={`p-2 rounded-lg border text-[11px] transition-colors ${
                    idx < progressStage
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : idx === progressStage
                        ? 'border-indigo-400 dark:border-indigo-700 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-200 font-medium'
                        : 'border-slate-200 dark:border-slate-800 text-slate-400'
                  }`}
                >
                  {label}
                </div>
              ))}
            </div>
          </div>
        )}

        {agentErr && (
          <div className="p-3.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Agent Execution Error</div>
              <div>{agentErr}</div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {AGENTS_META.map((agent) => {
            const isRunningThis = runningAgent === agent.type;
            const lastRun = agentLastRunMap.get(agent.type);
            const permitted = canExecuteAgent(agent.type);
            const statusLabel = isRunningThis
              ? agent.type === 'EXECUTIVE'
                ? 'ORCHESTRATING'
                : 'RUNNING'
              : lastRun?.status || 'IDLE';

            return (
              <div
                key={agent.type}
                className={`bg-white dark:bg-slate-900 border rounded-xl p-5 flex flex-col justify-between space-y-4 ${
                  agent.type === 'EXECUTIVE'
                    ? 'border-indigo-300 dark:border-indigo-800 md:col-span-2 xl:col-span-1'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bot className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <div>
                        <h3 className="font-display text-sm font-semibold">{agent.title}</h3>
                        <div className="text-[11px] text-slate-400">{agent.roleScope}</div>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border ${
                        isRunningThis
                          ? 'border-indigo-300 text-indigo-700 bg-indigo-50 dark:border-indigo-700 dark:text-indigo-300 dark:bg-indigo-950/50'
                          : statusLabel === 'COMPLETED'
                            ? 'border-emerald-300 text-emerald-700 bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:bg-emerald-950/40'
                            : statusLabel === 'FAILED'
                              ? 'border-red-300 text-red-700 bg-red-50 dark:border-red-800 dark:text-red-300 dark:bg-red-950/40'
                              : 'border-slate-200 text-slate-500 bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:bg-slate-950'
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {agent.responsibility}
                  </p>

                  <div className="text-[11px] font-mono text-slate-400 leading-relaxed">
                    Permitted Tools: {agent.tools.join(', ')}
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {agent.presets.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          setAgentTasks((prev) => ({ ...prev, [agent.type]: preset }))
                        }
                        className="text-[11px] px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-left cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <input
                    type="text"
                    value={agentTasks[agent.type]}
                    onChange={(e) =>
                      setAgentTasks((prev) => ({ ...prev, [agent.type]: e.target.value }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    disabled={!permitted || runningAgent !== null}
                    onClick={() => handleRunAgent(agent.type)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-indigo-600 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {isRunningThis
                      ? 'Executing Agent...'
                      : !permitted
                        ? `Restricted for ${role}`
                        : `Execute ${agent.type} Agent`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Active / Latest Execution Result & Tool Call Inspector */}
      {latestResult && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <h2 className="font-display text-base font-semibold">
                  Latest Execution Report — {latestResult.agentType} AGENT
                </h2>
              </div>
              <p className="text-xs text-slate-500">Task: {latestResult.task}</p>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono text-slate-500">
              <span>Model: {latestResult.modelUsed}</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {latestResult.durationMs} ms
              </span>
            </div>
          </div>

          <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
            {latestResult.summary}
          </p>

          {/* Epistemic Evidence Separation */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                OBSERVED FACTS (Verified Records)
              </div>
              {latestResult.observedFacts.length === 0 ? (
                <div className="text-slate-400">None reported.</div>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-300">
                  {latestResult.observedFacts.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="font-semibold text-indigo-700 dark:text-indigo-400">
                CONFIRMED CAUSES (Direct Evidence)
              </div>
              {latestResult.confirmedCauses.length === 0 ? (
                <div className="text-slate-400">No direct causal proof recorded yet.</div>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-300">
                  {latestResult.confirmedCauses.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="font-semibold text-sky-700 dark:text-sky-400">
                CORRELATIONS (Co-Occurring Signals)
              </div>
              {latestResult.correlations.length === 0 ? (
                <div className="text-slate-400">No notable correlations identified.</div>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-300">
                  {latestResult.correlations.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="font-semibold text-amber-700 dark:text-amber-400">
                HYPOTHESES (Requires Validation)
              </div>
              {latestResult.hypotheses.length === 0 ? (
                <div className="text-slate-400">None proposed.</div>
              ) : (
                <ul className="list-disc pl-4 space-y-1 text-slate-700 dark:text-slate-300">
                  {latestResult.hypotheses.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Executive Multi-Agent Delegation Tree */}
          {latestResult.delegatedSubRuns && latestResult.delegatedSubRuns.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <GitBranch className="w-3.5 h-3.5 text-indigo-500" />
                <span>DELEGATED SUB-AGENT REPORTS ({latestResult.delegatedSubRuns.length})</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {latestResult.delegatedSubRuns.map((sub, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                        {sub.agentType} SUB-AGENT
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {sub.status} · {sub.durationMs}ms
                      </span>
                    </div>
                    <div className="text-slate-500">Focus: {sub.task}</div>
                    <p className="text-slate-700 dark:text-slate-300">{sub.summary}</p>
                    <div className="text-[11px] font-mono text-slate-400">
                      Tools: {sub.invokedTools.join(', ') || 'None'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tool Call Trace Inspector */}
          {latestResult.toolCallTrace && latestResult.toolCallTrace.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Wrench className="w-3.5 h-3.5 text-slate-500" />
                <span>BACKEND TOOL CALL TRACE ({latestResult.toolCallTrace.length})</span>
              </div>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Tool Function</th>
                      <th className="px-3 py-2 text-left font-medium">Validated Arguments</th>
                      <th className="px-3 py-2 text-left font-medium">Status</th>
                      <th className="px-3 py-2 text-right font-medium">Duration</th>
                      <th className="px-3 py-2 text-left font-medium">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {latestResult.toolCallTrace.map((t, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-mono font-medium">{t.toolName}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                          {JSON.stringify(t.args)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`font-mono text-[11px] ${
                              t.status === 'SUCCESS' ? 'text-emerald-600' : 'text-red-600'
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-500">{t.durationMs}ms</td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{t.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="text-[11px] text-slate-500">
            Confidence & Limitations: {latestResult.confidenceNote}
          </div>
        </div>
      )}

      {/* Approval Requests & Execution Task History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold">
              Approval Queue & Safe Workflow Proposals ({pendingRecsCount} Pending)
            </h2>
          </div>

          <div className="space-y-3 max-h-[34rem] overflow-y-auto">
            {dataset.recommendations.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Execute an agent above to generate approval-gated workflow proposals.
              </p>
            ) : (
              dataset.recommendations.map((rec) => (
                <div
                  key={rec.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white">{rec.title}</span>
                      <div className="text-[11px] font-mono text-slate-400">
                        {rec.agentType} AGENT {rec.actionDomain ? `· ${rec.actionDomain}` : ''}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[11px] font-medium ${
                        rec.status === 'APPROVED'
                          ? 'text-emerald-600'
                          : rec.status === 'REJECTED'
                            ? 'text-red-600'
                            : 'text-amber-600'
                      }`}
                    >
                      {rec.status}
                    </span>
                  </div>

                  <p className="text-slate-600 dark:text-slate-300">{rec.rationale}</p>
                  {rec.proposedAction && (
                    <div className="text-[11px] text-indigo-700 dark:text-indigo-300">
                      Proposed Action: {rec.proposedAction}
                    </div>
                  )}
                  {rec.evidence && (
                    <div className="text-[11px] text-slate-500">Evidence: {rec.evidence}</div>
                  )}
                  {rec.executionNote && (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      Note: {rec.executionNote}
                    </div>
                  )}

                  {rec.status === 'PENDING' && canApprove && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={approvalBusyId === rec.id}
                        onClick={() => handleRecommendationDecision(rec, 'APPROVED', false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={approvalBusyId === rec.id}
                        onClick={() => handleRecommendationDecision(rec, 'APPROVED', true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        Approve & Stage Ops Task
                      </button>
                      <button
                        type="button"
                        disabled={approvalBusyId === rec.id}
                        onClick={() => handleRecommendationDecision(rec, 'REJECTED', false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3 h-3" />
                        Reject
                      </button>
                    </div>
                  )}
                  {rec.status === 'APPROVED' && canApprove && onRecordDecisionFromRecommendation && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => onRecordDecisionFromRecommendation(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                      >
                        Save to Decision Memory
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold">
            Agent Execution Task History ({sortedRuns.length})
          </h2>
          <div className="space-y-3 max-h-[34rem] overflow-y-auto">
            {sortedRuns.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No agent executions logged yet.</p>
            ) : (
              sortedRuns.map((run) => {
                const isExpanded = expandedRunId === run.id;
                return (
                  <div
                    key={run.id}
                    className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                          {run.agentType} AGENT
                        </span>
                        {run.durationMs !== undefined && (
                          <span className="font-mono text-[11px] text-slate-400">{run.durationMs}ms</span>
                        )}
                      </div>
                      <span
                        className={`font-mono text-[11px] ${
                          run.status === 'COMPLETED' ? 'text-emerald-600' : 'text-red-600'
                        }`}
                      >
                        {run.status}
                      </span>
                    </div>

                    <div className="text-slate-500">Task: {run.task}</div>
                    <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{run.summary}</p>
                    {run.errorMessage && (
                      <div className="text-red-600 dark:text-red-400">Error: {run.errorMessage}</div>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      <div className="text-[11px] font-mono text-slate-400 truncate max-w-xs">
                        Tools: {run.invokedTools?.join(', ') || 'None'}
                      </div>
                      <button
                        type="button"
                        onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                        className="inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        {isExpanded ? 'Hide Details' : 'Inspect Trace'}
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 text-[11px]">
                        {(run.observedFacts?.length || 0) > 0 && (
                          <div>
                            <div className="font-semibold text-slate-600 dark:text-slate-300">Observed Facts:</div>
                            <ul className="list-disc pl-4 text-slate-500">
                              {run.observedFacts!.map((f, idx) => (
                                <li key={idx}>{f}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {(run.confirmedCauses?.length || 0) > 0 && (
                          <div>
                            <div className="font-semibold text-indigo-600 dark:text-indigo-400">Confirmed Causes:</div>
                            <ul className="list-disc pl-4 text-slate-500">
                              {run.confirmedCauses!.map((c, idx) => (
                                <li key={idx}>{c}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {(run.toolCallTrace?.length || 0) > 0 && (
                          <div>
                            <div className="font-semibold text-slate-600 dark:text-slate-300">Tool Trace:</div>
                            {run.toolCallTrace!.map((t, idx) => (
                              <div key={idx} className="font-mono text-slate-500">
                                • {t.toolName} [{t.status}, {t.durationMs}ms] — {t.summary}
                              </div>
                            ))}
                          </div>
                        )}
                        {(run.delegatedSubRuns?.length || 0) > 0 && (
                          <div>
                            <div className="font-semibold text-slate-600 dark:text-slate-300">Delegated Sub-Agents:</div>
                            {run.delegatedSubRuns!.map((s, idx) => (
                              <div key={idx} className="text-slate-500">
                                • {s.agentType} ({s.status}): {s.summary}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
