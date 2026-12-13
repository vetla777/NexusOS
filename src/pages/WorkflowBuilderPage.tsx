import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  FileSearch,
  GitBranch,
  History,
  Link2,
  PauseCircle,
  Play,
  Plus,
  Rocket,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  UserRole,
  WorkflowApproval,
  WorkflowBranchType,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowExecution,
  WorkflowExecutionStep,
  WorkflowNode,
  WorkflowNodeType,
  WorkflowSuggestion,
  WorkflowTemplate,
  WorkflowTrigger,
  WorkflowVersion,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from '../lib/apiClient';
import {
  makeId,
  persistApprovalDecision,
  persistWorkflowExecutionOutput,
  saveWorkflowBundle,
  saveWorkflowSuggestions,
  updateWorkspaceDocument,
  writeAuditLog,
} from '../lib/workspaceService';
import { emitWorkspaceEvent } from '../lib/eventBusService';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

type BuilderTab = 'studio' | 'discovery' | 'simulator' | 'approvals' | 'executions';

interface ValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  requiresApprovalGates: string[];
}

interface WorkflowRunOutput {
  duplicatePrevented: boolean;
  execution: WorkflowExecution;
  steps: WorkflowExecutionStep[];
  createdApproval: WorkflowApproval | null;
  authorizedSideEffects: Array<{
    collection: 'purchaseOrders' | 'operationsTasks' | 'auditLogs';
    record: Record<string, unknown>;
    summary: string;
  }>;
}

const NODE_PALETTE: Array<{
  type: WorkflowNodeType;
  label: string;
  hint: string;
  accent: string;
}> = [
  { type: 'TRIGGER', label: 'Trigger', hint: 'Threshold / Invoice / Schedule', accent: 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40' },
  { type: 'VALIDATION', label: 'Validation', hint: 'Schema & field checks', accent: 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40' },
  { type: 'CONDITION', label: 'Condition', hint: 'TRUE / FALSE branching', accent: 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/40' },
  { type: 'ACTION', label: 'Action', hint: 'Lookup / Compute / Create PO', accent: 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40' },
  { type: 'APPROVAL', label: 'Approval Gate', hint: 'Human sign-off required', accent: 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/40' },
  { type: 'DELAY', label: 'Delay', hint: 'Timed wait checkpoint', accent: 'border-slate-500 bg-slate-100/80 dark:bg-slate-800/70' },
  { type: 'NOTIFICATION', label: 'Notification', hint: 'In-app / Ops alert', accent: 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/40' },
  { type: 'ERROR_HANDLER', label: 'Error Handler', hint: 'Catches ON_ERROR failure', accent: 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/40' },
];

const BRANCH_COLORS: Record<WorkflowBranchType, string> = {
  DEFAULT: '#64748b',
  TRUE: '#10b981',
  FALSE: '#f59e0b',
  ON_ERROR: '#ef4444',
  APPROVED: '#6366f1',
  REJECTED: '#dc2626',
};

function makeEmptyDraft(workspace: Workspace, user: User): WorkflowDefinition {
  const id = makeId('wf');
  return {
    id,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    name: 'New Automated Workflow',
    description: 'Configure trigger, checks, approval gates, and downstream actions.',
    status: 'DRAFT',
    version: 1,
    killSwitchActive: false,
    triggerType: 'MANUAL',
    nodes: [
      {
        id: 'n_trig_1',
        type: 'TRIGGER',
        label: 'Process Trigger',
        description: 'Starting trigger event for workflow execution.',
        config: { triggerType: 'MANUAL' },
        x: 60,
        y: 120,
      },
    ],
    edges: [],
    createdBy: user.uid,
  };
}

export function WorkflowBuilderPage({ workspace, user, role, dataset, onRefresh }: Props) {
  const canOperate = role !== 'VIEWER';
  const savedWorkflows = dataset.workflowDefinitions || [];
  const executions = dataset.workflowExecutions || [];
  const executionSteps = dataset.workflowExecutionSteps || [];
  const approvals = dataset.workflowApprovals || [];
  const savedSuggestions = dataset.workflowSuggestions || [];

  const [tab, setTab] = useState<BuilderTab>('studio');
  const [draft, setDraft] = useState<WorkflowDefinition>(() =>
    savedWorkflows[0] ? { ...savedWorkflows[0] } : makeEmptyDraft(workspace, user),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    () => (savedWorkflows[0]?.nodes[0]?.id || 'n_trig_1'),
  );
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null);
  const [linkBranch, setLinkBranch] = useState<WorkflowBranchType>('DEFAULT');

  const [aiPrompt, setAiPrompt] = useState(
    'Every time inventory goes below 100 units, check product and supplier reliability, calculate reorder quantity, ask manager approval, and create a purchase order.',
  );
  const [sopText, setSopText] = useState('');
  const [aiAuditReport, setAiAuditReport] = useState<{
    explanation: string;
    missingSteps: string[];
    errorHandlingRecommendations: string[];
    approvalSafetyAssessment: string;
  } | null>(null);
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [missingHints, setMissingHints] = useState<string[]>([]);

  const [discoveredSuggestions, setDiscoveredSuggestions] = useState<WorkflowSuggestion[]>([]);
  const [starterTemplates, setStarterTemplates] = useState<WorkflowTemplate[]>([]);

  const [simPayloadText, setSimPayloadText] = useState(
    JSON.stringify(
      {
        sku: dataset.inventory[0]?.sku || 'SKU-101',
        quantityOnHand: 42,
        invoiceAmount: 14200,
        poAmount: 12000,
        discrepancyFound: true,
      },
      null,
      2,
    ),
  );
  const [simResult, setSimResult] = useState<WorkflowRunOutput | null>(null);

  const [livePayloadText, setLivePayloadText] = useState(
    JSON.stringify(
      {
        sku: dataset.inventory[0]?.sku || 'SKU-101',
        quantityOnHand: 38,
        invoiceAmount: 12500,
        poAmount: 11000,
        discrepancyFound: true,
      },
      null,
      2,
    ),
  );
  const [idempotencyKey, setIdempotencyKey] = useState(() => `run_${Date.now().toString(36)}`);
  const [expandedExecId, setExpandedExecId] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Canvas drag state
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const dragOffset = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  // Sync draft selection when switching workspaces
  useEffect(() => {
    if (draft.workspaceId !== workspace.id) {
      const next = savedWorkflows[0] ? { ...savedWorkflows[0] } : makeEmptyDraft(workspace, user);
      setDraft(next);
      setSelectedNodeId(next.nodes[0]?.id || '');
      setValidation(null);
      setSimResult(null);
      setAiAuditReport(null);
    }
  }, [workspace, user, savedWorkflows, draft.workspaceId]);

  const selectedNode = useMemo(
    () => draft.nodes.find((n) => n.id === selectedNodeId) || null,
    [draft.nodes, selectedNodeId],
  );

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'PENDING' || a.status === 'CHANGES_REQUESTED'),
    [approvals],
  );

  const decidedApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'APPROVED' || a.status === 'REJECTED'),
    [approvals],
  );

  const mergedSuggestions = useMemo(() => {
    const map = new Map<string, WorkflowSuggestion>();
    for (const s of [...savedSuggestions, ...discoveredSuggestions]) {
      map.set(s.id, s);
    }
    return Array.from(map.values());
  }, [savedSuggestions, discoveredSuggestions]);

  const parseJsonPayload = (raw: string): Record<string, unknown> => {
    try {
      const parsed = JSON.parse(raw || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Trigger payload must be a valid JSON object.');
      }
      return parsed as Record<string, unknown>;
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : 'Invalid JSON trigger payload.');
    }
  };

  // --- Studio Actions ---
  const addNodeToCanvas = (type: WorkflowNodeType, x?: number, y?: number) => {
    const idx = draft.nodes.length + 1;
    const defaultLabel = NODE_PALETTE.find((p) => p.type === type)?.label || type;
    const newNode: WorkflowNode = {
      id: makeId('node'),
      type,
      label: `${defaultLabel} ${idx}`,
      description: '',
      config:
        type === 'TRIGGER'
          ? { triggerType: 'MANUAL' }
          : type === 'APPROVAL'
            ? { approverRole: 'OPERATIONS_MANAGER', actionDomain: 'PURCHASE_ORDER', requiresApproval: true }
            : type === 'CONDITION'
              ? { conditionField: 'discrepancyFound', conditionOperator: 'eq', conditionValue: 'true' }
              : type === 'DELAY'
                ? { delaySeconds: 10 }
                : type === 'NOTIFICATION' || type === 'ERROR_HANDLER'
                  ? { notificationChannel: 'IN_APP' }
                  : { actionType: 'FETCH_PRODUCT_INFO', actionDomain: 'READ_ONLY_CHECK', retryCount: 1 },
      x: Math.max(20, Math.min(1150, Math.round(x ?? 80 + ((idx - 1) % 4) * 230))),
      y: Math.max(20, Math.min(440, Math.round(y ?? 80 + Math.floor((idx - 1) / 4) * 140))),
    };

    const nextEdges = [...draft.edges];
    if (selectedNodeId && draft.nodes.some((n) => n.id === selectedNodeId)) {
      nextEdges.push({
        id: makeId('edge'),
        sourceNodeId: selectedNodeId,
        targetNodeId: newNode.id,
        branch: draft.nodes.find((n) => n.id === selectedNodeId)?.type === 'APPROVAL' ? 'APPROVED' : 'DEFAULT',
      });
    }
    setDraft((prev) => ({
      ...prev,
      nodes: [...prev.nodes, newNode],
      edges: nextEdges,
    }));
    setSelectedNodeId(newNode.id);
    setStatusMsg(`Added ${defaultLabel} node to canvas.`);
  };

  const updateSelectedNode = (patch: Partial<WorkflowNode>) => {
    if (!selectedNode) return;
    setDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)),
    }));
  };

  const deleteSelectedNode = () => {
    if (!selectedNode) return;
    if (draft.nodes.length <= 1) {
      setErrorMsg('A workflow must keep at least one node.');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== selectedNode.id),
      edges: prev.edges.filter((e) => e.sourceNodeId !== selectedNode.id && e.targetNodeId !== selectedNode.id),
    }));
    setSelectedNodeId('');
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!draggingNodeId || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = Math.max(12, Math.min(rect.width - 196, e.clientX - rect.left - dragOffset.current.dx));
    const ny = Math.max(12, Math.min(rect.height - 86, e.clientY - rect.top - dragOffset.current.dy));
    setDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === draggingNodeId ? { ...n, x: Math.round(nx), y: Math.round(ny) } : n)),
    }));
  };

  const handleNodeClick = (nodeId: string) => {
    if (linkSourceId) {
      if (linkSourceId !== nodeId) {
        const exists = draft.edges.some(
          (e) => e.sourceNodeId === linkSourceId && e.targetNodeId === nodeId && e.branch === linkBranch,
        );
        if (!exists) {
          setDraft((prev) => ({
            ...prev,
            edges: [
              ...prev.edges,
              {
                id: makeId('edge'),
                sourceNodeId: linkSourceId,
                targetNodeId: nodeId,
                branch: linkBranch,
                label: linkBranch !== 'DEFAULT' ? linkBranch : undefined,
              },
            ],
          }));
          setStatusMsg(`Connected nodes via ${linkBranch} branch.`);
        }
      }
      setLinkSourceId(null);
    } else {
      setSelectedNodeId(nodeId);
    }
  };

  const handleGenerateAiWorkflow = async () => {
    if (!canOperate) return;
    setBusyAction('ai-generate');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiPost<{
        workflow: WorkflowDefinition;
        validation: ValidationReport;
        missingSteps: string[];
        errorHandlingSuggestions: string[];
        modelUsed: string;
      }>('/api/workflows/generate', {
        workspaceId: workspace.id,
        prompt: aiPrompt,
        sopText: sopText || undefined,
        dataset,
      });
      setDraft(res.workflow);
      setSelectedNodeId(res.workflow.nodes[0]?.id || '');
      setValidation(res.validation);
      setMissingHints([...res.missingSteps, ...res.errorHandlingSuggestions]);
      setStatusMsg(`AI generated "${res.workflow.name}" (${res.workflow.nodes.length} nodes) via ${res.modelUsed}. Review and save or test in Simulator.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI workflow generation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExplainWithAi = async () => {
    setBusyAction('ai-explain');
    setErrorMsg(null);
    try {
      const res = await apiPost<{
        explanation: string;
        missingSteps: string[];
        errorHandlingRecommendations: string[];
        approvalSafetyAssessment: string;
      }>('/api/workflows/explain', {
        workspaceId: workspace.id,
        workflow: draft,
        dataset,
      });
      setAiAuditReport(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Workflow AI audit failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleValidateDraft = async (): Promise<ValidationReport | null> => {
    setBusyAction('validate');
    setErrorMsg(null);
    try {
      const res = await apiPost<{ validation: ValidationReport }>('/api/workflows/validate', {
        workspaceId: workspace.id,
        action: 'VALIDATE',
        name: draft.name,
        nodes: draft.nodes,
        edges: draft.edges,
      });
      setValidation(res.validation);
      return res.validation;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Validation failed.');
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDraft = async () => {
    if (!canOperate) return;
    setBusyAction('save');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const exists = savedWorkflows.some((w) => w.id === draft.id);
      const triggerNode = draft.nodes.find((n) => n.type === 'TRIGGER');
      const trigObj: WorkflowTrigger = {
        id: `wft_${draft.id}`,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        workflowId: draft.id,
        workflowName: draft.name,
        triggerType: triggerNode?.config?.triggerType || draft.triggerType || 'MANUAL',
        eventPattern: triggerNode?.config?.thresholdField || draft.triggerType || 'MANUAL',
        ...(typeof triggerNode?.config?.thresholdValue === 'number'
          ? { thresholdValue: triggerNode.config.thresholdValue }
          : {}),
        enabled: draft.status === 'PUBLISHED' && !draft.killSwitchActive,
      };
      const verSnap: WorkflowVersion | undefined = !exists
        ? {
            id: makeId('wfv'),
            workspaceId: workspace.id,
            ownerId: workspace.ownerId,
            authorizedUids: workspace.authorizedUids,
            workflowId: draft.id,
            version: draft.version || 1,
            name: draft.name,
            nodes: draft.nodes,
            edges: draft.edges,
            changeNote: 'Saved workflow draft',
            createdBy: user.uid,
          }
        : undefined;

      await saveWorkflowBundle(workspace, user, draft, verSnap, trigObj);
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        exists ? 'WORKFLOW_UPDATED' : 'WORKFLOW_CREATED',
        draft.id,
        `Saved workflow "${draft.name}" (${draft.nodes.length} nodes, status ${draft.status}).`,
      );
      await onRefresh();
      setStatusMsg(`Saved workflow "${draft.name}" to workspace.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save workflow.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePublishWorkflow = async () => {
    if (!canOperate) return;
    setBusyAction('publish');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiPost<{
        workflow: WorkflowDefinition;
        versionSnapshot: WorkflowVersion;
        validation: ValidationReport;
      }>('/api/workflows/validate', {
        workspaceId: workspace.id,
        action: 'PUBLISH',
        existingWorkflow: draft,
      });
      setValidation(res.validation);
      setDraft(res.workflow);
      const triggerNode = res.workflow.nodes.find((n) => n.type === 'TRIGGER');
      const trigObj: WorkflowTrigger = {
        id: `wft_${res.workflow.id}`,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        workflowId: res.workflow.id,
        workflowName: res.workflow.name,
        triggerType: res.workflow.triggerType,
        eventPattern: triggerNode?.config?.thresholdField || res.workflow.triggerType,
        ...(typeof triggerNode?.config?.thresholdValue === 'number'
          ? { thresholdValue: triggerNode.config.thresholdValue }
          : {}),
        enabled: true,
      };
      await saveWorkflowBundle(workspace, user, res.workflow, res.versionSnapshot, trigObj);
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'WORKFLOW_PUBLISHED',
        res.workflow.id,
        `Published workflow "${res.workflow.name}" v${res.workflow.version}.`,
      );
      await onRefresh();
      setStatusMsg(`Published "${res.workflow.name}" v${res.workflow.version}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to publish workflow.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleKillSwitch = async (targetWf: WorkflowDefinition) => {
    if (!canOperate) return;
    setBusyAction(`pause-${targetWf.id}`);
    setErrorMsg(null);
    try {
      if (!targetWf.killSwitchActive && targetWf.status !== 'PAUSED') {
        const res = await apiPost<{
          workflow: WorkflowDefinition;
          pausedExecution: WorkflowExecution | null;
        }>('/api/workflows/pause', {
          workspaceId: workspace.id,
          workflow: targetWf,
          activeExecution: executions.find(
            (e) => e.workflowId === targetWf.id && ['RUNNING', 'WAITING_APPROVAL'].includes(e.status),
          ) || null,
        });
        await saveWorkflowBundle(workspace, user, res.workflow);
        if (res.pausedExecution) {
          await updateWorkspaceDocument(workspace.id, 'workflowExecutions', res.pausedExecution.id, {
            status: 'PAUSED',
            errorMessage: res.pausedExecution.errorMessage || 'Paused via kill switch',
          });
        }
        await writeAuditLog(
          workspace.id,
          user,
          workspace.authorizedUids,
          'WORKFLOW_KILL_SWITCH_PAUSED',
          targetWf.id,
          `Activated emergency kill switch on "${targetWf.name}".`,
        );
        if (draft.id === targetWf.id) setDraft(res.workflow);
        setStatusMsg(`Kill switch activated: "${targetWf.name}" is now PAUSED.`);
      } else {
        const resumedWf: WorkflowDefinition = {
          ...targetWf,
          killSwitchActive: false,
          status: targetWf.version > 1 ? 'PUBLISHED' : 'DRAFT',
        };
        await saveWorkflowBundle(workspace, user, resumedWf);
        await writeAuditLog(
          workspace.id,
          user,
          workspace.authorizedUids,
          'WORKFLOW_RESUMED_ACTIVE',
          targetWf.id,
          `Cleared kill switch on "${targetWf.name}".`,
        );
        if (draft.id === targetWf.id) setDraft(resumedWf);
        setStatusMsg(`Kill switch cleared for "${targetWf.name}".`);
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update workflow pause state.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiscoverOpportunities = async () => {
    setBusyAction('discover');
    setErrorMsg(null);
    try {
      const res = await apiPost<{
        suggestions: WorkflowSuggestion[];
        templates: WorkflowTemplate[];
      }>('/api/workflows/discover', {
        workspaceId: workspace.id,
        uploadedSopText: sopText || undefined,
        dataset,
      });
      setDiscoveredSuggestions(res.suggestions);
      setStarterTemplates(res.templates);
      if (canOperate && res.suggestions.length > 0) {
        await saveWorkflowSuggestions(workspace, res.suggestions);
        await onRefresh();
      }
      setStatusMsg(`Discovered ${res.suggestions.length} workflow automation opportunities from authorized workspace records.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Process discovery failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadSuggestionAsDraft = async (sug: WorkflowSuggestion) => {
    const newDraft: WorkflowDefinition = {
      id: makeId('wf'),
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      name: sug.title.slice(0, 160),
      description: sug.processDescription,
      status: 'DRAFT',
      version: 1,
      killSwitchActive: false,
      triggerType: sug.suggestedNodes.find((n) => n.type === 'TRIGGER')?.config?.triggerType || 'MANUAL',
      nodes: sug.suggestedNodes,
      edges: sug.suggestedEdges,
      aiExplanation: `${sug.automationOpportunity} (Evidence: ${sug.sourceEvidence})`,
      createdBy: user.uid,
    };
    setDraft(newDraft);
    setSelectedNodeId(newDraft.nodes[0]?.id || '');
    setTab('studio');
    if (canOperate && savedSuggestions.some((s) => s.id === sug.id)) {
      await updateWorkspaceDocument(workspace.id, 'workflowSuggestions', sug.id, { status: 'ACCEPTED' });
      await onRefresh();
    }
    setStatusMsg(`Loaded "${newDraft.name}" into Visual Studio as an editable draft.`);
  };

  const handleLoadTemplate = (tpl: WorkflowTemplate) => {
    const newDraft: WorkflowDefinition = {
      id: makeId('wf'),
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      name: tpl.name,
      description: tpl.description,
      status: 'DRAFT',
      version: 1,
      killSwitchActive: false,
      triggerType: tpl.nodes.find((n) => n.type === 'TRIGGER')?.config?.triggerType || 'MANUAL',
      nodes: tpl.nodes,
      edges: tpl.edges,
      createdBy: user.uid,
    };
    setDraft(newDraft);
    setSelectedNodeId(newDraft.nodes[0]?.id || '');
    setTab('studio');
    setStatusMsg(`Loaded starter template "${tpl.name}" into Visual Studio.`);
  };

  const handleRunSimulation = async () => {
    setBusyAction('simulate');
    setErrorMsg(null);
    try {
      const payload = parseJsonPayload(simPayloadText);
      const res = await apiPost<WorkflowRunOutput>('/api/workflows/simulate', {
        workspaceId: workspace.id,
        workflow: draft,
        triggerPayload: payload,
        dataset,
      });
      setSimResult(res);
      setStatusMsg(`Dry-run completed (${res.execution.status}) with zero real-world mutations.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteLive = async (overrideKey?: string) => {
    if (!canOperate) return;
    setBusyAction('execute');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const payload = parseJsonPayload(livePayloadText);
      // Ensure the workflow exists in savedWorkflows first if modified
      if (!savedWorkflows.some((w) => w.id === draft.id)) {
        await saveWorkflowBundle(workspace, user, draft);
      }
      const keyToUse = (overrideKey ?? idempotencyKey).trim() || makeId('idem');
      const res = await apiPost<WorkflowRunOutput>('/api/workflows/execute', {
        workspaceId: workspace.id,
        workflow: draft,
        triggerPayload: payload,
        idempotencyKey: keyToUse,
        dataset,
      });

      if (res.duplicatePrevented) {
        setStatusMsg(`Idempotency guard prevented duplicate execution for key "${keyToUse}" (existing run ${res.execution.id}).`);
        return;
      }

      await persistWorkflowExecutionOutput(
        workspace,
        user,
        res.execution,
        res.steps,
        res.createdApproval,
        res.authorizedSideEffects,
        false,
      );
      if (res.createdApproval) {
        void emitWorkspaceEvent({
          workspace,
          user,
          dataset,
          eventType: 'workflow.approval.requested',
          sourceEntity: 'WorkflowApproval',
          sourceEntityId: res.createdApproval.id,
          idempotencyKey: `${workspace.id}:wf_approval:${res.createdApproval.id}`,
          payload: {
            workflowId: draft.id,
            workflowName: draft.name,
            actionTitle: res.createdApproval.actionTitle,
            executionId: res.execution.id,
          },
        });
      }
      await onRefresh();
      setExpandedExecId(res.execution.id);
      if (res.createdApproval) {
        setStatusMsg(`Execution paused for Human Approval (${res.createdApproval.actionTitle}). Review in Approval Center.`);
      } else {
        setStatusMsg(`Live execution ${res.execution.id} finished with status ${res.execution.status}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Live execution failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprovalDecision = async (
    approval: WorkflowApproval,
    decision: 'APPROVE' | 'REJECT' | 'CHANGES_REQUESTED',
  ) => {
    if (!canOperate) return;
    const wf = savedWorkflows.find((w) => w.id === approval.workflowId) || draft;
    const exec = executions.find((e) => e.id === approval.executionId);
    if (!exec) {
      setErrorMsg(`Parent execution ${approval.executionId} could not be found in workspace records.`);
      return;
    }
    setBusyAction(`decide-${approval.id}`);
    setErrorMsg(null);
    try {
      const note = decisionNotes[approval.id] || '';
      if (decision === 'APPROVE') {
        const res = await apiPost<{
          updatedApproval: WorkflowApproval;
          resumeResult: WorkflowRunOutput;
        }>('/api/workflows/approve', {
          workspaceId: workspace.id,
          approval,
          workflow: wf,
          execution: exec,
          dataset,
          decisionNote: note,
        });
        await persistApprovalDecision(
          workspace,
          user,
          res.updatedApproval,
          res.resumeResult.execution,
          res.resumeResult.steps,
          res.resumeResult.authorizedSideEffects,
        );
        setStatusMsg(
          `Approved "${approval.actionTitle}". Authorized ${res.resumeResult.authorizedSideEffects.length} business action(s).`,
        );
      } else {
        const res = await apiPost<{
          updatedApproval: WorkflowApproval;
          updatedExecution: WorkflowExecution;
        }>('/api/workflows/reject', {
          workspaceId: workspace.id,
          approval,
          execution: exec,
          decisionNote: note,
          requestChanges: decision === 'CHANGES_REQUESTED',
        });
        await persistApprovalDecision(workspace, user, res.updatedApproval, res.updatedExecution, [], []);
        setStatusMsg(
          decision === 'CHANGES_REQUESTED'
            ? `Requested changes on "${approval.actionTitle}"; execution paused.`
            : `Rejected "${approval.actionTitle}"; execution cancelled with zero side effects.`,
        );
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval decision failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSopFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setSopText(text.slice(0, 15000));
    setStatusMsg(`Loaded SOP file "${file.name}" (${text.length} chars) for explicit authorized analysis.`);
  };

  // Load templates lazily when opening Executions or Discovery tab
  useEffect(() => {
    if ((tab === 'executions' || tab === 'discovery') && starterTemplates.length === 0) {
      apiPost<{ suggestions: WorkflowSuggestion[]; templates: WorkflowTemplate[] }>('/api/workflows/discover', {
        workspaceId: workspace.id,
        dataset,
      })
        .then((res) => setStarterTemplates(res.templates))
        .catch(() => {
          // Ignore silent background load error
        });
    }
  }, [tab, starterTemplates.length, workspace.id, dataset]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-semibold tracking-tight text-slate-900 dark:text-white">
            Autonomous Workflow Builder
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Design deterministic workflows visually or with AI, discover automation candidates from authorized records, simulate dry runs, and enforce human approval gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingApprovals.length > 0 && (
            <button
              type="button"
              onClick={() => setTab('approvals')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{pendingApprovals.length} Pending Approval{pendingApprovals.length > 1 ? 's' : ''}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => handleToggleKillSwitch(draft)}
            disabled={!canOperate || busyAction === `pause-${draft.id}`}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50 ${
              draft.killSwitchActive || draft.status === 'PAUSED'
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-rose-600 text-white hover:bg-rose-700'
            }`}
          >
            <PauseCircle className="w-3.5 h-3.5" />
            <span>{draft.killSwitchActive || draft.status === 'PAUSED' ? 'Clear Kill Switch' : 'Pause / Kill Switch'}</span>
          </button>
        </div>
      </div>

      {/* Global Alerts */}
      {errorMsg && (
        <div role="alert" className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline cursor-pointer">Dismiss</button>
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="underline cursor-pointer">Dismiss</button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            { id: 'studio', label: 'Visual Workflow Studio', icon: GitBranch },
            { id: 'discovery', label: 'Process Discovery', icon: FileSearch },
            { id: 'simulator', label: 'Dry-Run Simulator', icon: Play },
            { id: 'approvals', label: `Human Approval Center (${pendingApprovals.length})`, icon: ShieldCheck },
            { id: 'executions', label: `Executions & Templates (${executions.length})`, icon: History },
          ] as Array<{ id: BuilderTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: VISUAL STUDIO */}
      {tab === 'studio' && (
        <div className="space-y-4">
          {/* Natural Language AI Workflow Generator */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Natural-Language AI Workflow Generator
                </h2>
              </div>
              <span className="text-[11px] text-slate-500">
                Outputs strict approved nodes only · Mandatory approval gates before sensitive actions
              </span>
            </div>
            <div className="flex flex-col lg:flex-row gap-2.5">
              <textarea
                rows={2}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                disabled={!canOperate}
                placeholder="Describe any process in plain English..."
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <div className="flex flex-wrap lg:flex-col gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleGenerateAiWorkflow}
                  disabled={!canOperate || busyAction === 'ai-generate'}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{busyAction === 'ai-generate' ? 'Generating...' : 'Generate Workflow'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExplainWithAi}
                  disabled={busyAction === 'ai-explain'}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Bot className="w-3.5 h-3.5" />
                  <span>{busyAction === 'ai-explain' ? 'Auditing...' : 'AI Explain & Audit'}</span>
                </button>
              </div>
            </div>
            {missingHints.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                <div className="font-semibold">AI Suggested Steps & Error-Handling Improvements:</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {missingHints.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
            {aiAuditReport && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
                <div className="font-semibold text-slate-900 dark:text-white">AI Reliability & Safety Audit</div>
                <p className="text-slate-700 dark:text-slate-300">{aiAuditReport.explanation}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div>
                    <div className="font-medium text-amber-700 dark:text-amber-400">Missing Steps Identified</div>
                    <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400">
                      {aiAuditReport.missingSteps.length > 0 ? (
                        aiAuditReport.missingSteps.map((m, idx) => <li key={idx}>{m}</li>)
                      ) : (
                        <li>No missing steps detected.</li>
                      )}
                    </ul>
                  </div>
                  <div>
                    <div className="font-medium text-indigo-700 dark:text-indigo-400">Error-Handling Recommendations</div>
                    <ul className="list-disc pl-4 text-slate-600 dark:text-slate-400">
                      {aiAuditReport.errorHandlingRecommendations.map((r, idx) => (
                        <li key={idx}>{r}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500">Approval Policy: {aiAuditReport.approvalSafetyAssessment}</div>
              </div>
            )}
          </div>

          {/* Workflow Selector & Lifecycle Controls */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Select workflow"
                value={savedWorkflows.some((w) => w.id === draft.id) ? draft.id : ''}
                onChange={(e) => {
                  const found = savedWorkflows.find((w) => w.id === e.target.value);
                  if (found) {
                    setDraft({ ...found });
                    setSelectedNodeId(found.nodes[0]?.id || '');
                    setValidation(null);
                  }
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="">-- Current Unsaved Draft --</option>
                {savedWorkflows.map((wf) => (
                  <option key={wf.id} value={wf.id}>
                    {wf.name} (v{wf.version} · {wf.status})
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Workflow name"
                value={draft.name}
                disabled={!canOperate}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium min-w-[220px]"
              />
              <span className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-medium">
                {draft.status} · v{draft.version}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const fresh = makeEmptyDraft(workspace, user);
                  setDraft(fresh);
                  setSelectedNodeId(fresh.nodes[0].id);
                  setValidation(null);
                }}
                disabled={!canOperate}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const copyWf: WorkflowDefinition = {
                    ...draft,
                    id: makeId('wf'),
                    name: `${draft.name} (Copy)`,
                    status: 'DRAFT',
                    version: 1,
                    killSwitchActive: false,
                  };
                  setDraft(copyWf);
                  setStatusMsg(`Duplicated workflow draft as "${copyWf.name}".`);
                }}
                disabled={!canOperate}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                onClick={handleValidateDraft}
                disabled={busyAction === 'validate'}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-sky-600" />
                <span>Validate</span>
              </button>
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={!canOperate || busyAction === 'save'}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 dark:bg-slate-700 text-white text-xs font-medium hover:bg-slate-700 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{busyAction === 'save' ? 'Saving...' : 'Save Draft'}</span>
              </button>
              <button
                type="button"
                onClick={handlePublishWorkflow}
                disabled={!canOperate || busyAction === 'publish'}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>{busyAction === 'publish' ? 'Publishing...' : 'Publish'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('simulator')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Test Dry Run</span>
              </button>
            </div>
          </div>

          {validation && (
            <div
              className={`p-3 rounded-xl border text-xs space-y-1 ${
                validation.valid
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
              }`}
            >
              <div className="font-semibold">
                {validation.valid ? 'Workflow DAG Validated — Ready to Publish or Execute' : 'Validation Issues Detected'}
              </div>
              {validation.errors.map((er, i) => (
                <div key={i}>• {er}</div>
              ))}
              {validation.warnings.map((wn, i) => (
                <div key={i} className="text-amber-700 dark:text-amber-300">Warning: {wn}</div>
              ))}
            </div>
          )}

          {/* Main 3-Pane Visual Designer */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left Palette */}
            <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">Node Palette</div>
              <p className="text-[11px] text-slate-500">Click or drag onto canvas</p>
              <div className="space-y-1.5">
                {NODE_PALETTE.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    draggable={canOperate}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/nexus-node-type', item.type);
                    }}
                    onClick={() => addNodeToCanvas(item.type)}
                    disabled={!canOperate}
                    className={`w-full text-left p-2 rounded-lg border-l-4 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50 ${item.accent}`}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">{item.label}</div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">{item.hint}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Interactive SVG + Draggable Node Canvas */}
            <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Interactive DAG Canvas ({draft.nodes.length} nodes · {draft.edges.length} connections)
                </span>
                <div className="flex items-center gap-2 text-xs">
                  {linkSourceId ? (
                    <span className="text-indigo-600 dark:text-indigo-400 font-medium">
                      Click target node to connect ({linkBranch}) ·{' '}
                      <button type="button" onClick={() => setLinkSourceId(null)} className="underline cursor-pointer">
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <>
                      <select
                        aria-label="Edge branch type"
                        value={linkBranch}
                        onChange={(e) => setLinkBranch(e.target.value as WorkflowBranchType)}
                        className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px]"
                      >
                        <option value="DEFAULT">Branch: DEFAULT</option>
                        <option value="TRUE">Branch: TRUE</option>
                        <option value="FALSE">Branch: FALSE</option>
                        <option value="APPROVED">Branch: APPROVED</option>
                        <option value="REJECTED">Branch: REJECTED</option>
                        <option value="ON_ERROR">Branch: ON_ERROR</option>
                      </select>
                      <button
                        type="button"
                        disabled={!canOperate || !selectedNode}
                        onClick={() => selectedNode && setLinkSourceId(selectedNode.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-indigo-300 dark:border-indigo-700 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer disabled:opacity-50"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Connect From Selected</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div
                ref={canvasRef}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const nodeType = e.dataTransfer.getData('application/nexus-node-type') as WorkflowNodeType;
                  if (nodeType && canvasRef.current) {
                    const rect = canvasRef.current.getBoundingClientRect();
                    addNodeToCanvas(nodeType, e.clientX - rect.left - 80, e.clientY - rect.top - 32);
                  }
                }}
                onMouseMove={handleCanvasMouseMove}
                onMouseUp={() => setDraggingNodeId(null)}
                onMouseLeave={() => setDraggingNodeId(null)}
                className="relative w-full h-[520px] overflow-auto rounded-lg bg-slate-50 dark:bg-slate-950 border border-dashed border-slate-300 dark:border-slate-700 select-none"
                style={{
                  backgroundImage: 'radial-gradient(circle, rgba(148,163,184,0.28) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
              >
                <div className="relative min-w-[1280px] min-h-[500px]">
                  <svg className="absolute inset-0 w-full h-full pointer-events-none">
                    <defs>
                      <marker id="wf-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                        <path d="M0,1 L7,4 L0,7 Z" fill="#64748b" />
                      </marker>
                    </defs>
                    {draft.edges.map((edge) => {
                      const src = draft.nodes.find((n) => n.id === edge.sourceNodeId);
                      const tgt = draft.nodes.find((n) => n.id === edge.targetNodeId);
                      if (!src || !tgt) return null;
                      const x1 = src.x + 178;
                      const y1 = src.y + 38;
                      const x2 = tgt.x;
                      const y2 = tgt.y + 38;
                      const cx = (x1 + x2) / 2;
                      const color = BRANCH_COLORS[edge.branch] || '#64748b';
                      return (
                        <g key={edge.id}>
                          <path
                            d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                            fill="none"
                            stroke={color}
                            strokeWidth={2}
                            strokeDasharray={edge.branch === 'ON_ERROR' ? '5 3' : undefined}
                            markerEnd="url(#wf-arrow)"
                          />
                          {(edge.branch !== 'DEFAULT' || edge.label) && (
                            <text
                              x={cx}
                              y={(y1 + y2) / 2 - 6}
                              textAnchor="middle"
                              fontSize="10"
                              fontWeight="600"
                              fill={color}
                            >
                              {edge.label || edge.branch}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>

                  {draft.nodes.map((node) => {
                    const palette = NODE_PALETTE.find((p) => p.type === node.type);
                    const isSelected = node.id === selectedNodeId;
                    const isLinkSrc = node.id === linkSourceId;
                    return (
                      <div
                        key={node.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleNodeClick(node.id)}
                        onMouseDown={(e) => {
                          if (!canOperate) return;
                          const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
                          dragOffset.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
                          setDraggingNodeId(node.id);
                        }}
                        style={{ left: `${node.x}px`, top: `${node.y}px` }}
                        className={`absolute w-[178px] rounded-lg border-l-4 border p-2.5 shadow-sm transition-shadow cursor-grab active:cursor-grabbing ${
                          palette?.accent || 'border-slate-400 bg-white dark:bg-slate-900'
                        } ${
                          isLinkSrc
                            ? 'ring-2 ring-indigo-500 border-indigo-500'
                            : isSelected
                              ? 'ring-2 ring-indigo-500 border-slate-400 dark:border-slate-500 shadow-md'
                              : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {node.type}
                          </span>
                          {node.config?.simulateFailure && (
                            <span className="text-[9px] px-1 rounded bg-rose-600 text-white">FAIL TEST</span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                          {node.label}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {node.config?.actionType ||
                            node.config?.triggerType ||
                            node.config?.conditionField ||
                            (node.type === 'APPROVAL' ? `Approver: ${node.config?.approverRole || 'MANAGER'}` : node.description || 'Configured')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Node Property Inspector */}
            <div className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">Node Inspector</h3>
                {selectedNode && canOperate && (
                  <button
                    type="button"
                    onClick={deleteSelectedNode}
                    className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete</span>
                  </button>
                )}
              </div>

              {selectedNode ? (
                <div className="space-y-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Label</label>
                    <input
                      type="text"
                      value={selectedNode.label}
                      disabled={!canOperate}
                      onChange={(e) => updateSelectedNode({ label: e.target.value })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Description</label>
                    <textarea
                      rows={2}
                      value={selectedNode.description}
                      disabled={!canOperate}
                      onChange={(e) => updateSelectedNode({ description: e.target.value })}
                      className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                    />
                  </div>

                  {selectedNode.type === 'TRIGGER' && (
                    <>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Trigger Type</label>
                        <select
                          value={selectedNode.config.triggerType || 'MANUAL'}
                          disabled={!canOperate}
                          onChange={(e) =>
                            updateSelectedNode({
                              config: { ...selectedNode.config, triggerType: e.target.value as WorkflowNode['config']['triggerType'] },
                            })
                          }
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5"
                        >
                          <option value="INVENTORY_BELOW_THRESHOLD">INVENTORY_BELOW_THRESHOLD</option>
                          <option value="INVOICE_RECEIVED">INVOICE_RECEIVED</option>
                          <option value="TASK_DELAYED">TASK_DELAYED</option>
                          <option value="SCHEDULED">SCHEDULED</option>
                          <option value="MANUAL">MANUAL</option>
                          <option value="CUSTOM_EVENT">CUSTOM_EVENT</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Threshold Value</label>
                        <input
                          type="number"
                          value={selectedNode.config.thresholdValue ?? ''}
                          disabled={!canOperate}
                          onChange={(e) =>
                            updateSelectedNode({
                              config: {
                                ...selectedNode.config,
                                thresholdField: 'quantityOnHand',
                                thresholdValue: e.target.value === '' ? undefined : Number(e.target.value),
                              },
                            })
                          }
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                        />
                      </div>
                    </>
                  )}

                  {selectedNode.type === 'CONDITION' && (
                    <div className="space-y-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Context Field</label>
                        <input
                          type="text"
                          value={selectedNode.config.conditionField || ''}
                          disabled={!canOperate}
                          placeholder="e.g. discrepancyFound or quantityOnHand"
                          onChange={(e) =>
                            updateSelectedNode({ config: { ...selectedNode.config, conditionField: e.target.value } })
                          }
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={selectedNode.config.conditionOperator || 'eq'}
                          disabled={!canOperate}
                          onChange={(e) =>
                            updateSelectedNode({
                              config: { ...selectedNode.config, conditionOperator: e.target.value as WorkflowNode['config']['conditionOperator'] },
                            })
                          }
                          className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5"
                        >
                          <option value="eq">eq (=)</option>
                          <option value="neq">neq (!=)</option>
                          <option value="lt">lt (&lt;)</option>
                          <option value="lte">lte (&lt;=)</option>
                          <option value="gt">gt (&gt;)</option>
                          <option value="gte">gte (&gt;=)</option>
                          <option value="contains">contains</option>
                        </select>
                        <input
                          type="text"
                          value={String(selectedNode.config.conditionValue ?? '')}
                          disabled={!canOperate}
                          placeholder="Value"
                          onChange={(e) =>
                            updateSelectedNode({ config: { ...selectedNode.config, conditionValue: e.target.value } })
                          }
                          className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5"
                        />
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'ACTION' && (
                    <>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Action Type</label>
                        <select
                          value={selectedNode.config.actionType || 'CUSTOM_ACTION'}
                          disabled={!canOperate}
                          onChange={(e) =>
                            updateSelectedNode({
                              config: { ...selectedNode.config, actionType: e.target.value as WorkflowNode['config']['actionType'] },
                            })
                          }
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5"
                        >
                          <option value="FETCH_PRODUCT_INFO">FETCH_PRODUCT_INFO</option>
                          <option value="CHECK_SUPPLIER_AVAILABILITY">CHECK_SUPPLIER_AVAILABILITY</option>
                          <option value="CALCULATE_REORDER_QTY">CALCULATE_REORDER_QTY</option>
                          <option value="PREPARE_PURCHASE_RECOMMENDATION">PREPARE_PURCHASE_RECOMMENDATION</option>
                          <option value="CREATE_PURCHASE_ORDER">CREATE_PURCHASE_ORDER (Sensitive)</option>
                          <option value="COMPARE_INVOICE_PO">COMPARE_INVOICE_PO</option>
                          <option value="DETECT_DISCREPANCIES">DETECT_DISCREPANCIES</option>
                          <option value="CREATE_OPERATIONS_TASK">CREATE_OPERATIONS_TASK</option>
                          <option value="CUSTOM_ACTION">CUSTOM_ACTION</option>
                        </select>
                      </div>
                      <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedNode.config.requiresApproval)}
                          disabled={!canOperate}
                          onChange={(e) =>
                            updateSelectedNode({ config: { ...selectedNode.config, requiresApproval: e.target.checked } })
                          }
                        />
                        <span>Require upstream human approval</span>
                      </label>
                    </>
                  )}

                  {selectedNode.type === 'APPROVAL' && (
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Approver Role</label>
                      <select
                        value={selectedNode.config.approverRole || 'OPERATIONS_MANAGER'}
                        disabled={!canOperate}
                        onChange={(e) =>
                          updateSelectedNode({
                            config: { ...selectedNode.config, approverRole: e.target.value as UserRole },
                          })
                        }
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5"
                      >
                        <option value="OWNER">OWNER</option>
                        <option value="ADMIN">ADMIN</option>
                        <option value="OPERATIONS_MANAGER">OPERATIONS_MANAGER</option>
                        <option value="ANALYST">ANALYST</option>
                      </select>
                    </div>
                  )}

                  {selectedNode.type === 'DELAY' && (
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Delay (seconds)</label>
                      <input
                        type="number"
                        value={selectedNode.config.delaySeconds ?? 10}
                        disabled={!canOperate}
                        onChange={(e) =>
                          updateSelectedNode({ config: { ...selectedNode.config, delaySeconds: Number(e.target.value) } })
                        }
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                  )}

                  {selectedNode.type === 'VALIDATION' && (
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Validation Rule</label>
                      <input
                        type="text"
                        value={selectedNode.config.validationRule || ''}
                        disabled={!canOperate}
                        onChange={(e) =>
                          updateSelectedNode({ config: { ...selectedNode.config, validationRule: e.target.value } })
                        }
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Retry Count</label>
                      <input
                        type="number"
                        min={0}
                        max={3}
                        value={selectedNode.config.retryCount ?? 0}
                        disabled={!canOperate}
                        onChange={(e) =>
                          updateSelectedNode({
                            config: { ...selectedNode.config, retryCount: Math.max(0, Math.min(3, Number(e.target.value))) },
                          })
                        }
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedNode.config.simulateFailure)}
                          disabled={!canOperate}
                          onChange={(e) =>
                            updateSelectedNode({ config: { ...selectedNode.config, simulateFailure: e.target.checked } })
                          }
                        />
                        <span>Test Failure</span>
                      </label>
                    </div>
                  </div>

                  {/* Outgoing Edges */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Outgoing Connections</div>
                    {draft.edges.filter((e) => e.sourceNodeId === selectedNode.id).length === 0 ? (
                      <div className="text-[11px] text-slate-400">None — use Connect From Selected</div>
                    ) : (
                      draft.edges
                        .filter((e) => e.sourceNodeId === selectedNode.id)
                        .map((e) => {
                          const tgt = draft.nodes.find((n) => n.id === e.targetNodeId);
                          return (
                            <div key={e.id} className="flex items-center justify-between text-[11px] bg-slate-50 dark:bg-slate-950 px-2 py-1 rounded">
                              <span className="truncate">
                                <strong>{e.branch}</strong> → {tgt?.label || e.targetNodeId}
                              </span>
                              {canOperate && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      edges: prev.edges.filter((x) => x.id !== e.id),
                                    }))
                                  }
                                  className="text-rose-600 hover:underline ml-2 cursor-pointer"
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          );
                        })
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500">Click any node on the canvas to configure its properties.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PROCESS DISCOVERY */}
      {tab === 'discovery' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Authorized Workflow & SOP Discovery Engine
                </h2>
                <p className="text-xs text-slate-500">
                  Analyzes only explicit workspace records (operations tasks, low-stock alerts, purchase orders, invoices, batch imports) and uploaded SOP documents. No hidden monitoring or screen capture is ever performed.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDiscoverOpportunities}
                disabled={busyAction === 'discover'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 shrink-0 cursor-pointer disabled:opacity-50"
              >
                <FileSearch className="w-3.5 h-3.5" />
                <span>{busyAction === 'discover' ? 'Scanning Records...' : 'Scan Workspace & Discover Workflows'}</span>
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Optional Authorized SOP Document (.txt / .md / paste steps)
                </label>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload SOP File</span>
                  <input type="file" accept=".txt,.md,.csv" onChange={handleSopFileUpload} className="hidden" />
                </label>
              </div>
              <textarea
                rows={3}
                value={sopText}
                onChange={(e) => setSopText(e.target.value)}
                placeholder="Paste Standard Operating Procedure text here (optional)..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {mergedSuggestions.length === 0 ? (
              <div className="col-span-full p-8 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500">
                Click "Scan Workspace & Discover Workflows" above to identify repetitive processes and automation opportunities.
              </div>
            ) : (
              mergedSuggestions.map((sug) => (
                <div
                  key={sug.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{sug.title}</h3>
                      <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-medium">
                        {sug.observedFrequency} {sug.typicalExecutionHours ? `· ~${sug.typicalExecutionHours}h avg cycle` : ''}
                      </div>
                    </div>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-medium">
                      {sug.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{sug.processDescription}</p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
                      <div className="font-semibold text-emerald-800 dark:text-emerald-300">Observed Evidence</div>
                      <div className="text-slate-700 dark:text-slate-300 mt-0.5">{sug.sourceEvidence}</div>
                    </div>
                    <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
                      <div className="font-semibold text-amber-800 dark:text-amber-300">AI Assumptions & Limits</div>
                      <div className="text-slate-700 dark:text-slate-300 mt-0.5">{sug.aiAssumptions}</div>
                    </div>
                  </div>

                  <div className="text-xs space-y-1 text-slate-600 dark:text-slate-400">
                    <div><strong>Automation Opportunity:</strong> {sug.automationOpportunity}</div>
                    <div><strong>Expected Benefit:</strong> {sug.expectedBenefit}</div>
                    <div><strong>Risks / Limitations:</strong> {sug.risksAndLimitations}</div>
                    <div><strong>Integrations:</strong> {sug.requiredIntegrations.join(', ')}</div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleLoadSuggestionAsDraft(sug)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 cursor-pointer"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>Convert to Workflow Draft</span>
                    </button>
                    {canOperate && sug.status === 'NEW' && savedSuggestions.some((s) => s.id === sug.id) && (
                      <button
                        type="button"
                        onClick={async () => {
                          await updateWorkspaceDocument(workspace.id, 'workflowSuggestions', sug.id, { status: 'DISMISSED' });
                          await onRefresh();
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: DRY-RUN SIMULATOR */}
      {tab === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Workflow Dry-Run Simulator</h2>
              <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Zero Real-World Mutations
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Simulating: <strong className="text-slate-900 dark:text-white">{draft.name}</strong> ({draft.nodes.length} nodes)
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSimPayloadText(
                    JSON.stringify({ sku: dataset.inventory[0]?.sku || 'SKU-101', quantityOnHand: 42 }, null, 2),
                  )
                }
                className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] hover:bg-slate-200 cursor-pointer"
              >
                Preset: Low Stock (42)
              </button>
              <button
                type="button"
                onClick={() =>
                  setSimPayloadText(
                    JSON.stringify({ invoiceAmount: 14200, poAmount: 12000, discrepancyFound: true }, null, 2),
                  )
                }
                className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] hover:bg-slate-200 cursor-pointer"
              >
                Preset: Invoice Variance
              </button>
              <button
                type="button"
                onClick={() =>
                  setSimPayloadText(
                    JSON.stringify({ invalidRecord: true, amount: -50 }, null, 2),
                  )
                }
                className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] hover:bg-slate-200 cursor-pointer"
              >
                Preset: Trigger Failure
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Test Trigger Payload (JSON)</label>
              <textarea
                rows={8}
                value={simPayloadText}
                onChange={(e) => setSimPayloadText(e.target.value)}
                className="w-full font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3"
              />
            </div>
            <button
              type="button"
              onClick={handleRunSimulation}
              disabled={busyAction === 'simulate'}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{busyAction === 'simulate' ? 'Simulating...' : 'Run Dry-Run Simulation'}</span>
            </button>
          </div>

          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Simulation Trace & Outcomes</h2>
            {!simResult ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Run a simulation on the left to preview trigger evaluation, executed vs skipped nodes, condition results, errors, and estimated duration.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Status</div>
                    <div className="font-semibold text-slate-900 dark:text-white">{simResult.execution.status}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Completed Nodes</div>
                    <div className="font-semibold text-emerald-600">{simResult.execution.completedNodeIds.length}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Skipped Nodes</div>
                    <div className="font-semibold text-amber-600">{simResult.execution.skippedNodeIds.length}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Est. Duration</div>
                    <div className="font-semibold text-slate-900 dark:text-white">{simResult.execution.totalDurationMs} ms</div>
                  </div>
                </div>

                {simResult.execution.errorMessage && (
                  <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-200">
                    Error: {simResult.execution.errorMessage}
                  </div>
                )}

                <div className="space-y-2 max-h-[380px] overflow-y-auto">
                  {simResult.steps.map((st, idx) => (
                    <div key={st.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {idx + 1}. {st.nodeLabel} ({st.nodeType})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            st.status === 'COMPLETED'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : st.status === 'SKIPPED'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                : st.status === 'FAILED'
                                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                  : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {st.status} · {st.attemptCount}x · {st.durationMs}ms
                        </span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">{st.outputSummary}</div>
                      {st.errorMessage && <div className="text-rose-600 text-[11px]">{st.errorMessage}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: HUMAN APPROVAL CENTER */}
      {tab === 'approvals' && (
        <div className="space-y-4">
          {/* Quick Kill Switches */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Workflow Kill Switches & Governance Controls</h2>
            {savedWorkflows.length === 0 ? (
              <p className="text-xs text-slate-500">No saved workflows yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {savedWorkflows.map((wf) => (
                  <div key={wf.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate">{wf.name}</div>
                      <div className="text-[11px] text-slate-500">Status: {wf.status} · v{wf.version}</div>
                    </div>
                    <button
                      type="button"
                      disabled={!canOperate || busyAction === `pause-${wf.id}`}
                      onClick={() => handleToggleKillSwitch(wf)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium shrink-0 cursor-pointer disabled:opacity-50 ${
                        wf.killSwitchActive || wf.status === 'PAUSED'
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-rose-600 text-white hover:bg-rose-700'
                      }`}
                    >
                      {wf.killSwitchActive || wf.status === 'PAUSED' ? 'Resume' : 'Pause'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Pending Approvals */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Pending Human Approval Requests ({pendingApprovals.length})
            </h2>
            {pendingApprovals.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No sensitive workflow actions are currently waiting for sign-off.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingApprovals.map((app) => (
                  <div key={app.id} className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 uppercase">
                          {app.actionDomain} · {app.workflowName}
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{app.actionTitle}</h3>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">Run {app.executionId}</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300">{app.reason}</p>
                    <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-40">
                      {JSON.stringify(app.supportingData, null, 2)}
                    </pre>
                    <div className="flex flex-col md:flex-row gap-2">
                      <input
                        type="text"
                        value={decisionNotes[app.id] || ''}
                        disabled={!canOperate}
                        onChange={(e) => setDecisionNotes((p) => ({ ...p, [app.id]: e.target.value }))}
                        placeholder="Reviewer rationale / decision note..."
                        className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={!canOperate || busyAction === `decide-${app.id}`}
                          onClick={() => handleApprovalDecision(app, 'APPROVE')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve & Execute</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canOperate || busyAction === `decide-${app.id}`}
                          onClick={() => handleApprovalDecision(app, 'CHANGES_REQUESTED')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 cursor-pointer disabled:opacity-50"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Request Changes</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canOperate || busyAction === `decide-${app.id}`}
                          onClick={() => handleApprovalDecision(app, 'REJECT')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject (Block)</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Decided Approval History */}
          {decidedApprovals.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Approval Decision History</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">Workflow</th>
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Decision</th>
                      <th className="py-2 pr-3">Note</th>
                      <th className="py-2">Decided At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {decidedApprovals.map((d) => (
                      <tr key={d.id}>
                        <td className="py-2 pr-3 font-medium">{d.workflowName}</td>
                        <td className="py-2 pr-3">{d.actionTitle}</td>
                        <td className="py-2 pr-3 font-semibold">{d.status}</td>
                        <td className="py-2 pr-3 text-slate-500">{d.decisionNote || '—'}</td>
                        <td className="py-2 text-slate-500">{d.decidedAt || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: EXECUTIONS & TEMPLATES */}
      {tab === 'executions' && (
        <div className="space-y-4">
          {/* Live Execution Launcher */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Live Workflow Execution & Idempotency Guard
                </h2>
                <p className="text-xs text-slate-500">
                  Executing: <strong>{draft.name}</strong> · Protected by duplicate-trigger idempotency key & approval checkpoints
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!canOperate || busyAction === 'execute'}
                  onClick={() => handleExecuteLive()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 cursor-pointer disabled:opacity-50"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{busyAction === 'execute' ? 'Running...' : 'Execute Workflow Live'}</span>
                </button>
                <button
                  type="button"
                  disabled={!canOperate || busyAction === 'execute'}
                  onClick={() => handleExecuteLive(idempotencyKey)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Retrigger Same Key (Test Idempotency)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Idempotency Key (Prevents duplicate triggers)</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={idempotencyKey}
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setIdempotencyKey(`run_${Date.now().toString(36)}`)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    New Key
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Live Event Payload (JSON)</label>
                <textarea
                  rows={2}
                  value={livePayloadText}
                  onChange={(e) => setLivePayloadText(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
          </div>

          {/* Starter Templates */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Verified Starter Workflow Templates</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {starterTemplates.map((tpl) => (
                <div key={tpl.id} className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">{tpl.category}</span>
                    <span className="text-[11px] text-slate-500">{tpl.nodes.length} nodes</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">{tpl.name}</div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{tpl.description}</p>
                  <button
                    type="button"
                    onClick={() => handleLoadTemplate(tpl)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Load Template into Studio</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Execution History */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Persistent Execution History ({executions.length})
            </h2>
            {executions.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">No workflow executions recorded yet.</div>
            ) : (
              <div className="space-y-2">
                {executions.map((ex) => {
                  const stepsForEx = executionSteps.filter((s) => s.executionId === ex.id);
                  const expanded = expandedExecId === ex.id;
                  return (
                    <div key={ex.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-900 dark:text-white">{ex.workflowName}</span>{' '}
                          <span className="text-slate-500 font-mono text-[11px]">({ex.id} · key:{ex.idempotencyKey})</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold text-[11px]">
                            {ex.status} · {ex.totalDurationMs}ms
                          </span>
                          <button
                            type="button"
                            onClick={() => setExpandedExecId(expanded ? null : ex.id)}
                            className="text-indigo-600 dark:text-indigo-400 underline cursor-pointer"
                          >
                            {expanded ? 'Hide Steps' : `Inspect Steps (${stepsForEx.length})`}
                          </button>
                        </div>
                      </div>
                      {ex.errorMessage && <div className="text-rose-600 text-[11px]">{ex.errorMessage}</div>}
                      {expanded && (
                        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                          {stepsForEx.map((st, idx) => (
                            <div key={st.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                              <div>
                                <strong>{idx + 1}. {st.nodeLabel}</strong> ({st.nodeType}) — {st.outputSummary}
                              </div>
                              <span className="text-[11px] font-mono shrink-0">{st.status} ({st.attemptCount}x)</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
