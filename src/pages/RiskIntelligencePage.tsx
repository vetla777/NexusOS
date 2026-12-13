import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardList,
  FlaskConical,
  GitBranch,
  History,
  Info,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  Sliders,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  RiskAlert,
  RiskCategory,
  RiskRule,
  RiskSeverity,
  RiskStatus,
  UserRole,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from '../lib/apiClient';
import {
  createRiskMitigationAndTask,
  makeId,
  persistRiskEvaluationBatch,
  persistRiskInvestigation,
  saveWorkspaceRiskRule,
  updateRiskAlertLifecycle,
} from '../lib/workspaceService';
import { emitWorkspaceEvent } from '../lib/eventBusService';
import type {
  RiskEvaluationResult,
  RiskPredictionReport,
  TwinRiskImpactReport,
} from '../../server/engines/riskEngine';
import type { AiRiskInvestigationResult } from '../../server/services/riskAiService';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenKnowledgeGraph?: (entityHint?: string) => void;
  onRecordDecisionFromRisk?: (alert: RiskAlert) => void;
}

type RiskTab = 'dashboard' | 'predictions' | 'twin_impact' | 'investigate';
type BucketFilter = 'ALL_ACTIVE' | 'CRITICAL_HIGH' | 'EMERGING' | 'RESOLVED';

function severityTextClass(sev: RiskSeverity): string {
  if (sev === 'CRITICAL') return 'text-red-600 dark:text-red-400';
  if (sev === 'HIGH') return 'text-orange-600 dark:text-orange-400';
  if (sev === 'MEDIUM') return 'text-amber-600 dark:text-amber-400';
  return 'text-slate-600 dark:text-slate-400';
}

function statusTextClass(status: RiskStatus): string {
  if (status === 'RESOLVED') return 'text-emerald-600 dark:text-emerald-400';
  if (status === 'MITIGATING') return 'text-indigo-600 dark:text-indigo-400';
  if (status === 'UNDER_INVESTIGATION') return 'text-sky-600 dark:text-sky-400';
  if (status === 'EMERGING') return 'text-amber-600 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
}

export function RiskIntelligencePage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenKnowledgeGraph,
  onRecordDecisionFromRisk,
}: Props) {
  const canMutate = role !== 'VIEWER';
  const [activeTab, setActiveTab] = useState<RiskTab>('dashboard');

  // Evaluation & Demo Mode State
  const [evalResult, setEvalResult] = useState<RiskEvaluationResult | null>(null);
  const [predictionsOverride, setPredictionsOverride] = useState<RiskPredictionReport | null>(null);
  const [horizonMonths, setHorizonMonths] = useState<number>(3);
  const [demoMode, setDemoMode] = useState(false);
  const [demoDisclaimer, setDemoDisclaimer] = useState<string | null>(null);

  const [evaluating, setEvaluating] = useState(false);
  const [savingEval, setSavingEval] = useState(false);
  const [loadingPreds, setLoadingPreds] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Filters
  const [sevFilter, setSevFilter] = useState<'ALL' | RiskSeverity>('ALL');
  const [catFilter, setCatFilter] = useState<'ALL' | RiskCategory>('ALL');
  const [bucketFilter, setBucketFilter] = useState<BucketFilter>('ALL_ACTIVE');
  const [searchQuery, setSearchQuery] = useState('');

  // Selection & Workflows
  const [selectedAlertId, setSelectedAlertId] = useState<string>('');
  const [investigating, setInvestigating] = useState(false);
  const [latestAiInvestigation, setLatestAiInvestigation] = useState<AiRiskInvestigationResult | null>(null);

  // Risk Management Form State
  const [assigneeInput, setAssigneeInput] = useState('');
  const [commentInput, setCommentInput] = useState('');
  const [resolutionInput, setResolutionInput] = useState('');
  const [mitigationTitle, setMitigationTitle] = useState('');
  const [mitigationDept, setMitigationDept] = useState('Operations');
  const [mitigationOwner, setMitigationOwner] = useState(user.displayName || user.email || 'Owner');
  const [mitigationDue, setMitigationDue] = useState(() =>
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  );
  const [createOpsTask, setCreateOpsTask] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);

  // Rule Editor State
  const [showRulesPanel, setShowRulesPanel] = useState(false);
  const [ruleBusyId, setRuleBusyId] = useState<string | null>(null);

  const hasWorkspaceRecords =
    dataset.sales.length > 0 ||
    dataset.expenses.length > 0 ||
    dataset.inventory.length > 0 ||
    dataset.invoices.length > 0 ||
    dataset.suppliers.length > 0 ||
    dataset.operationsTasks.length > 0;

  const runLiveEvaluation = useCallback(
    async (persistToFirestore = false) => {
      setEvaluating(true);
      setErrorMsg(null);
      setStatusMsg(null);
      try {
        const res = await apiPost<RiskEvaluationResult>('/api/risks/evaluate', {
          workspaceId: workspace.id,
          dataset,
        });
        setDemoMode(false);
        setDemoDisclaimer(null);
        setEvalResult(res);
        setPredictionsOverride(res.predictions);

        if (persistToFirestore && canMutate) {
          setSavingEval(true);
          await persistRiskEvaluationBatch(workspace, user, res, dataset);
          if (res.newAlerts.length > 0) {
            void emitWorkspaceEvent({
              workspace,
              user,
              dataset,
              eventType: 'risk.alert.created',
              sourceEntity: 'RiskAlert',
              sourceEntityId: res.newAlerts[0].id,
              idempotencyKey: `${workspace.id}:risk_eval:${res.assessment.id}`,
              payload: {
                newAlertCount: res.newAlerts.length,
                overallScore: res.assessment.overallScore,
                topSeverity: res.newAlerts[0].severity,
              },
            });
          }
          await onRefresh();
          setStatusMsg(
            `Saved risk scan (${res.assessment.alertCount} deduplicated alerts, ${res.events.length} signals) to Firestore.`,
          );
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to evaluate workspace risks.');
      } finally {
        setEvaluating(false);
        setSavingEval(false);
      }
    },
    [workspace, dataset, canMutate, user, onRefresh],
  );

  // Run non-mutating initial scan on workspace/dataset load when records exist
  useEffect(() => {
    if (hasWorkspaceRecords && !demoMode) {
      void runLiveEvaluation(false);
    } else if (!hasWorkspaceRecords && !demoMode) {
      setEvalResult(null);
      setPredictionsOverride(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id, hasWorkspaceRecords]);

  const handleToggleSyntheticDemo = async () => {
    if (demoMode) {
      setDemoMode(false);
      setDemoDisclaimer(null);
      if (hasWorkspaceRecords) {
        await runLiveEvaluation(false);
      } else {
        setEvalResult(null);
        setPredictionsOverride(null);
      }
      return;
    }

    setEvaluating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const bundle = await apiPost<{
        isSyntheticDemo: true;
        disclaimer: string;
        evaluation: RiskEvaluationResult;
      }>('/api/risks/demo-scenario', { workspaceId: workspace.id });
      setDemoMode(true);
      setDemoDisclaimer(bundle.disclaimer);
      setEvalResult(bundle.evaluation);
      setPredictionsOverride(bundle.evaluation.predictions);
      if (bundle.evaluation.alerts.length > 0) {
        setSelectedAlertId(bundle.evaluation.alerts[0].id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load synthetic risk demo scenario.');
    } finally {
      setEvaluating(false);
    }
  };

  const handleRefreshPredictions = async (nextHorizon: number) => {
    setHorizonMonths(nextHorizon);
    if (demoMode) return;
    setLoadingPreds(true);
    setErrorMsg(null);
    try {
      const report = await apiPost<RiskPredictionReport>('/api/risks/predict', {
        workspaceId: workspace.id,
        horizonMonths: nextHorizon,
        dataset,
      });
      setPredictionsOverride(report);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Prediction update failed.');
    } finally {
      setLoadingPreds(false);
    }
  };

  // Merge persisted alerts (when not in synthetic demo) with latest deterministic alerts
  const displayedAlerts: RiskAlert[] = useMemo(() => {
    if (demoMode && evalResult) return evalResult.alerts;
    const byId = new Map<string, RiskAlert>();
    for (const persisted of dataset.riskAlerts || []) {
      byId.set(persisted.id, persisted);
    }
    for (const fresh of evalResult?.alerts || []) {
      if (!byId.has(fresh.id)) {
        byId.set(fresh.id, fresh);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.riskScore - a.riskScore);
  }, [demoMode, evalResult, dataset.riskAlerts]);

  useEffect(() => {
    if (!selectedAlertId && displayedAlerts.length > 0) {
      setSelectedAlertId(displayedAlerts[0].id);
    } else if (selectedAlertId && displayedAlerts.length > 0 && !displayedAlerts.some((a) => a.id === selectedAlertId)) {
      setSelectedAlertId(displayedAlerts[0].id);
    }
  }, [displayedAlerts, selectedAlertId]);

  const filteredAlerts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return displayedAlerts.filter((a) => {
      if (sevFilter !== 'ALL' && a.severity !== sevFilter) return false;
      if (catFilter !== 'ALL' && a.category !== catFilter) return false;
      if (bucketFilter === 'ALL_ACTIVE' && a.status === 'RESOLVED') return false;
      if (
        bucketFilter === 'CRITICAL_HIGH' &&
        (a.status === 'RESOLVED' || (a.severity !== 'CRITICAL' && a.severity !== 'HIGH'))
      ) {
        return false;
      }
      if (bucketFilter === 'EMERGING' && a.status !== 'EMERGING') return false;
      if (bucketFilter === 'RESOLVED' && a.status !== 'RESOLVED') return false;
      if (
        q &&
        !a.title.toLowerCase().includes(q) &&
        !a.description.toLowerCase().includes(q) &&
        !(a.affectedEntityLabel || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [displayedAlerts, sevFilter, catFilter, bucketFilter, searchQuery]);

  const selectedAlert = useMemo(
    () => displayedAlerts.find((a) => a.id === selectedAlertId) || displayedAlerts[0] || null,
    [displayedAlerts, selectedAlertId],
  );

  const selectedTwinImpact: TwinRiskImpactReport | null = useMemo(() => {
    if (!selectedAlert || !evalResult) return null;
    return evalResult.twinImpacts[selectedAlert.id] || null;
  }, [selectedAlert, evalResult]);

  const isSelectedAlertPersisted = useMemo(() => {
    if (!selectedAlert || demoMode) return false;
    return (dataset.riskAlerts || []).some((a) => a.id === selectedAlert.id);
  }, [selectedAlert, demoMode, dataset.riskAlerts]);

  const selectedAlertHistory = useMemo(() => {
    if (!selectedAlert) return [];
    if (demoMode && evalResult) {
      return evalResult.historyEntries.filter((h) => h.alertId === selectedAlert.id);
    }
    return (dataset.riskHistory || []).filter((h) => h.alertId === selectedAlert.id);
  }, [selectedAlert, demoMode, evalResult, dataset.riskHistory]);

  const selectedAlertInvestigations = useMemo(() => {
    if (!selectedAlert || demoMode) return [];
    return (dataset.riskInvestigations || []).filter((i) => i.alertId === selectedAlert.id);
  }, [selectedAlert, demoMode, dataset.riskInvestigations]);

  const selectedAlertMitigations = useMemo(() => {
    if (!selectedAlert || demoMode) return [];
    return (dataset.riskMitigationPlans || []).filter((m) => m.alertId === selectedAlert.id);
  }, [selectedAlert, demoMode, dataset.riskMitigationPlans]);

  const handleRunAiInvestigation = async () => {
    if (!selectedAlert || !canMutate) return;
    setInvestigating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const report = await apiPost<AiRiskInvestigationResult>('/api/risks/investigate', {
        workspaceId: workspace.id,
        alert: selectedAlert,
        dataset,
      });
      setLatestAiInvestigation(report);
      if (!demoMode && isSelectedAlertPersisted) {
        await persistRiskInvestigation(workspace, user, selectedAlert, {
          alertId: selectedAlert.id,
          alertTitle: selectedAlert.title.slice(0, 200),
          modelUsed: report.modelUsed,
          summary: report.summary,
          observedFacts: report.observedFacts,
          competingExplanations: report.competingExplanations,
          missingInformation: report.missingInformation,
          recommendedSteps: report.recommendedSteps,
          correlationVsCausationNote: report.correlationVsCausationNote,
          invokedTools: report.invokedTools,
        });
        await onRefresh();
        setStatusMsg('Gemini AI Risk Investigation saved to alert history.');
      } else if (!demoMode) {
        setStatusMsg('AI investigation completed. Click "Save Scan & Sync Alerts" to persist investigation history.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI Risk Investigation failed.');
    } finally {
      setInvestigating(false);
    }
  };

  const handleUpdateLifecycle = async (
    updates: { status?: RiskStatus; assignedTo?: string; resolutionNote?: string },
    eventType: 'STATUS_CHANGED' | 'ASSIGNED' | 'COMMENT_ADDED',
    comment: string,
  ) => {
    if (!selectedAlert || !canMutate || !isSelectedAlertPersisted || demoMode) return;
    setActionBusy(true);
    setErrorMsg(null);
    try {
      await updateRiskAlertLifecycle(workspace, user, selectedAlert, updates, eventType, comment);
      await onRefresh();
      setCommentInput('');
      setStatusMsg(`Updated risk alert "${selectedAlert.title}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update risk alert.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateMitigation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAlert || !canMutate || !isSelectedAlertPersisted || demoMode) return;
    const title = mitigationTitle.trim() || selectedAlert.recommendedAction.slice(0, 140);
    if (!title) return;
    setActionBusy(true);
    setErrorMsg(null);
    try {
      await createRiskMitigationAndTask(workspace, user, selectedAlert, {
        actionTitle: title,
        department: mitigationDept,
        ownerName: mitigationOwner.trim() || user.email || 'Owner',
        dueDate: mitigationDue,
        notes: commentInput.trim() || selectedAlert.recommendedAction,
        createOperationsTask: createOpsTask,
      });
      setMitigationTitle('');
      setCommentInput('');
      await onRefresh();
      setStatusMsg('Mitigation plan & operational follow-up staged.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to stage mitigation plan.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleRule = async (rule: RiskRule) => {
    if (!canMutate || demoMode) return;
    setRuleBusyId(rule.id);
    try {
      const isPersisted = (dataset.riskRules || []).some((r) => r.id === rule.id);
      await saveWorkspaceRiskRule(
        workspace,
        user,
        { ...rule, enabled: !rule.enabled },
        !isPersisted,
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update risk rule.');
    } finally {
      setRuleBusyId(null);
    }
  };

  const activeRules = useMemo(() => {
    if (dataset.riskRules && dataset.riskRules.length > 0) return dataset.riskRules;
    return evalResult?.defaultRules || [];
  }, [dataset.riskRules, evalResult?.defaultRules]);

  const assessment = evalResult?.assessment;
  const predictions = predictionsOverride || evalResult?.predictions || null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-6 h-6 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              Predictive Risk Intelligence Engine
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Statistical anomaly detection (Z-score, IQR, EWMA, OLS trends), Digital Twin impact analysis, and AI investigation across Finance, Inventory, Customer, and Operations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleSyntheticDemo}
            disabled={evaluating}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
              demoMode
                ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            {demoMode ? 'Exit Synthetic Demo' : 'Run Synthetic Stress-Test Demo'}
          </button>

          <button
            type="button"
            onClick={() => runLiveEvaluation(false)}
            disabled={evaluating || !hasWorkspaceRecords}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {evaluating && !savingEval ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            )}
            Re-scan Workspace
          </button>

          {canMutate && !demoMode && (
            <button
              type="button"
              onClick={() => runLiveEvaluation(true)}
              disabled={evaluating || !hasWorkspaceRecords}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {savingEval ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              Save Scan & Sync Alerts
            </button>
          )}
        </div>
      </div>

      {/* Synthetic Demo Banner */}
      {demoMode && demoDisclaimer && (
        <div
          role="status"
          className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
        >
          <FlaskConical className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
          <div className="space-y-0.5">
            <div className="font-semibold uppercase tracking-wide text-[11px]">
              Synthetic Stress-Test Demo Active — Not Actual Company Data
            </div>
            <div>{demoDisclaimer}</div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-2"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Empty State Guardrail */}
      {!hasWorkspaceRecords && !demoMode ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center max-w-2xl mx-auto my-8 space-y-4">
          <ShieldAlert className="w-10 h-10 text-indigo-600 dark:text-indigo-400 mx-auto" />
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            No workspace records available for risk analysis
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            NexusOS never invents business risks on an empty workspace. Import your operational records in Data Center, or launch the isolated Synthetic Stress-Test Demo to inspect anomaly detection, forecast uncertainty, and Digital Twin risk propagation.
          </p>
          <button
            type="button"
            onClick={handleToggleSyntheticDemo}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
          >
            <FlaskConical className="w-4 h-4" />
            Launch Synthetic Stress-Test Demo
          </button>
        </div>
      ) : (
        <>
          {/* KPI Score Strip */}
          {assessment && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                <div className="text-[11px] font-medium text-slate-500">Composite Risk Index</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {assessment.overallScore}
                  <span className="text-xs text-slate-400 font-normal"> / 100</span>
                </div>
                <div className="text-[11px] text-slate-500">
                  {assessment.criticalCount} Critical · {assessment.highCount} High
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                <div className="text-[11px] font-medium text-slate-500">Financial Risk</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {assessment.financialScore}
                </div>
                <div className="text-[11px] text-slate-500">Expenses · Margin · Cash</div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                <div className="text-[11px] font-medium text-slate-500">Inventory Risk</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {assessment.inventoryScore}
                </div>
                <div className="text-[11px] text-slate-500">Stockouts · Aging · Moves</div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                <div className="text-[11px] font-medium text-slate-500">Customer Risk</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {assessment.customerScore}
                </div>
                <div className="text-[11px] text-slate-500">Retention · Sentiment</div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                <div className="text-[11px] font-medium text-slate-500">Operational Risk</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {assessment.operationalScore}
                </div>
                <div className="text-[11px] text-slate-500">Suppliers · Tasks · Flows</div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                <div className="text-[11px] font-medium text-slate-500">Data Completeness</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {assessment.dataQualityScore}%
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {assessment.evaluatedRecordsCount} records scanned
                </div>
              </div>
            </div>
          )}

          {/* Sub-navigation Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['dashboard', 'Early Warning Dashboard', AlertTriangle],
                  ['predictions', 'Predictions & Uncertainty', TrendingUp],
                  ['twin_impact', 'Digital Twin Risk Impact', GitBranch],
                  ['investigate', 'AI Investigation & Management', Bot],
                ] as Array<[RiskTab, string, React.ComponentType<{ className?: string }>]>
              ).map(([tabId, label, Icon]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setActiveTab(tabId)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    activeTab === tabId
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowRulesPanel((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              {showRulesPanel ? 'Hide Rules' : `Threshold Rules (${activeRules.filter((r) => r.enabled).length})`}
            </button>
          </div>

          {/* Configurable Threshold Rules Panel */}
          {showRulesPanel && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Deterministic Risk Monitoring Rules
                  </h2>
                  <p className="text-xs text-slate-500">
                    Toggle rules evaluated alongside Z-score, IQR, and EWMA anomaly detectors.
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  Model: {evalResult?.model.modelVersion || 'nexus-risk-v1.2-stat'}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-medium text-slate-900 dark:text-white">{rule.name}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {rule.category} · {rule.metricKey} {rule.operator} {rule.thresholdValue}
                      </div>
                      <div className="text-[11px] text-slate-500">{rule.description}</div>
                    </div>
                    <button
                      type="button"
                      disabled={!canMutate || demoMode || ruleBusyId === rule.id}
                      onClick={() => handleToggleRule(rule)}
                      className={`px-2 py-1 text-[11px] font-mono rounded border shrink-0 cursor-pointer disabled:opacity-50 ${
                        rule.enabled
                          ? 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'
                          : 'border-slate-300 text-slate-500 dark:border-slate-700'
                      }`}
                    >
                      {ruleBusyId === rule.id ? '...' : rule.enabled ? 'ENABLED' : 'PAUSED'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 1: EARLY WARNING DASHBOARD */}
          {/* ============================================================== */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {/* Disclaimer + Data Quality Warnings */}
              {evalResult && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-300 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <Info className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div>{evalResult.assessment.summary}</div>
                      <div className="text-[11px] text-slate-500">
                        Scoring methodology: {evalResult.model.calibrationNote}
                      </div>
                    </div>
                  </div>
                  {evalResult.dataQualityIssues.length > 0 && (
                    <div className="text-[11px] font-mono text-amber-700 dark:text-amber-400 shrink-0">
                      {evalResult.dataQualityIssues.length} data hygiene warning(s) adjusted score
                    </div>
                  )}
                </div>
              )}

              {/* Filters Bar */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      ['ALL_ACTIVE', 'Active Alerts'],
                      ['CRITICAL_HIGH', 'Critical & High'],
                      ['EMERGING', 'Emerging'],
                      ['RESOLVED', 'Resolved'],
                    ] as Array<[BucketFilter, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setBucketFilter(id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                        bucketFilter === id
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by category"
                    value={catFilter}
                    onChange={(e) => setCatFilter(e.target.value as 'ALL' | RiskCategory)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="ALL">All Categories</option>
                    <option value="FINANCIAL">Financial</option>
                    <option value="INVENTORY">Inventory</option>
                    <option value="CUSTOMER">Customer</option>
                    <option value="OPERATIONAL">Operational</option>
                  </select>

                  <select
                    aria-label="Filter by severity"
                    value={sevFilter}
                    onChange={(e) => setSevFilter(e.target.value as 'ALL' | RiskSeverity)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="ALL">All Severities</option>
                    <option value="CRITICAL">Critical</option>
                    <option value="HIGH">High</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LOW">Low</option>
                  </select>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search risk or entity..."
                      className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                    />
                  </div>
                </div>
              </div>

              {/* Alerts List + Historical Trend Chart */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                <div className="xl:col-span-2 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      Deduplicated Early Warning Queue ({filteredAlerts.length})
                    </h2>
                    <span className="text-[11px] font-mono text-slate-500">
                      Sorted by heuristic risk score
                    </span>
                  </div>

                  {filteredAlerts.length === 0 ? (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                      No risk alerts match the selected filters.
                    </div>
                  ) : (
                    filteredAlerts.map((alert) => {
                      const isSel = selectedAlert?.id === alert.id;
                      return (
                        <div
                          key={alert.id}
                          className={`bg-white dark:bg-slate-900 border rounded-xl p-4 space-y-2.5 transition-colors ${
                            isSel
                              ? 'border-indigo-500 dark:border-indigo-500'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                                <span className={`font-semibold ${severityTextClass(alert.severity)}`}>
                                  {alert.severity}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-500">{alert.category}</span>
                                <span aria-hidden="true">·</span>
                                <span className={statusTextClass(alert.status)}>
                                  {alert.status.replace(/_/g, ' ')}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-400">
                                  Period {alert.timePeriod} · {alert.occurrenceCount}x detected
                                </span>
                              </div>
                              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                                {alert.title}
                              </h3>
                            </div>

                            <div className="text-right shrink-0">
                              <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                                {alert.riskScore}
                                <span className="text-[11px] font-normal text-slate-400"> / 100</span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Likelihood: {alert.likelihoodAssessment}
                              </div>
                            </div>
                          </div>

                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {alert.description}
                          </p>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800">
                            <div>
                              <span className="font-semibold text-slate-700 dark:text-slate-200">
                                Business Impact:{' '}
                              </span>
                              <span className="text-slate-600 dark:text-slate-400">
                                {alert.businessImpact}
                              </span>
                            </div>
                            <div>
                              <span className="font-semibold text-slate-700 dark:text-slate-200">
                                Evidence ({alert.evidenceStrength}):{' '}
                              </span>
                              <span className="font-mono text-slate-500">
                                {alert.supportingRecords.slice(0, 3).join(', ') || 'Workspace aggregate'}
                              </span>
                            </div>
                          </div>

                          <div className="text-[11px] text-slate-500">
                            Score Formula: Impact {alert.scoreBreakdown.impactScore} (40%) · Likelihood{' '}
                            {alert.scoreBreakdown.likelihoodScore} (30%) · Evidence{' '}
                            {alert.scoreBreakdown.evidenceScore} (20%) · Data Quality{' '}
                            {alert.scoreBreakdown.dataQualityScore} (10%)
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAlertId(alert.id);
                                setActiveTab('twin_impact');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <GitBranch className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                              Twin Impact Graph
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAlertId(alert.id);
                                setActiveTab('investigate');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-slate-900 dark:bg-indigo-600 text-white hover:opacity-90 cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" />
                              AI Investigate & Mitigate
                            </button>
                            {onOpenKnowledgeGraph && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenKnowledgeGraph(
                                    alert.affectedEntityLabel || alert.affectedEntityId || alert.title,
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                Explore in Knowledge Graph
                              </button>
                            )}
                            {canMutate && onRecordDecisionFromRisk && (
                              <button
                                type="button"
                                onClick={() => onRecordDecisionFromRisk(alert)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                              >
                                Record Decision
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Right Column: Historical Risk Trend + Recent Events Timeline */}
                <div className="space-y-4">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                    <div>
                      <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                        Historical Risk Trend Index
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Composite monthly stress index & detected anomaly count
                      </p>
                    </div>
                    <div className="h-52">
                      {(evalResult?.monthlyRiskSeries || []).length === 0 ? (
                        <div className="h-full flex items-center justify-center text-xs text-slate-400">
                          Insufficient monthly time-series data.
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={evalResult?.monthlyRiskSeries || []}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                            <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                            <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                            <Tooltip />
                            <Legend />
                            <Area
                              type="monotone"
                              dataKey="compositeIndex"
                              name="Risk Index"
                              stroke="#EF4444"
                              fill="#EF4444"
                              fillOpacity={0.14}
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                        Signal Timeline ({evalResult?.events.length || 0})
                      </h2>
                      <History className="w-4 h-4 text-slate-400" />
                    </div>
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      {(evalResult?.events || []).slice(0, 15).map((ev) => (
                        <div
                          key={ev.id}
                          className="pb-2 border-b border-slate-100 dark:border-slate-800 last:border-0 text-xs space-y-0.5"
                        >
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className={severityTextClass(ev.severity)}>{ev.severity}</span>
                            <span className="text-slate-400">{ev.timePeriod}</span>
                          </div>
                          <div className="font-medium text-slate-900 dark:text-white">{ev.title}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {ev.detectionMethod} · {ev.metricObserved}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 2: PREDICTIONS & UNCERTAINTY */}
          {/* ============================================================== */}
          {activeTab === 'predictions' && predictions && (
            <div className="space-y-6">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Predictive Risk Horizons & Statistical Uncertainty
                  </h2>
                  <p className="text-xs text-slate-500">
                    Forecasts display historical observations, statistical model, uncertainty intervals, and explicit insufficient-evidence warnings.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">Horizon:</span>
                  {[1, 3, 6].map((h) => (
                    <button
                      key={h}
                      type="button"
                      disabled={loadingPreds}
                      onClick={() => handleRefreshPredictions(h)}
                      className={`px-2.5 py-1 rounded border font-mono cursor-pointer ${
                        horizonMonths === h
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {h}M
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {predictions.predictions.map((pred) => (
                  <div
                    key={pred.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {pred.category} · {pred.horizonLabel} · {pred.historicalObservationsCount} obs
                        </div>
                        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                          {pred.title}
                        </h3>
                      </div>
                      <span
                        className={`text-xs font-mono font-semibold ${
                          pred.likelihoodLabel === 'HIGH'
                            ? 'text-red-600 dark:text-red-400'
                            : pred.likelihoodLabel === 'MODERATE'
                              ? 'text-amber-600 dark:text-amber-400'
                              : pred.likelihoodLabel === 'INSUFFICIENT_DATA'
                                ? 'text-slate-500'
                                : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {pred.likelihoodLabel.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-100 dark:border-slate-800">
                      <div>
                        <div className="text-[11px] text-slate-500">Projected Estimate</div>
                        <div className="font-mono font-medium text-slate-900 dark:text-white">
                          {pred.predictedValueLabel}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Uncertainty Range</div>
                        <div className="font-mono text-slate-700 dark:text-slate-300">
                          {pred.uncertaintyRangeLabel}
                        </div>
                      </div>
                    </div>

                    {pred.series && pred.series.length > 0 && (
                      <div className="h-44">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={pred.series}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                            <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10 }} />
                            <Tooltip />
                            <Area
                              type="monotone"
                              dataKey="upperBound"
                              name="Upper Band"
                              stroke="#94A3B8"
                              fill="#94A3B8"
                              fillOpacity={0.12}
                            />
                            <Area
                              type="monotone"
                              dataKey="actual"
                              name="Actual"
                              stroke="#0EA5E9"
                              fill="#0EA5E9"
                              fillOpacity={0.15}
                            />
                            <Area
                              type="monotone"
                              dataKey="forecast"
                              name="Forecast"
                              stroke="#4F46E5"
                              fill="#4F46E5"
                              fillOpacity={0.15}
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    <div className="text-[11px] space-y-1 text-slate-500">
                      <div>
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Method: </span>
                        {pred.statisticalMethod} · Baseline: {pred.baselineLabel}
                      </div>
                      {pred.affectedEntities.length > 0 && (
                        <div>
                          <span className="font-semibold text-slate-700 dark:text-slate-300">Scope: </span>
                          {pred.affectedEntities.join(', ')}
                        </div>
                      )}
                      <div className={pred.insufficientEvidence ? 'text-amber-700 dark:text-amber-400 font-medium' : ''}>
                        Limitation: {pred.limitations}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 3: DIGITAL TWIN RISK IMPACT */}
          {/* ============================================================== */}
          {activeTab === 'twin_impact' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 max-h-[38rem] overflow-y-auto">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white pb-2 border-b border-slate-100 dark:border-slate-800">
                  Select Risk Alert to Trace
                </h2>
                {displayedAlerts.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedAlertId(a.id)}
                    className={`w-full text-left p-3 rounded-lg border text-xs space-y-1 cursor-pointer ${
                      selectedAlert?.id === a.id
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className={severityTextClass(a.severity)}>{a.severity}</span>
                      <span className="text-slate-500">Score {a.riskScore}</span>
                    </div>
                    <div className="font-medium text-slate-900 dark:text-white">{a.title}</div>
                  </button>
                ))}
              </div>

              <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                {!selectedTwinImpact ? (
                  <div className="text-xs text-slate-500 py-8 text-center">
                    Select a risk alert to view connected Business Digital Twin impact paths.
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                      <div>
                        <div className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                          DIGITAL TWIN DEPENDENCY PROPAGATION
                        </div>
                        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                          {selectedTwinImpact.alertTitle}
                        </h2>
                      </div>
                      {selectedTwinImpact.focusNode && (
                        <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
                          Anchor: {selectedTwinImpact.focusNode.type} · {selectedTwinImpact.focusNode.label}
                        </div>
                      )}
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-300">
                      {selectedTwinImpact.disclaimer}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                          CONFIRMED DIRECT STRUCTURAL IMPACTS ({selectedTwinImpact.confirmedDirectImpacts.length})
                        </div>
                        {selectedTwinImpact.confirmedDirectImpacts.length === 0 ? (
                          <div className="text-slate-400">No direct downstream structural edges recorded.</div>
                        ) : (
                          selectedTwinImpact.confirmedDirectImpacts.map((imp, idx) => (
                            <div
                              key={idx}
                              className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 space-y-0.5"
                            >
                              <div className="font-medium text-slate-900 dark:text-white">
                                {imp.type}: {imp.label}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">{imp.relationship}</div>
                              <div className="text-[11px] text-slate-500">{imp.evidence}</div>
                            </div>
                          ))
                        )}
                      </div>

                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-amber-700 dark:text-amber-400">
                            POSSIBLE DOWNSTREAM EXPOSURE ({selectedTwinImpact.possibleDownstreamImpacts.length})
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            Exposed Rev: {selectedTwinImpact.exposedRevenue.toLocaleString()}
                          </span>
                        </div>
                        {selectedTwinImpact.possibleDownstreamImpacts.length === 0 ? (
                          <div className="text-slate-400">No multi-hop downstream entities linked.</div>
                        ) : (
                          selectedTwinImpact.possibleDownstreamImpacts.map((imp, idx) => (
                            <div
                              key={idx}
                              className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 space-y-0.5"
                            >
                              <div className="font-medium text-slate-900 dark:text-white">
                                {imp.type}: {imp.label}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">{imp.pathSummary}</div>
                              {imp.containsCorrelation && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                  Includes correlation hypothesis (not proven causal)
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {selectedTwinImpact.upstreamDrivers.length > 0 && (
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                        <div className="font-semibold text-slate-700 dark:text-slate-200">
                          UPSTREAM DEPENDENCY DRIVERS ({selectedTwinImpact.upstreamDrivers.length})
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {selectedTwinImpact.upstreamDrivers.map((up, idx) => (
                            <div key={idx} className="p-2 rounded border border-slate-100 dark:border-slate-800">
                              <div className="font-medium text-slate-900 dark:text-white">
                                {up.type}: {up.label}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">{up.pathSummary}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* TAB 4: AI RISK INVESTIGATION AGENT & RISK MANAGEMENT CENTER */}
          {/* ============================================================== */}
          {activeTab === 'investigate' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Alert Selector */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 max-h-[46rem] overflow-y-auto">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white pb-2 border-b border-slate-100 dark:border-slate-800">
                  Risk Queue ({displayedAlerts.length})
                </h2>
                {displayedAlerts.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      setSelectedAlertId(a.id);
                      setLatestAiInvestigation(null);
                      setAssigneeInput(a.assignedTo || '');
                      setResolutionInput(a.resolutionNote || '');
                    }}
                    className={`w-full text-left p-3 rounded-lg border text-xs space-y-1 cursor-pointer ${
                      selectedAlert?.id === a.id
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className={severityTextClass(a.severity)}>{a.severity}</span>
                      <span className={statusTextClass(a.status)}>{a.status.replace(/_/g, ' ')}</span>
                    </div>
                    <div className="font-medium text-slate-900 dark:text-white">{a.title}</div>
                    <div className="text-[11px] text-slate-500">
                      Score {a.riskScore} · {a.assignedTo ? `Owner: ${a.assignedTo}` : 'Unassigned'}
                    </div>
                  </button>
                ))}
              </div>

              {/* Detail & Actions */}
              <div className="lg:col-span-2 space-y-6">
                {!selectedAlert ? (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
                    Select a risk alert to investigate or manage.
                  </div>
                ) : (
                  <>
                    {/* Gemini Risk Investigation Agent Card */}
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                        <div>
                          <div className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                            GEMINI RISK INVESTIGATION AGENT
                          </div>
                          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                            {selectedAlert.title}
                          </h2>
                        </div>
                        <button
                          type="button"
                          disabled={!canMutate || investigating}
                          onClick={handleRunAiInvestigation}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          {investigating ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Bot className="w-3.5 h-3.5" />
                          )}
                          {investigating ? 'Investigating...' : 'Run AI Investigation'}
                        </button>
                      </div>

                      {(() => {
                        const activeInv =
                          latestAiInvestigation || selectedAlertInvestigations[0] || null;
                        if (!activeInv) {
                          return (
                            <div className="text-xs text-slate-500 py-4">
                              Click <strong>Run AI Investigation</strong> to retrieve referenced records, compare historical risk events, generate competing explanations, identify missing evidence, and separate correlation from causation.
                            </div>
                          );
                        }
                        return (
                          <div className="space-y-4 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                              <span>Model: {activeInv.modelUsed}</span>
                              <span>Tools: {activeInv.invokedTools.join(' · ')}</span>
                            </div>
                            <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                              {activeInv.summary}
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  OBSERVED FACTS
                                </div>
                                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                                  {activeInv.observedFacts.map((f, i) => (
                                    <li key={i}>{f}</li>
                                  ))}
                                </ul>
                              </div>
                              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                                <div className="font-semibold text-amber-700 dark:text-amber-400">
                                  COMPETING EXPLANATIONS
                                </div>
                                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                                  {activeInv.competingExplanations.map((c, i) => (
                                    <li key={i}>{c}</li>
                                  ))}
                                </ul>
                              </div>
                              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                                <div className="font-semibold text-slate-700 dark:text-slate-200">
                                  MISSING INFORMATION TO VERIFY
                                </div>
                                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                                  {activeInv.missingInformation.map((m, i) => (
                                    <li key={i}>{m}</li>
                                  ))}
                                </ul>
                              </div>
                              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                                <div className="font-semibold text-indigo-700 dark:text-indigo-400">
                                  RECOMMENDED INVESTIGATION STEPS
                                </div>
                                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                                  {activeInv.recommendedSteps.map((s, i) => (
                                    <li key={i}>{s}</li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-600 dark:text-slate-300">
                              <span className="font-semibold">Correlation vs Causation: </span>
                              {activeInv.correlationVsCausationNote}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Lifecycle & Mitigation Workflows */}
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ClipboardList className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                            Risk Management Center
                          </h3>
                        </div>
                        {!demoMode && !isSelectedAlertPersisted && canMutate && (
                          <button
                            type="button"
                            onClick={() => runLiveEvaluation(true)}
                            className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            Sync alert to Firestore to enable lifecycle tracking
                          </button>
                        )}
                      </div>

                      {demoMode ? (
                        <div className="text-xs text-amber-700 dark:text-amber-300">
                          Synthetic Demo Mode is read-only. Exit Demo Mode and save a real workspace scan to assign owners, stage tasks, and resolve alerts.
                        </div>
                      ) : !isSelectedAlertPersisted ? (
                        <div className="text-xs text-slate-500">
                          Click <strong>Save Scan & Sync Alerts</strong> at the top right to persist this alert before assigning owners or staging mitigation tasks.
                        </div>
                      ) : (
                        <div className="space-y-5 text-xs">
                          {/* Status & Assignment */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <label className="block font-medium text-slate-700 dark:text-slate-200">
                                Assign Risk Owner
                              </label>
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={assigneeInput}
                                  onChange={(e) => setAssigneeInput(e.target.value)}
                                  placeholder="e.g. Finance Controller"
                                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                                />
                                <button
                                  type="button"
                                  disabled={!canMutate || actionBusy || !assigneeInput.trim()}
                                  onClick={() =>
                                    handleUpdateLifecycle(
                                      { assignedTo: assigneeInput.trim() },
                                      'ASSIGNED',
                                      `Assigned risk owner to ${assigneeInput.trim()}.`,
                                    )
                                  }
                                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                                >
                                  Assign
                                </button>
                              </div>
                            </div>

                            <div className="space-y-2">
                              <label className="block font-medium text-slate-700 dark:text-slate-200">
                                Lifecycle Status
                              </label>
                              <div className="flex flex-wrap gap-1.5">
                                {(
                                  [
                                    ['UNDER_INVESTIGATION', 'Investigating'],
                                    ['MITIGATING', 'Mitigating'],
                                    ['RESOLVED', 'Mark Resolved'],
                                    ['OPEN', 'Reopen'],
                                  ] as Array<[RiskStatus, string]>
                                ).map(([st, label]) => (
                                  <button
                                    key={st}
                                    type="button"
                                    disabled={!canMutate || actionBusy || selectedAlert.status === st}
                                    onClick={() =>
                                      handleUpdateLifecycle(
                                        {
                                          status: st,
                                          ...(st === 'RESOLVED' && resolutionInput.trim()
                                            ? { resolutionNote: resolutionInput.trim() }
                                            : {}),
                                        },
                                        'STATUS_CHANGED',
                                        `Changed status from ${selectedAlert.status} to ${st}.${resolutionInput.trim() ? ` Note: ${resolutionInput.trim()}` : ''}`,
                                      )
                                    }
                                    className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer disabled:opacity-50 ${
                                      selectedAlert.status === st
                                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300'
                                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          {/* Comment / Resolution Note */}
                          <div className="space-y-2">
                            <label className="block font-medium text-slate-700 dark:text-slate-200">
                              Investigation Comment / Resolution Note
                            </label>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={commentInput}
                                onChange={(e) => {
                                  setCommentInput(e.target.value);
                                  setResolutionInput(e.target.value);
                                }}
                                placeholder="Add verification note, vendor update, or resolution evidence..."
                                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                              />
                              <button
                                type="button"
                                disabled={!canMutate || actionBusy || !commentInput.trim()}
                                onClick={() =>
                                  handleUpdateLifecycle({}, 'COMMENT_ADDED', commentInput.trim())
                                }
                                className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white cursor-pointer disabled:opacity-50"
                              >
                                Add Note
                              </button>
                            </div>
                          </div>

                          {/* Stage Corrective Action Plan + OperationsTask */}
                          <form
                            onSubmit={handleCreateMitigation}
                            className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3"
                          >
                            <div className="font-semibold text-slate-900 dark:text-white">
                              Stage Corrective Mitigation Plan
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <input
                                type="text"
                                value={mitigationTitle}
                                onChange={(e) => setMitigationTitle(e.target.value)}
                                placeholder={selectedAlert.recommendedAction.slice(0, 90)}
                                className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                              />
                              <input
                                type="text"
                                value={mitigationDept}
                                onChange={(e) => setMitigationDept(e.target.value)}
                                placeholder="Department"
                                className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                              />
                              <input
                                type="text"
                                value={mitigationOwner}
                                onChange={(e) => setMitigationOwner(e.target.value)}
                                placeholder="Owner name"
                                className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                              />
                              <input
                                type="date"
                                value={mitigationDue}
                                onChange={(e) => setMitigationDue(e.target.value)}
                                className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                              />
                              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                                <input
                                  type="checkbox"
                                  checked={createOpsTask}
                                  onChange={(e) => setCreateOpsTask(e.target.checked)}
                                />
                                Also stage Operations Task
                              </label>
                            </div>
                            <button
                              type="submit"
                              disabled={!canMutate || actionBusy}
                              className="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
                            >
                              Create Corrective Action Plan
                            </button>
                          </form>

                          {selectedAlertMitigations.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="font-semibold text-slate-700 dark:text-slate-200">
                                Linked Mitigation Plans ({selectedAlertMitigations.length})
                              </div>
                              {selectedAlertMitigations.map((m) => (
                                <div
                                  key={m.id}
                                  className="p-2.5 rounded border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                                >
                                  <div>
                                    <div className="font-medium text-slate-900 dark:text-white">
                                      {m.actionTitle}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      {m.department} · Owner: {m.ownerName} · Due: {m.dueDate}
                                      {m.linkedTaskId ? ` · Ops Task: ${m.linkedTaskId}` : ''}
                                    </div>
                                  </div>
                                  <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                                    {m.status}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Immutable Risk History Log */}
                      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Immutable Risk History ({selectedAlertHistory.length})
                        </div>
                        {selectedAlertHistory.length === 0 ? (
                          <div className="text-xs text-slate-400">No persisted history entries yet.</div>
                        ) : (
                          <div className="space-y-2 max-h-56 overflow-y-auto">
                            {selectedAlertHistory.map((h) => (
                              <div
                                key={h.id}
                                className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 text-xs space-y-0.5"
                              >
                                <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                                  <span>{h.eventType.replace(/_/g, ' ')}</span>
                                  <span>{h.actorLabel}</span>
                                </div>
                                <div className="text-slate-700 dark:text-slate-200">{h.comment}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
