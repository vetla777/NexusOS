import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Archive,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  GitBranch,
  History,
  Lightbulb,
  Loader2,
  Plus,
  Search,
  Share2,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  BusinessDecision,
  DecisionAssumption,
  DecisionCategory,
  DecisionEvidenceRecord,
  DecisionOutcomeMetric,
  DecisionStatus,
  DecisionVerdict,
  UserRole,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import {
  addDecisionEvidence,
  archiveDecisionRecord,
  askDecisionMemoryAdvisor,
  completeDecisionReview,
  createDecisionWithSnapshot,
  generateDecisionAiSummary,
  recordDecisionOutcomeResult,
  runDecisionLearningAndPersist,
  syncDecisionsToKnowledgeGraph,
  updateAssumptionValidation,
} from '../lib/decisionService';
import {
  buildDecisionTimeline,
  buildFollowUpReminders,
  findSimilarDecisions,
} from '../../server/engines/decisionMemoryEngine';
import { emitWorkspaceEvent } from '../lib/eventBusService';

export interface DecisionPrefillDraft {
  title?: string;
  category?: DecisionCategory;
  problemStatement?: string;
  description?: string;
  expectedOutcomeSummary?: string;
  linkedRiskAlertIds?: string[];
  linkedRecommendationIds?: string[];
  linkedEntityRefs?: Array<{ entityType: string; entityId: string; label: string }>;
}

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenKnowledgeGraph?: (entityHint?: string) => void;
  prefillDraft?: DecisionPrefillDraft | null;
  onClearPrefill?: () => void;
}

type DecisionTab = 'registry' | 'timeline' | 'learning';

const DECISION_CATEGORIES: DecisionCategory[] = [
  'FINANCIAL',
  'INVENTORY',
  'CUSTOMER',
  'OPERATIONS',
  'MARKETING',
  'SUPPLIER',
  'EXPANSION',
  'TECHNOLOGY',
  'STRATEGIC',
];

const METRIC_KEY_OPTIONS: Array<{
  key: DecisionOutcomeMetric['metricKey'];
  label: string;
  unit: DecisionOutcomeMetric['unit'];
}> = [
  { key: 'REVENUE', label: 'Period Revenue', unit: 'CURRENCY' },
  { key: 'OPERATING_PROFIT', label: 'Operating Profit', unit: 'CURRENCY' },
  { key: 'OPERATING_EXPENSES', label: 'Operating Expenses', unit: 'CURRENCY' },
  { key: 'GROSS_MARGIN_PCT', label: 'Gross Margin %', unit: 'PERCENT' },
  { key: 'INVENTORY_VALUE', label: 'Inventory Valuation', unit: 'CURRENCY' },
  { key: 'OVERDUE_RECEIVABLES', label: 'Overdue Receivables', unit: 'CURRENCY' },
  { key: 'CUSTOMERS_ACTIVE', label: 'Active Customers', unit: 'COUNT' },
  { key: 'CUSTOM', label: 'Custom KPI', unit: 'COUNT' },
];

function verdictClass(v: DecisionVerdict): string {
  if (v === 'SUCCESSFUL') return 'text-emerald-600 dark:text-emerald-400';
  if (v === 'UNSUCCESSFUL') return 'text-red-600 dark:text-red-400';
  if (v === 'MIXED') return 'text-amber-600 dark:text-amber-400';
  return 'text-slate-500 dark:text-slate-400';
}

export function DecisionMemoryPage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenKnowledgeGraph,
  prefillDraft,
  onClearPrefill,
}: Props) {
  const canMutate = role !== 'VIEWER';
  const isAdmin = role === 'ADMIN' || role === 'OWNER';

  const decisions = useMemo(() => dataset.businessDecisions || [], [dataset.businessDecisions]);
  const evidenceAll = useMemo(() => dataset.decisionEvidence || [], [dataset.decisionEvidence]);
  const assumptionsAll = useMemo(
    () => dataset.decisionAssumptions || [],
    [dataset.decisionAssumptions],
  );
  const alternativesAll = useMemo(
    () => dataset.decisionAlternatives || [],
    [dataset.decisionAlternatives],
  );
  const snapshotsAll = useMemo(() => dataset.decisionSnapshots || [], [dataset.decisionSnapshots]);
  const outcomesAll = useMemo(
    () => dataset.decisionOutcomeMetrics || [],
    [dataset.decisionOutcomeMetrics],
  );
  const reviewsAll = useMemo(() => dataset.decisionReviews || [], [dataset.decisionReviews]);
  const lessonsAll = useMemo(() => dataset.decisionLessons || [], [dataset.decisionLessons]);
  const historyAll = useMemo(() => dataset.decisionHistory || [], [dataset.decisionHistory]);

  const [activeTab, setActiveTab] = useState<DecisionTab>('registry');
  const [selectedDecisionId, setSelectedDecisionId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [catFilter, setCatFilter] = useState<'ALL' | DecisionCategory>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DecisionStatus>('ALL');
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | DecisionVerdict>('ALL');

  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Create Decision Form State
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DecisionCategory>('FINANCIAL');
  const [businessUnit, setBusinessUnit] = useState('Operations');
  const [decisionDate, setDecisionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [followUpDate, setFollowUpDate] = useState(() =>
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
  );
  const [retentionDays, setRetentionDays] = useState<number>(1825);
  const [problemStatement, setProblemStatement] = useState('');
  const [description, setDescription] = useState('');
  const [expectedSummary, setExpectedSummary] = useState('');
  const [metricKey, setMetricKey] = useState<DecisionOutcomeMetric['metricKey']>('OPERATING_PROFIT');
  const [expectedVal, setExpectedVal] = useState<string>('');
  const [baselineVal, setBaselineVal] = useState<string>('0');
  const [assumptionDraft, setAssumptionDraft] = useState('');
  const [assumptionCat, setAssumptionCat] = useState<DecisionAssumption['category']>('DEMAND');
  const [alternativeTitle, setAlternativeTitle] = useState('');
  const [alternativeReason, setAlternativeReason] = useState('');
  const [linkedRiskIds, setLinkedRiskIds] = useState<string[]>([]);
  const [linkedRecIds, setLinkedRecIds] = useState<string[]>([]);
  const [linkedScenarioIds, setLinkedScenarioIds] = useState<string[]>([]);

  // Detail Actions
  const [actualInputs, setActualInputs] = useState<Record<string, string>>({});
  const [newEvTitle, setNewEvTitle] = useState('');
  const [newEvType, setNewEvType] = useState<DecisionEvidenceRecord['evidenceType']>('FINANCIAL_METRIC');
  const [newEvRef, setNewEvRef] = useState('');
  const [newEvSummary, setNewEvSummary] = useState('');

  // Follow-up Review Form
  const [reviewVerdict, setReviewVerdict] = useState<DecisionVerdict>('SUCCESSFUL');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewUnexpected, setReviewUnexpected] = useState('');
  const [reviewConfounding, setReviewConfounding] = useState(
    'Evaluated alongside external seasonal demand and supplier lead-time conditions.',
  );

  // Advisor & Precedent Q&A
  const [advisorQuestion, setAdvisorQuestion] = useState(
    'What happened the last time we made a comparable operational or financial decision?',
  );
  const [advisorAnswer, setAdvisorAnswer] = useState<{
    answer: string;
    modelUsed: string;
    citedDecisionIds: string[];
    keyLessons: string[];
    caveat: string;
  } | null>(null);

  useEffect(() => {
    if (prefillDraft) {
      setShowCreate(true);
      setActiveTab('registry');
      if (prefillDraft.title) setTitle(prefillDraft.title);
      if (prefillDraft.category) setCategory(prefillDraft.category);
      if (prefillDraft.problemStatement) setProblemStatement(prefillDraft.problemStatement);
      if (prefillDraft.description) setDescription(prefillDraft.description);
      if (prefillDraft.expectedOutcomeSummary) setExpectedSummary(prefillDraft.expectedOutcomeSummary);
      if (prefillDraft.linkedRiskAlertIds) setLinkedRiskIds(prefillDraft.linkedRiskAlertIds);
      if (prefillDraft.linkedRecommendationIds) setLinkedRecIds(prefillDraft.linkedRecommendationIds);
    }
  }, [prefillDraft]);

  useEffect(() => {
    if (!selectedDecisionId && decisions.length > 0) {
      setSelectedDecisionId(decisions[0].id);
    } else if (selectedDecisionId && !decisions.some((d) => d.id === selectedDecisionId)) {
      setSelectedDecisionId(decisions[0]?.id || '');
    }
  }, [decisions, selectedDecisionId]);

  const reminders = useMemo(
    () => buildFollowUpReminders(decisions, reviewsAll, outcomesAll),
    [decisions, reviewsAll, outcomesAll],
  );

  const overdueReminders = useMemo(
    () => reminders.filter((r) => r.urgency === 'OVERDUE' || r.urgency === 'DUE_SOON'),
    [reminders],
  );

  const timelineItems = useMemo(
    () =>
      buildDecisionTimeline({
        decisions,
        reviews: reviewsAll,
        outcomes: outcomesAll,
        categoryFilter: catFilter,
        statusFilter,
        verdictFilter,
      }).filter((item) => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return true;
        return (
          item.decision.title.toLowerCase().includes(q) ||
          item.decision.description.toLowerCase().includes(q) ||
          item.decision.businessUnit.toLowerCase().includes(q)
        );
      }),
    [decisions, reviewsAll, outcomesAll, catFilter, statusFilter, verdictFilter, searchQuery],
  );

  const selectedDecision = useMemo(
    () => decisions.find((d) => d.id === selectedDecisionId) || decisions[0] || null,
    [decisions, selectedDecisionId],
  );

  const selectedSnapshot = useMemo(
    () =>
      selectedDecision
        ? snapshotsAll.find((s) => s.decisionId === selectedDecision.id)
        : undefined,
    [snapshotsAll, selectedDecision],
  );
  const selectedEvidence = useMemo(
    () =>
      selectedDecision ? evidenceAll.filter((e) => e.decisionId === selectedDecision.id) : [],
    [evidenceAll, selectedDecision],
  );
  const selectedAssumptions = useMemo(
    () =>
      selectedDecision
        ? assumptionsAll.filter((a) => a.decisionId === selectedDecision.id)
        : [],
    [assumptionsAll, selectedDecision],
  );
  const selectedAlternatives = useMemo(
    () =>
      selectedDecision
        ? alternativesAll.filter((a) => a.decisionId === selectedDecision.id)
        : [],
    [alternativesAll, selectedDecision],
  );
  const selectedOutcomes = useMemo(
    () => (selectedDecision ? outcomesAll.filter((o) => o.decisionId === selectedDecision.id) : []),
    [outcomesAll, selectedDecision],
  );
  const selectedReviews = useMemo(
    () => (selectedDecision ? reviewsAll.filter((r) => r.decisionId === selectedDecision.id) : []),
    [reviewsAll, selectedDecision],
  );
  const selectedHistory = useMemo(
    () => (selectedDecision ? historyAll.filter((h) => h.decisionId === selectedDecision.id) : []),
    [historyAll, selectedDecision],
  );

  const similarMatches = useMemo(() => {
    if (!selectedDecision) {
      return findSimilarDecisions({
        queryText: advisorQuestion,
        decisions,
        outcomes: outcomesAll,
        limit: 5,
      });
    }
    return findSimilarDecisions({
      queryText: `${selectedDecision.title} ${selectedDecision.problemStatement}`,
      category: selectedDecision.category,
      businessUnit: selectedDecision.businessUnit,
      linkedEntityIds: selectedDecision.linkedEntityRefs.map((r) => r.entityId),
      excludeDecisionId: selectedDecision.id,
      decisions,
      outcomes: outcomesAll,
      limit: 4,
    });
  }, [selectedDecision, advisorQuestion, decisions, outcomesAll]);

  const handleCreateDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate || !title.trim() || !problemStatement.trim()) return;
    setBusy('create');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const metMeta = METRIC_KEY_OPTIONS.find((m) => m.key === metricKey) || METRIC_KEY_OPTIONS[0];
      const expectedMetrics =
        expectedVal.trim() !== '' && !Number.isNaN(Number(expectedVal))
          ? [
              {
                metricKey,
                metricLabel: metMeta.label,
                unit: metMeta.unit,
                expectedValue: Number(expectedVal),
                baselineValue: Number(baselineVal || 0),
                sourceNote: 'Target baseline defined at decision approval.',
              },
            ]
          : [];

      const evidencePayload: Array<{
        evidenceType: DecisionEvidenceRecord['evidenceType'];
        title: string;
        sourceRefId: string;
        summary: string;
      }> = [];
      for (const rId of linkedRiskIds) {
        const ra = (dataset.riskAlerts || []).find((a) => a.id === rId);
        if (ra) {
          evidencePayload.push({
            evidenceType: 'RISK_ALERT',
            title: ra.title,
            sourceRefId: ra.id,
            summary: `${ra.severity} ${ra.category} alert (score ${ra.riskScore}/100): ${ra.description.slice(0, 300)}`,
          });
        }
      }
      for (const recId of linkedRecIds) {
        const rec = (dataset.recommendations || []).find((r) => r.id === recId);
        if (rec) {
          evidencePayload.push({
            evidenceType: 'AI_RECOMMENDATION',
            title: rec.title,
            sourceRefId: rec.id,
            summary: `${rec.agentType} recommendation (${rec.status}): ${rec.rationale.slice(0, 300)}`,
          });
        }
      }

      const created = await createDecisionWithSnapshot({
        workspace,
        user,
        dataset,
        decisionInput: {
          title: title.trim(),
          category,
          description: description.trim() || problemStatement.trim(),
          problemStatement: problemStatement.trim(),
          expectedOutcomeSummary:
            expectedSummary.trim() || 'Improve target metric against captured baseline.',
          decisionDate,
          businessUnit: businessUnit.trim() || 'Executive',
          followUpDate,
          retentionPolicyDays: retentionDays,
          linkedEntityRefs: prefillDraft?.linkedEntityRefs || [],
          linkedRiskAlertIds: linkedRiskIds,
          linkedScenarioIds,
          linkedRecommendationIds: linkedRecIds,
          linkedPreviousDecisionIds: [],
        },
        assumptions: assumptionDraft.trim()
          ? [{ statement: assumptionDraft.trim(), category: assumptionCat, confidenceLevel: 'MEDIUM' }]
          : [],
        alternatives: alternativeTitle.trim()
          ? [
              {
                title: alternativeTitle.trim(),
                description: alternativeTitle.trim(),
                estimatedUpside: '',
                estimatedRisk: '',
                rejectionReason: alternativeReason.trim() || 'Deprioritized against primary option.',
              },
            ]
          : [],
        evidence: evidencePayload,
        expectedMetrics,
      });

      setSelectedDecisionId(created.decision.id);
      setShowCreate(false);
      setTitle('');
      setProblemStatement('');
      setDescription('');
      setExpectedSummary('');
      setExpectedVal('');
      setAssumptionDraft('');
      setAlternativeTitle('');
      setAlternativeReason('');
      setLinkedRiskIds([]);
      setLinkedRecIds([]);
      setLinkedScenarioIds([]);
      onClearPrefill?.();
      void emitWorkspaceEvent({
        workspace,
        user,
        dataset: {
          ...dataset,
          businessDecisions: [created.decision, ...(dataset.businessDecisions || [])],
        },
        eventType: 'decision.recorded',
        sourceEntity: 'BusinessDecision',
        sourceEntityId: created.decision.id,
        idempotencyKey: `${workspace.id}:decision:${created.decision.id}`,
        payload: {
          title: created.decision.title,
          category: created.decision.category,
          snapshotId: created.snapshot.id,
        },
      });
      await onRefresh();
      setStatusMsg(
        `Decision "${created.decision.title}" recorded with immutable snapshot ${created.snapshot.id}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record decision.');
    } finally {
      setBusy(null);
    }
  };

  const handleMeasureOutcome = async (
    metric: DecisionOutcomeMetric,
    useWorkspaceData: boolean,
  ) => {
    if (!selectedDecision || !canMutate) return;
    setBusy(`out_${metric.id}`);
    setErrorMsg(null);
    try {
      const rawInput = actualInputs[metric.id];
      const numericInput =
        !useWorkspaceData && rawInput !== undefined && rawInput.trim() !== ''
          ? Number(rawInput)
          : null;

      await recordDecisionOutcomeResult({
        workspace,
        user,
        decision: selectedDecision,
        metric,
        actualValueInput: numericInput,
        dataset: useWorkspaceData ? dataset : undefined,
        sourceNote: useWorkspaceData
          ? 'Measured deterministically from current NexusOS workspace records.'
          : 'Operator-verified actual measurement.',
      });
      await onRefresh();
      setStatusMsg(`Updated actual outcome for "${metric.metricLabel}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Outcome evaluation failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleAddEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDecision || !canMutate || !newEvTitle.trim()) return;
    setBusy('add_ev');
    setErrorMsg(null);
    try {
      await addDecisionEvidence(workspace, user, selectedDecision, {
        evidenceType: newEvType,
        title: newEvTitle.trim(),
        sourceRefId: newEvRef.trim() || 'workspace',
        summary: newEvSummary.trim() || newEvTitle.trim(),
      });
      setNewEvTitle('');
      setNewEvRef('');
      setNewEvSummary('');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to link evidence.');
    } finally {
      setBusy(null);
    }
  };

  const handleCompleteReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDecision || !canMutate || !reviewNotes.trim()) return;
    setBusy('review');
    setErrorMsg(null);
    try {
      const existingPending = selectedReviews.find((r) => r.status !== 'COMPLETED');
      await completeDecisionReview({
        workspace,
        user,
        decision: selectedDecision,
        existingReview: existingPending,
        verdict: reviewVerdict,
        assessmentNotes: reviewNotes,
        unexpectedConsequences: reviewUnexpected,
        confoundingFactorsNote: reviewConfounding,
      });
      setReviewNotes('');
      setReviewUnexpected('');
      await onRefresh();
      setStatusMsg(`Follow-up review recorded (${reviewVerdict}) & decision version incremented.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to complete review.');
    } finally {
      setBusy(null);
    }
  };

  const handleRunLearning = async () => {
    if (!canMutate) return;
    setBusy('learn');
    setErrorMsg(null);
    try {
      const res = await runDecisionLearningAndPersist(workspace, user, dataset);
      await onRefresh();
      setStatusMsg(
        `Decision Learning Engine completed: ${res.newLessonsCount} new institutional lesson(s) captured across ${res.reminders.length} active schedule check(s).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Decision learning run failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleSyncKnowledgeGraph = async () => {
    if (!canMutate) return;
    setBusy('sync_kg');
    setErrorMsg(null);
    try {
      const out = await syncDecisionsToKnowledgeGraph(workspace, user, dataset);
      await onRefresh();
      setStatusMsg(
        `Synced ${out.entitiesSynced} MANAGEMENT_DECISION entity node(s) and ${out.relationshipsSynced} evidence-backed relationship(s) into the Knowledge Graph.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Knowledge Graph sync failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateSummary = async () => {
    if (!selectedDecision || !canMutate) return;
    setBusy('ai_sum');
    setErrorMsg(null);
    try {
      await generateDecisionAiSummary({
        workspace,
        decision: selectedDecision,
        evidence: selectedEvidence,
        assumptions: selectedAssumptions,
        outcomes: selectedOutcomes,
        snapshot: selectedSnapshot,
        reviews: selectedReviews,
      });
      await onRefresh();
      setStatusMsg('Generated evidence-grounded executive summary.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI summary generation failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleAskAdvisor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advisorQuestion.trim()) return;
    setBusy('advisor');
    setErrorMsg(null);
    try {
      const res = await askDecisionMemoryAdvisor({
        workspaceId: workspace.id,
        question: advisorQuestion.trim(),
        dataset,
      });
      setAdvisorAnswer(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Decision Memory Advisor failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <BookOpenCheck className="w-6 h-6 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              Business Decision Memory & Institutional Learning
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Capture management decisions with immutable baseline context snapshots, test assumptions, compare expected vs actual outcomes, and prevent repeated strategic mistakes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canMutate && (
            <button
              type="button"
              onClick={handleSyncKnowledgeGraph}
              disabled={busy === 'sync_kg' || decisions.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {busy === 'sync_kg' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5 text-indigo-600" />}
              Sync to Knowledge Graph
            </button>
          )}
          {canMutate && (
            <button
              type="button"
              onClick={() => {
                setShowCreate((v) => !v);
                setActiveTab('registry');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Decision
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Recorded Decisions</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
            {decisions.length}
          </div>
          <div className="text-[11px] text-slate-500">{snapshotsAll.length} immutable snapshots</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Pending / Overdue Reviews</div>
          <div
            className={`text-2xl font-mono tabular-nums font-semibold ${
              overdueReminders.some((r) => r.urgency === 'OVERDUE')
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {reminders.length}
          </div>
          <div className="text-[11px] text-slate-500">
            {reminders.filter((r) => r.urgency === 'OVERDUE').length} overdue follow-up(s)
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Measured Outcome KPIs</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
            {outcomesAll.filter((o) => o.actualValue !== null).length}
            <span className="text-xs font-normal text-slate-400"> / {outcomesAll.length}</span>
          </div>
          <div className="text-[11px] text-slate-500">Never fabricated; actual records only</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Institutional Lessons</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-indigo-600 dark:text-indigo-400">
            {lessonsAll.length}
          </div>
          <div className="text-[11px] text-slate-500">Cross-decision learning patterns</div>
        </div>
      </div>

      {/* Overdue / Due Soon Follow-up Alert Strip */}
      {overdueReminders.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 rounded-xl p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
            <CalendarClock className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>{overdueReminders.length} decision review(s) due:</strong>{' '}
              {overdueReminders
                .slice(0, 3)
                .map((r) => `${r.decisionTitle} (${r.urgency}, ${r.followUpDate})`)
                .join(' · ')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedDecisionId(overdueReminders[0].decisionId);
              setActiveTab('registry');
            }}
            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
          >
            Inspect Due Decision →
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-3"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
        {(
          [
            ['registry', 'Decision Registry & Detail', BookOpenCheck],
            ['timeline', 'Decision Timeline', History],
            ['learning', 'Learning Engine & AI Advisor', Lightbulb],
          ] as Array<[DecisionTab, string, React.ComponentType<{ className?: string }>]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              activeTab === id
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Create Decision Drawer */}
      {showCreate && canMutate && (
        <form
          onSubmit={handleCreateDecision}
          className="bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-800 rounded-xl p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Record New Business Decision (Captures Immutable Context Snapshot)
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowCreate(false);
                onClearPrefill?.();
              }}
              className="text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium">Decision Title</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Shift 40% safety stock to Secondary Nordic Supplier"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DecisionCategory)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {DECISION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium">Business Unit</span>
              <input
                type="text"
                value={businessUnit}
                onChange={(e) => setBusinessUnit(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Decision Date</span>
              <input
                type="date"
                required
                value={decisionDate}
                onChange={(e) => setDecisionDate(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Scheduled Follow-Up Review Date</span>
              <input
                type="date"
                required
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
              />
            </label>

            <label className="space-y-1 md:col-span-2">
              <span className="font-medium">Problem Statement & Context</span>
              <textarea
                required
                rows={2}
                value={problemStatement}
                onChange={(e) => setProblemStatement(e.target.value)}
                placeholder="What operational or financial problem is this decision addressing?"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Governance Retention (Days)</span>
              <input
                type="number"
                min={30}
                max={3650}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
              />
            </label>

            <label className="space-y-1 md:col-span-3">
              <span className="font-medium">Expected Outcome Summary</span>
              <input
                type="text"
                value={expectedSummary}
                onChange={(e) => setExpectedSummary(e.target.value)}
                placeholder="Quantified business target expected after execution..."
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>

            {/* Primary Expected Metric */}
            <label className="space-y-1">
              <span className="font-medium">Primary Target Metric</span>
              <select
                value={metricKey}
                onChange={(e) =>
                  setMetricKey(e.target.value as DecisionOutcomeMetric['metricKey'])
                }
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {METRIC_KEY_OPTIONS.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label} ({m.unit})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium">Baseline Value</span>
              <input
                type="number"
                step="any"
                value={baselineVal}
                onChange={(e) => setBaselineVal(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Expected Target Value</span>
              <input
                type="number"
                step="any"
                value={expectedVal}
                onChange={(e) => setExpectedVal(e.target.value)}
                placeholder="e.g. 125000"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
              />
            </label>

            {/* Key Assumption & Alternative */}
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium">Key Assumption to Validate Later</span>
              <input
                type="text"
                value={assumptionDraft}
                onChange={(e) => setAssumptionDraft(e.target.value)}
                placeholder="e.g. Customer churn stays below 4% despite 5% price adjustment"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Assumption Category</span>
              <select
                value={assumptionCat}
                onChange={(e) => setAssumptionCat(e.target.value as DecisionAssumption['category'])}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="DEMAND">DEMAND</option>
                <option value="COST">COST</option>
                <option value="SUPPLIER">SUPPLIER</option>
                <option value="PRICING">PRICING</option>
                <option value="TIMELINE">TIMELINE</option>
                <option value="CAPACITY">CAPACITY</option>
                <option value="OTHER">OTHER</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium">Rejected Alternative Option</span>
              <input
                type="text"
                value={alternativeTitle}
                onChange={(e) => setAlternativeTitle(e.target.value)}
                placeholder="e.g. Maintain single-source contract"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium">Why Rejected</span>
              <input
                type="text"
                value={alternativeReason}
                onChange={(e) => setAlternativeReason(e.target.value)}
                placeholder="Reason alternative was not selected..."
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>

            {/* Cross-Module Link Pickers */}
            {(dataset.riskAlerts || []).length > 0 && (
              <label className="space-y-1">
                <span className="font-medium">Link Risk Alert</span>
                <select
                  value={linkedRiskIds[0] || ''}
                  onChange={(e) => setLinkedRiskIds(e.target.value ? [e.target.value] : [])}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">None linked</option>
                  {(dataset.riskAlerts || []).slice(0, 15).map((r) => (
                    <option key={r.id} value={r.id}>
                      [{r.severity}] {r.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {dataset.scenarios.length > 0 && (
              <label className="space-y-1">
                <span className="font-medium">Link Scenario Lab Simulation</span>
                <select
                  value={linkedScenarioIds[0] || ''}
                  onChange={(e) => setLinkedScenarioIds(e.target.value ? [e.target.value] : [])}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">None linked</option>
                  {dataset.scenarios.slice(0, 15).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {dataset.recommendations.length > 0 && (
              <label className="space-y-1">
                <span className="font-medium">Link AI Recommendation</span>
                <select
                  value={linkedRecIds[0] || ''}
                  onChange={(e) => setLinkedRecIds(e.target.value ? [e.target.value] : [])}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">None linked</option>
                  {dataset.recommendations.slice(0, 15).map((r) => (
                    <option key={r.id} value={r.id}>
                      [{r.status}] {r.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy === 'create'}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {busy === 'create' ? 'Capturing Snapshot & Saving...' : 'Save Decision & Lock Context Snapshot'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: DECISION REGISTRY & DETAIL */}
      {activeTab === 'registry' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Left Column: Filterable Registry List */}
          <div className="space-y-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search decisions..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="Filter decision category"
                  value={catFilter}
                  onChange={(e) => setCatFilter(e.target.value as 'ALL' | DecisionCategory)}
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="ALL">All Categories</option>
                  {DECISION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter verdict"
                  value={verdictFilter}
                  onChange={(e) => setVerdictFilter(e.target.value as 'ALL' | DecisionVerdict)}
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="ALL">All Verdicts</option>
                  <option value="PENDING">Pending</option>
                  <option value="SUCCESSFUL">Successful</option>
                  <option value="MIXED">Mixed</option>
                  <option value="UNSUCCESSFUL">Unsuccessful</option>
                  <option value="INCONCLUSIVE">Inconclusive</option>
                </select>
              </div>
            </div>

            {timelineItems.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center text-xs text-slate-500">
                No decisions recorded matching your filters. Click "Record Decision" above to begin building institutional memory.
              </div>
            ) : (
              <div className="space-y-2 max-h-[680px] overflow-y-auto pr-1">
                {timelineItems.map(({ decision, outcomesCount, measuredOutcomesCount }) => {
                  const selected = selectedDecision?.id === decision.id;
                  return (
                    <button
                      key={decision.id}
                      type="button"
                      onClick={() => setSelectedDecisionId(decision.id)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                        selected
                          ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                          {decision.category} · v{decision.version}
                        </span>
                        <span className={verdictClass(decision.verdict)}>{decision.verdict}</span>
                      </div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {decision.title}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {decision.decisionDate} · Follow-up {decision.followUpDate} · {measuredOutcomesCount}/{outcomesCount} KPIs
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right 2 Columns: Decision Inspector */}
          <div className="xl:col-span-2 space-y-4">
            {!selectedDecision ? (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500">
                Select a decision from the registry or record a new decision to inspect its snapshot, assumptions, expected vs actual variance, and historical audit trail.
              </div>
            ) : (
              <>
                {/* Main Decision Card */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                          {selectedDecision.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{selectedDecision.businessUnit}</span>
                        <span aria-hidden="true">·</span>
                        <span>Status: {selectedDecision.status}</span>
                        <span aria-hidden="true">·</span>
                        <span className={verdictClass(selectedDecision.verdict)}>
                          Verdict: {selectedDecision.verdict}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>v{selectedDecision.version}</span>
                      </div>
                      <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                        {selectedDecision.title}
                      </h2>
                      <div className="text-[11px] text-slate-500">
                        Owner: {selectedDecision.decisionOwnerLabel} · Decided {selectedDecision.decisionDate} · Follow-Up {selectedDecision.followUpDate} · Retention {selectedDecision.retentionPolicyDays} days
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canMutate && (
                        <button
                          type="button"
                          disabled={busy === 'ai_sum'}
                          onClick={handleGenerateSummary}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3 text-indigo-600" />
                          {busy === 'ai_sum' ? 'Summarizing...' : 'AI Summary'}
                        </button>
                      )}
                      {onOpenKnowledgeGraph && (
                        <button
                          type="button"
                          onClick={() => onOpenKnowledgeGraph(selectedDecision.title)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <GitBranch className="w-3 h-3 text-indigo-600" />
                          Knowledge Graph
                        </button>
                      )}
                      {isAdmin && selectedDecision.status !== 'ARCHIVED' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await archiveDecisionRecord(workspace, user, selectedDecision);
                            await onRefresh();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Archive className="w-3 h-3" />
                          Archive
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-200">
                        Problem Statement
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                        {selectedDecision.problemStatement}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-200">
                        Expected Outcome
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                        {selectedDecision.expectedOutcomeSummary}
                      </p>
                    </div>
                  </div>

                  {selectedDecision.aiSummary && (
                    <div className="p-3 rounded-lg bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 text-xs text-slate-700 dark:text-slate-200">
                      <div className="font-semibold text-indigo-800 dark:text-indigo-300 mb-0.5">
                        AI Executive Synthesis
                      </div>
                      {selectedDecision.aiSummary}
                    </div>
                  )}
                </div>

                {/* Immutable Context Snapshot */}
                {selectedSnapshot && (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-sm font-semibold">
                        Immutable Baseline Context Snapshot (v{selectedSnapshot.snapshotVersion})
                      </h3>
                      <span className="font-mono text-[11px] text-slate-400">
                        Locked {selectedSnapshot.capturedAt.slice(0, 16)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs font-mono tabular-nums">
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">REVENUE</div>
                        <div className="font-semibold">${selectedSnapshot.metrics.revenue.toLocaleString()}</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">OP PROFIT</div>
                        <div className="font-semibold">${selectedSnapshot.metrics.operatingProfit.toLocaleString()}</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">INVENTORY VAL</div>
                        <div className="font-semibold">${selectedSnapshot.metrics.inventoryValue.toLocaleString()}</div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">CASH POS</div>
                        <div className="font-semibold">
                          {selectedSnapshot.metrics.cashPosition === null
                            ? 'Unrecorded'
                            : `$${selectedSnapshot.metrics.cashPosition.toLocaleString()}`}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">OPEN RISKS</div>
                        <div className="font-semibold">{selectedSnapshot.metrics.openRiskCount}</div>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {selectedSnapshot.dataCompletenessNote}
                    </div>
                  </div>
                )}

                {/* Expectation vs Actual Outcomes Table */}
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold">
                      Expectation vs Actual Outcome Tracking ({selectedOutcomes.length})
                    </h3>
                    <span className="text-[11px] text-slate-400">
                      Missing outcomes stay AWAITING ACTUAL until verified
                    </span>
                  </div>

                  {selectedOutcomes.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No quantitative KPI expectations defined on this decision.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                            <th className="py-2 text-left font-medium">Metric</th>
                            <th className="py-2 text-right font-medium">Baseline</th>
                            <th className="py-2 text-right font-medium">Expected</th>
                            <th className="py-2 text-right font-medium">Actual</th>
                            <th className="py-2 text-right font-medium">Variance</th>
                            <th className="py-2 text-left font-medium pl-3">Status</th>
                            {canMutate && <th className="py-2 text-right font-medium">Measure</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {selectedOutcomes.map((m) => (
                            <tr key={m.id}>
                              <td className="py-2.5 font-medium">{m.metricLabel}</td>
                              <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">
                                {m.baselineValue}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums font-medium">
                                {m.expectedValue}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums">
                                {m.actualValue === null ? 'Pending' : m.actualValue}
                              </td>
                              <td className="py-2.5 text-right font-mono tabular-nums">
                                {m.variancePct === null
                                  ? '--'
                                  : `${m.variancePct > 0 ? '+' : ''}${m.variancePct}%`}
                              </td>
                              <td className="py-2.5 pl-3 font-mono text-[11px]">{m.status}</td>
                              {canMutate && (
                                <td className="py-2.5 text-right">
                                  <div className="inline-flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="any"
                                      placeholder="Actual"
                                      value={actualInputs[m.id] ?? ''}
                                      onChange={(e) =>
                                        setActualInputs((prev) => ({
                                          ...prev,
                                          [m.id]: e.target.value,
                                        }))
                                      }
                                      className="w-20 px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-[11px]"
                                    />
                                    <button
                                      type="button"
                                      disabled={busy === `out_${m.id}`}
                                      onClick={() => handleMeasureOutcome(m, false)}
                                      className="px-2 py-1 rounded bg-slate-900 dark:bg-indigo-600 text-white text-[11px] cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    {m.metricKey !== 'CUSTOM' && (
                                      <button
                                        type="button"
                                        disabled={busy === `out_${m.id}`}
                                        onClick={() => handleMeasureOutcome(m, true)}
                                        className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] cursor-pointer"
                                      >
                                        Live Data
                                      </button>
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Evidence, Assumptions, Alternatives */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
                    <h3 className="font-display text-sm font-semibold">
                      Assumptions & Validation ({selectedAssumptions.length})
                    </h3>
                    {selectedAssumptions.length === 0 ? (
                      <p className="text-slate-500">No explicit assumptions logged.</p>
                    ) : (
                      <div className="space-y-2">
                        {selectedAssumptions.map((a) => (
                          <div
                            key={a.id}
                            className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 space-y-1.5"
                          >
                            <div className="flex items-center justify-between font-mono text-[10px]">
                              <span>
                                {a.category} · {a.confidenceLevel}
                              </span>
                              <span
                                className={
                                  a.validationStatus === 'VALIDATED'
                                    ? 'text-emerald-600'
                                    : a.validationStatus === 'INVALIDATED'
                                      ? 'text-red-600'
                                      : 'text-amber-600'
                                }
                              >
                                {a.validationStatus}
                              </span>
                            </div>
                            <div className="text-slate-800 dark:text-slate-200">{a.statement}</div>
                            {canMutate && (
                              <div className="flex gap-1.5 pt-1">
                                {(['VALIDATED', 'PARTIAL', 'INVALIDATED'] as const).map((st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={async () => {
                                      await updateAssumptionValidation({
                                        workspace,
                                        user,
                                        decision: selectedDecision,
                                        assumption: a,
                                        validationStatus: st,
                                        validationNotes: `Marked ${st} during decision review.`,
                                      });
                                      await onRefresh();
                                    }}
                                    className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    Mark {st}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {selectedAlternatives.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                        <div className="font-semibold text-slate-700 dark:text-slate-200">
                          Rejected Alternatives ({selectedAlternatives.length})
                        </div>
                        {selectedAlternatives.map((alt) => (
                          <div key={alt.id} className="text-[11px] text-slate-600 dark:text-slate-300">
                            <strong>{alt.title}:</strong> {alt.rejectionReason}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
                    <h3 className="font-display text-sm font-semibold">
                      Linked Evidence ({selectedEvidence.length})
                    </h3>
                    <div className="space-y-2 max-h-52 overflow-y-auto">
                      {selectedEvidence.length === 0 ? (
                        <p className="text-slate-500">No evidence records attached yet.</p>
                      ) : (
                        selectedEvidence.map((ev) => (
                          <div
                            key={ev.id}
                            className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 space-y-0.5"
                          >
                            <div className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
                              {ev.evidenceType} · {ev.sourceRefId}
                            </div>
                            <div className="font-medium text-slate-900 dark:text-white">{ev.title}</div>
                            <div className="text-slate-500">{ev.summary}</div>
                          </div>
                        ))
                      )}
                    </div>

                    {canMutate && (
                      <form onSubmit={handleAddEvidence} className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={newEvType}
                            onChange={(e) =>
                              setNewEvType(e.target.value as DecisionEvidenceRecord['evidenceType'])
                            }
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="FINANCIAL_METRIC">Financial Metric</option>
                            <option value="SCENARIO">Scenario Lab</option>
                            <option value="RISK_ALERT">Risk Alert</option>
                            <option value="SUPPLIER_RECORD">Supplier Record</option>
                            <option value="CUSTOMER_RECORD">Customer Record</option>
                            <option value="INVENTORY_RECORD">Inventory Record</option>
                          </select>
                          <input
                            type="text"
                            placeholder="Ref ID"
                            value={newEvRef}
                            onChange={(e) => setNewEvRef(e.target.value)}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                          />
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            placeholder="Attach supporting evidence..."
                            value={newEvTitle}
                            onChange={(e) => setNewEvTitle(e.target.value)}
                            className="flex-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                          />
                          <button
                            type="submit"
                            disabled={busy === 'add_ev' || !newEvTitle.trim()}
                            className="px-2.5 py-1 rounded bg-slate-900 dark:bg-indigo-600 text-white cursor-pointer disabled:opacity-50"
                          >
                            Attach
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>

                {/* Follow-Up Review + Precedents + Immutable History */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {canMutate && (
                    <form
                      onSubmit={handleCompleteReview}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <h3 className="font-display text-sm font-semibold">
                          Record Post-Decision Follow-Up Review
                        </h3>
                      </div>
                      <select
                        value={reviewVerdict}
                        onChange={(e) => setReviewVerdict(e.target.value as DecisionVerdict)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="SUCCESSFUL">SUCCESSFUL</option>
                        <option value="MIXED">MIXED</option>
                        <option value="UNSUCCESSFUL">UNSUCCESSFUL</option>
                        <option value="INCONCLUSIVE">INCONCLUSIVE</option>
                      </select>
                      <textarea
                        required
                        rows={2}
                        value={reviewNotes}
                        onChange={(e) => setReviewNotes(e.target.value)}
                        placeholder="Summarize verified impact compared to expectations..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                      <input
                        type="text"
                        value={reviewUnexpected}
                        onChange={(e) => setReviewUnexpected(e.target.value)}
                        placeholder="Unexpected operational side-effects (optional)"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                      <input
                        type="text"
                        value={reviewConfounding}
                        onChange={(e) => setReviewConfounding(e.target.value)}
                        placeholder="Confounding factors caveat..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                      <button
                        type="submit"
                        disabled={busy === 'review'}
                        className="w-full py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 cursor-pointer"
                      >
                        {busy === 'review' ? 'Saving Review...' : 'Complete Review & Version Decision'}
                      </button>
                    </form>
                  )}

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
                    <h3 className="font-display text-sm font-semibold">
                      Immutable Version History ({selectedHistory.length})
                    </h3>
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {selectedHistory.map((h) => (
                        <div
                          key={h.id}
                          className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 space-y-0.5"
                        >
                          <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                            <span>
                              v{h.version} · {h.eventType}
                            </span>
                            <span>{h.recordedAt.slice(0, 16)}</span>
                          </div>
                          <div className="text-slate-700 dark:text-slate-300">{h.summary}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DECISION TIMELINE */}
      {activeTab === 'timeline' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold">
              Chronological Decision Timeline ({timelineItems.length})
            </h2>
            <select
              aria-label="Filter timeline status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | DecisionStatus)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="ALL">All Statuses</option>
              <option value="APPROVED">Approved</option>
              <option value="IN_EXECUTION">In Execution</option>
              <option value="MONITORING">Monitoring</option>
              <option value="REVIEWED">Reviewed</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>

          {timelineItems.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">No decisions match the timeline filters.</p>
          ) : (
            <div className="space-y-3">
              {timelineItems.map(({ decision, latestReview, measuredOutcomesCount, outcomesCount }) => (
                <div
                  key={decision.id}
                  onClick={() => {
                    setSelectedDecisionId(decision.id);
                    setActiveTab('registry');
                  }}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-400 cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      <span className="text-slate-400">{decision.decisionDate}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                        {decision.category}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{decision.businessUnit}</span>
                      <span aria-hidden="true">·</span>
                      <span>{decision.decisionOwnerLabel}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {decision.title}
                    </div>
                    <div className="text-slate-600 dark:text-slate-300">
                      Expected: {decision.expectedOutcomeSummary}
                    </div>
                    {latestReview?.assessmentNotes && (
                      <div className="text-[11px] text-slate-500">
                        Review Note: {latestReview.assessmentNotes}
                      </div>
                    )}
                  </div>
                  <div className="text-right font-mono shrink-0 space-y-0.5">
                    <div className={`font-semibold ${verdictClass(decision.verdict)}`}>
                      {decision.verdict}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {measuredOutcomesCount}/{outcomesCount} outcomes measured
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: LEARNING ENGINE & AI ADVISOR */}
      {activeTab === 'learning' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold">
                  Institutional Decision Learning Engine ({lessonsAll.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Detects repeated successes, repeated failures, invalidated assumptions, underestimated costs, and unexpected consequences with confounding caveats.
                </p>
              </div>
              {canMutate && (
                <button
                  type="button"
                  disabled={busy === 'learn'}
                  onClick={handleRunLearning}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer shrink-0"
                >
                  {busy === 'learn' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <TrendingUp className="w-3.5 h-3.5" />
                  )}
                  Analyze Patterns
                </button>
              )}
            </div>

            {lessonsAll.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Record decision outcomes, assumption validations, or reviews, then click "Analyze Patterns" to surface institutional lessons.
              </p>
            ) : (
              <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                {lessonsAll.map((lesson) => (
                  <div
                    key={lesson.id}
                    className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                        {lesson.patternType} · {lesson.category}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDecisionId(lesson.decisionId);
                          setActiveTab('registry');
                        }}
                        className="text-slate-500 hover:underline cursor-pointer"
                      >
                        {lesson.decisionId}
                      </button>
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-white">{lesson.title}</div>
                    <p className="text-slate-600 dark:text-slate-300">{lesson.summary}</p>
                    <div className="text-[11px] text-slate-500">
                      Guidance: {lesson.actionableGuidance}
                    </div>
                    <div className="text-[11px] text-amber-700 dark:text-amber-400">
                      Confounding Caveat: {lesson.confoundingCaveat}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold">
                AI Decision Memory Advisor & Precedent Retrieval
              </h2>
              <p className="text-xs text-slate-500">
                Retrieves similar historical decisions and cites exact Decision IDs without inventing outcomes.
              </p>
            </div>

            <form onSubmit={handleAskAdvisor} className="flex gap-2">
              <input
                type="text"
                value={advisorQuestion}
                onChange={(e) => setAdvisorQuestion(e.target.value)}
                placeholder="Ask about historical pricing changes, supplier switches, or expansion outcomes..."
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
              <button
                type="submit"
                disabled={busy === 'advisor' || !advisorQuestion.trim()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
              >
                {busy === 'advisor' ? 'Searching...' : 'Ask Advisor'}
              </button>
            </form>

            {advisorAnswer && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="font-semibold text-indigo-600 dark:text-indigo-400">
                  ADVISOR RESPONSE ({advisorAnswer.modelUsed})
                </div>
                <p className="text-slate-800 dark:text-slate-100 leading-relaxed">
                  {advisorAnswer.answer}
                </p>
                {advisorAnswer.citedDecisionIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-slate-500">Cited Decisions:</span>
                    {advisorAnswer.citedDecisionIds.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setSelectedDecisionId(id);
                          setActiveTab('registry');
                        }}
                        className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        {id}
                      </button>
                    ))}
                  </div>
                )}
                <div className="text-[11px] text-slate-500">{advisorAnswer.caveat}</div>
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Similar Historical Precedents ({similarMatches.length})
              </div>
              {similarMatches.length === 0 ? (
                <p className="text-xs text-slate-500">No matching precedent decisions found.</p>
              ) : (
                similarMatches.map((m) => (
                  <div
                    key={m.decision.id}
                    onClick={() => {
                      setSelectedDecisionId(m.decision.id);
                      setActiveTab('registry');
                    }}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-indigo-400 cursor-pointer text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-indigo-600 dark:text-indigo-400">
                        Match {m.similarityScore}% · {m.decision.category}
                      </span>
                      <span className={verdictClass(m.decision.verdict)}>{m.decision.verdict}</span>
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {m.decision.title}
                    </div>
                    <div className="text-[11px] text-slate-500">{m.outcomesSummary}</div>
                    <div className="text-[10px] text-slate-400">{m.matchReasons.join(' · ')}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
