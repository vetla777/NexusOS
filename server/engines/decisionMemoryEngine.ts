import type {
  BusinessDecision,
  DecisionAssumption,
  DecisionCategory,
  DecisionLesson,
  DecisionOutcomeMetric,
  DecisionReview,
  DecisionSnapshot,
  DecisionStatus,
  DecisionVerdict,
  KnowledgeEntity,
  KnowledgeEvidence,
  KnowledgeRelationship,
  WorkspaceDataset,
} from '../../src/types/nexus.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeActualBaselineMetrics(dataset: Partial<WorkspaceDataset>): DecisionSnapshot['metrics'] & {
  openRiskTitles: string[];
  dataCompletenessNote: string;
} {
  const sales = dataset.sales || [];
  const expenses = dataset.expenses || [];
  const inventory = dataset.inventory || [];
  const invoices = dataset.invoices || [];
  const customers = dataset.customers || [];
  const suppliers = dataset.suppliers || [];
  const riskAlerts = (dataset.riskAlerts || []).filter(
    (r) => r.status !== 'RESOLVED',
  );

  const revenue = round2(sales.reduce((s, r) => s + Number(r.netRevenue || 0), 0));
  const totalCogs = round2(sales.reduce((s, r) => s + Number(r.cogs || 0), 0));
  const grossProfit = round2(revenue - totalCogs);
  const operatingExpenses = round2(expenses.reduce((s, e) => s + Number(e.amount || 0), 0));
  const operatingProfit = round2(grossProfit - operatingExpenses);
  const inventoryValue = round2(
    inventory.reduce((s, i) => s + Number(i.quantityOnHand || 0) * Number(i.unitCost || 0), 0),
  );
  const overdueReceivables = round2(
    invoices
      .filter((i) => i.type === 'RECEIVABLE' && i.status === 'OVERDUE')
      .reduce((s, i) => s + Math.max(0, Number(i.amount || 0) - Number(i.paidAmount || 0)), 0),
  );

  const hasCashRecords =
    sales.some((s) => s.paymentStatus === 'PAID') ||
    expenses.some((e) => e.isCashPaid === true) ||
    invoices.some((i) => Number(i.paidAmount || 0) > 0);

  let cashPosition: number | null = null;
  if (hasCashRecords) {
    const paidSales = sales
      .filter((s) => s.paymentStatus === 'PAID')
      .reduce((sum, s) => sum + Number(s.netRevenue || 0), 0);
    const paidReceivables = invoices
      .filter((i) => i.type === 'RECEIVABLE')
      .reduce((sum, i) => sum + Number(i.paidAmount || 0), 0);
    const cashOutExpenses = expenses
      .filter((e) => e.isCashPaid)
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);
    cashPosition = round2(paidSales + paidReceivables - cashOutExpenses);
  }

  const missing: string[] = [];
  if (sales.length === 0) missing.push('sales');
  if (expenses.length === 0) missing.push('expenses');
  if (inventory.length === 0) missing.push('inventory');
  if (!hasCashRecords) missing.push('explicit cash settlement records');

  return {
    revenue,
    grossProfit,
    operatingExpenses,
    operatingProfit,
    inventoryValue,
    overdueReceivables,
    customerCount: customers.length,
    supplierCount: suppliers.length,
    openRiskCount: riskAlerts.length,
    cashPosition,
    openRiskTitles: riskAlerts.slice(0, 12).map((r) => `${r.severity}: ${r.title}`),
    dataCompletenessNote:
      missing.length === 0
        ? `Snapshot captured from ${sales.length} sales, ${expenses.length} expenses, ${inventory.length} inventory SKUs, and ${riskAlerts.length} active risks.`
        : `Snapshot captured from recorded workspace data. Unrecorded/partial domains at decision time: ${missing.join(', ')}.`,
  };
}

export function captureDecisionSnapshot(params: {
  snapshotId: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  snapshotVersion: number;
  capturedBy: string;
  dataset: Partial<WorkspaceDataset>;
  capturedAt?: string;
}): DecisionSnapshot {
  const baseline = computeActualBaselineMetrics(params.dataset);
  const { openRiskTitles, dataCompletenessNote, ...metrics } = baseline;
  return {
    id: params.snapshotId,
    workspaceId: params.workspaceId,
    ownerId: params.ownerId,
    authorizedUids: params.authorizedUids,
    decisionId: params.decisionId,
    snapshotVersion: params.snapshotVersion,
    capturedAt: params.capturedAt || new Date().toISOString(),
    capturedBy: params.capturedBy,
    metrics,
    openRiskTitles,
    dataCompletenessNote,
  };
}

const COST_LIKE_METRICS = new Set(['OPERATING_EXPENSES', 'OVERDUE_RECEIVABLES']);

export function resolveMetricFromDataset(
  metricKey: DecisionOutcomeMetric['metricKey'],
  dataset: Partial<WorkspaceDataset>,
): { value: number | null; sourceNote: string } {
  const m = computeActualBaselineMetrics(dataset);
  switch (metricKey) {
    case 'REVENUE':
      return (dataset.sales || []).length > 0
        ? { value: m.revenue, sourceNote: `Measured from ${(dataset.sales || []).length} recorded sales.` }
        : { value: null, sourceNote: 'No recorded sales transactions available for measurement.' };
    case 'OPERATING_PROFIT':
      return (dataset.sales || []).length > 0 || (dataset.expenses || []).length > 0
        ? { value: m.operatingProfit, sourceNote: 'Measured from recorded sales COGS and operating expenses.' }
        : { value: null, sourceNote: 'No recorded sales/expenses available for operating profit.' };
    case 'OPERATING_EXPENSES':
      return (dataset.expenses || []).length > 0
        ? { value: m.operatingExpenses, sourceNote: `Measured from ${(dataset.expenses || []).length} recorded expense rows.` }
        : { value: null, sourceNote: 'No recorded expense entries available.' };
    case 'GROSS_MARGIN_PCT':
      return m.revenue > 0
        ? { value: round2((m.grossProfit / m.revenue) * 100), sourceNote: 'Derived from recorded revenue and COGS.' }
        : { value: null, sourceNote: 'Zero recorded revenue; gross margin undefined.' };
    case 'INVENTORY_VALUE':
      return (dataset.inventory || []).length > 0
        ? { value: m.inventoryValue, sourceNote: `Measured from ${(dataset.inventory || []).length} inventory items.` }
        : { value: null, sourceNote: 'No recorded inventory rows available.' };
    case 'OVERDUE_RECEIVABLES':
      return (dataset.invoices || []).length > 0
        ? { value: m.overdueReceivables, sourceNote: `Measured from ${(dataset.invoices || []).length} invoice records.` }
        : { value: null, sourceNote: 'No recorded invoices available.' };
    case 'CUSTOMERS_ACTIVE':
      return (dataset.customers || []).length > 0
        ? { value: m.customerCount, sourceNote: `Measured from ${m.customerCount} customer profiles.` }
        : { value: null, sourceNote: 'No customer records available.' };
    case 'CUSTOM':
    default:
      return { value: null, sourceNote: 'Custom metric requires explicit recorded actual measurement.' };
  }
}

export function evaluateDecisionOutcome(params: {
  metric: DecisionOutcomeMetric;
  actualValueInput?: number | null;
  dataset?: Partial<WorkspaceDataset>;
  measurementDate?: string;
  sourceNote?: string;
}): DecisionOutcomeMetric {
  const { metric, actualValueInput, dataset, measurementDate, sourceNote } = params;
  let actualValue: number | null =
    actualValueInput !== undefined ? actualValueInput : metric.actualValue;
  let resolvedNote = sourceNote || metric.sourceNote;

  if ((actualValue === null || actualValue === undefined) && dataset) {
    const measured = resolveMetricFromDataset(metric.metricKey, dataset);
    actualValue = measured.value;
    if (!sourceNote) resolvedNote = measured.sourceNote;
  }

  if (actualValue === null || actualValue === undefined || !Number.isFinite(actualValue)) {
    return {
      ...metric,
      actualValue: null,
      varianceAbsolute: null,
      variancePct: null,
      status: 'AWAITING_ACTUAL',
      sourceNote: resolvedNote,
    };
  }

  const varianceAbsolute = round2(actualValue - metric.expectedValue);
  const denom = Math.abs(metric.expectedValue);
  const variancePct = denom > 0 ? round2((varianceAbsolute / denom) * 100) : 0;

  const isCostMetric = COST_LIKE_METRICS.has(metric.metricKey);
  const toleranceBand = Math.abs(metric.expectedValue) * 0.05;
  let status: DecisionOutcomeMetric['status'] = 'ON_TARGET';

  if (isCostMetric) {
    if (metric.expectedValue === 0) {
      status = actualValue < 0 ? 'EXCEEDED' : actualValue > 0 ? 'BELOW_TARGET' : 'ON_TARGET';
    } else if (actualValue <= metric.expectedValue - toleranceBand) {
      status = 'EXCEEDED';
    } else if (actualValue > metric.expectedValue + toleranceBand) {
      status = 'BELOW_TARGET';
    } else {
      status = 'ON_TARGET';
    }
  } else {
    if (metric.expectedValue === 0) {
      status = actualValue > 0 ? 'EXCEEDED' : actualValue < 0 ? 'BELOW_TARGET' : 'ON_TARGET';
    } else if (actualValue >= metric.expectedValue + toleranceBand) {
      status = 'EXCEEDED';
    } else if (actualValue < metric.expectedValue - toleranceBand) {
      status = 'BELOW_TARGET';
    } else {
      status = 'ON_TARGET';
    }
  }

  return {
    ...metric,
    actualValue: round2(actualValue),
    varianceAbsolute,
    variancePct,
    measurementDate: measurementDate || new Date().toISOString().slice(0, 10),
    status,
    sourceNote: resolvedNote,
  };
}

export interface FollowUpReminderItem {
  decisionId: string;
  decisionTitle: string;
  category: DecisionCategory;
  ownerLabel: string;
  followUpDate: string;
  daysUntilDue: number;
  urgency: 'OVERDUE' | 'DUE_SOON' | 'SCHEDULED';
  pendingOutcomeCount: number;
}

export function buildFollowUpReminders(
  decisions: BusinessDecision[],
  reviews: DecisionReview[],
  outcomes: DecisionOutcomeMetric[],
  referenceDateIso?: string,
): FollowUpReminderItem[] {
  const refMs = Date.parse((referenceDateIso || new Date().toISOString().slice(0, 10)));
  const completedReviewDecisionIds = new Set(
    reviews.filter((r) => r.status === 'COMPLETED').map((r) => r.decisionId),
  );

  const reminders: FollowUpReminderItem[] = [];
  for (const dec of decisions) {
    if (dec.status === 'ARCHIVED' || dec.status === 'REVIEWED') continue;
    if (completedReviewDecisionIds.has(dec.id) && dec.verdict !== 'PENDING') continue;

    const targetDate = dec.nextReviewDate || dec.followUpDate;
    const dueMs = Date.parse(targetDate);
    if (!Number.isFinite(dueMs)) continue;

    const daysUntilDue = Math.ceil((dueMs - refMs) / 86400000);
    const urgency: FollowUpReminderItem['urgency'] =
      daysUntilDue < 0 ? 'OVERDUE' : daysUntilDue <= 7 ? 'DUE_SOON' : 'SCHEDULED';

    const pendingOutcomeCount = outcomes.filter(
      (o) => o.decisionId === dec.id && o.status === 'AWAITING_ACTUAL',
    ).length;

    reminders.push({
      decisionId: dec.id,
      decisionTitle: dec.title,
      category: dec.category,
      ownerLabel: dec.decisionOwnerLabel,
      followUpDate: targetDate,
      daysUntilDue,
      urgency,
      pendingOutcomeCount,
    });
  }

  return reminders.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
}

const DEFAULT_CONFOUNDING_CAVEAT =
  'Temporal association between a decision and subsequent business metrics does not prove causation; seasonal demand, supplier lead times, pricing shifts, and external market conditions may have contributed.';

export function analyzeDecisionLessons(params: {
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  createdBy: string;
  decisions: BusinessDecision[];
  assumptions: DecisionAssumption[];
  outcomes: DecisionOutcomeMetric[];
  reviews: DecisionReview[];
  existingLessons?: DecisionLesson[];
}): DecisionLesson[] {
  const {
    workspaceId,
    ownerId,
    authorizedUids,
    createdBy,
    decisions,
    assumptions,
    outcomes,
    reviews,
    existingLessons = [],
  } = params;

  const existingKeys = new Set(
    existingLessons.map((l) => `${l.decisionId}::${l.patternType}::${l.title}`),
  );
  const generated: DecisionLesson[] = [];

  const pushLesson = (item: Omit<DecisionLesson, 'id' | 'workspaceId' | 'ownerId' | 'authorizedUids' | 'createdBy'>) => {
    const key = `${item.decisionId}::${item.patternType}::${item.title}`;
    if (existingKeys.has(key)) return;
    existingKeys.add(key);
    const safeId = `dles_${item.patternType.toLowerCase()}_${item.decisionId}`.slice(0, 120);
    generated.push({
      ...item,
      id: safeId,
      workspaceId,
      ownerId,
      authorizedUids,
      createdBy,
    });
  };

  // 1. Category-level repeated successes / failures
  const byCat = new Map<DecisionCategory, BusinessDecision[]>();
  for (const d of decisions) {
    if (d.status === 'ARCHIVED') continue;
    const list = byCat.get(d.category) || [];
    list.push(d);
    byCat.set(d.category, list);
  }

  for (const [cat, list] of byCat.entries()) {
    const successes = list.filter((d) => d.verdict === 'SUCCESSFUL');
    const failures = list.filter((d) => d.verdict === 'UNSUCCESSFUL');
    if (successes.length >= 2) {
      const anchor = successes[0];
      pushLesson({
        decisionId: anchor.id,
        decisionTitle: anchor.title,
        category: cat,
        patternType: 'REPEATED_SUCCESS',
        title: `Repeatable positive pattern in ${cat.toLowerCase()} decisions`,
        summary: `${successes.length} reviewed ${cat.toLowerCase()} decisions achieved a SUCCESSFUL verdict (${successes.map((d) => d.title).slice(0, 3).join('; ')}).`,
        supportingMetricsNote: `Reviewed decisions: ${successes.map((d) => d.id).join(', ')}.`,
        confoundingCaveat: DEFAULT_CONFOUNDING_CAVEAT,
        actionableGuidance: `Use ${anchor.id} assumptions and evidence structure as a baseline checklist for upcoming ${cat.toLowerCase()} proposals.`,
      });
    }
    if (failures.length >= 2) {
      const anchor = failures[0];
      pushLesson({
        decisionId: anchor.id,
        decisionTitle: anchor.title,
        category: cat,
        patternType: 'REPEATED_FAILURE',
        title: `Recurring shortfall in ${cat.toLowerCase()} decisions`,
        summary: `${failures.length} reviewed ${cat.toLowerCase()} decisions ended UNSUCCESSFUL (${failures.map((d) => d.title).slice(0, 3).join('; ')}).`,
        supportingMetricsNote: `Reviewed decisions: ${failures.map((d) => d.id).join(', ')}.`,
        confoundingCaveat: DEFAULT_CONFOUNDING_CAVEAT,
        actionableGuidance: `Require stricter sensitivity scenarios and smaller pilot gates before approving large ${cat.toLowerCase()} commitments.`,
      });
    }
  }

  // 2. Incorrect / invalidated assumptions
  for (const dec of decisions) {
    const decAssumptions = assumptions.filter((a) => a.decisionId === dec.id && a.validationStatus === 'INVALIDATED');
    if (decAssumptions.length > 0) {
      pushLesson({
        decisionId: dec.id,
        decisionTitle: dec.title,
        category: dec.category,
        patternType: 'INCORRECT_ASSUMPTION',
        title: `Invalidated assumption during "${dec.title}"`,
        summary: `${decAssumptions.length} assumption(s) did not hold in practice: "${decAssumptions[0].statement}".`,
        supportingMetricsNote: decAssumptions.map((a) => `${a.category} (${a.confidenceLevel}): ${a.validationNotes || a.statement}`).join(' | ').slice(0, 900),
        confoundingCaveat: DEFAULT_CONFOUNDING_CAVEAT,
        actionableGuidance: `Verify ${decAssumptions[0].category.toLowerCase()} assumptions with baseline workspace metrics or Scenario Lab bounds before committing.`,
      });
    }

    // 3. Underestimated costs vs overoptimistic revenue/profit forecasts
    const decOutcomes = outcomes.filter((o) => o.decisionId === dec.id && o.actualValue !== null);
    for (const out of decOutcomes) {
      if (COST_LIKE_METRICS.has(out.metricKey) && out.variancePct !== null && out.variancePct > 10) {
        pushLesson({
          decisionId: dec.id,
          decisionTitle: dec.title,
          category: dec.category,
          patternType: 'UNDERESTIMATED_COST',
          title: `Underestimated ${out.metricLabel} in "${dec.title}"`,
          summary: `Actual ${out.metricLabel} (${out.actualValue}) exceeded expected budget (${out.expectedValue}) by +${out.variancePct}%.`,
          supportingMetricsNote: `Expected: ${out.expectedValue}, Actual: ${out.actualValue}, Variance: +${out.varianceAbsolute} (${out.sourceNote}).`,
          confoundingCaveat: DEFAULT_CONFOUNDING_CAVEAT,
          actionableGuidance: `Apply a +${Math.min(35, Math.ceil(out.variancePct))}% contingency buffer when estimating ${out.metricLabel.toLowerCase()} on comparable decisions.`,
        });
      } else if (!COST_LIKE_METRICS.has(out.metricKey) && out.variancePct !== null && out.variancePct < -10) {
        pushLesson({
          decisionId: dec.id,
          decisionTitle: dec.title,
          category: dec.category,
          patternType: 'OVEROPTIMISTIC_FORECAST',
          title: `Overoptimistic ${out.metricLabel} projection in "${dec.title}"`,
          summary: `Actual ${out.metricLabel} (${out.actualValue}) landed ${out.variancePct}% below expected target (${out.expectedValue}).`,
          supportingMetricsNote: `Expected: ${out.expectedValue}, Actual: ${out.actualValue}, Variance: ${out.varianceAbsolute} (${out.sourceNote}).`,
          confoundingCaveat: DEFAULT_CONFOUNDING_CAVEAT,
          actionableGuidance: `Calibrate future ${dec.category.toLowerCase()} forecasts using conservative scenario elasticity bounds rather than point estimates.`,
        });
      }
    }

    // 4. Unexpected consequences from completed reviews
    const decReviews = reviews.filter((r) => r.decisionId === dec.id && (r.unexpectedConsequences || '').trim().length > 0);
    for (const rev of decReviews) {
      pushLesson({
        decisionId: dec.id,
        decisionTitle: dec.title,
        category: dec.category,
        patternType: 'UNEXPECTED_CONSEQUENCE',
        title: `Unexpected operational effect observed after "${dec.title}"`,
        summary: rev.unexpectedConsequences!.slice(0, 1800),
        supportingMetricsNote: `Review ${rev.id} by ${rev.reviewerLabel} (verdict: ${rev.verdict}).`,
        confoundingCaveat: rev.confoundingFactorsNote || DEFAULT_CONFOUNDING_CAVEAT,
        actionableGuidance: 'Inspect upstream Digital Twin dependencies before scaling similar changes across business units.',
      });
    }
  }

  return generated;
}

export interface SimilarDecisionMatch {
  decision: BusinessDecision;
  similarityScore: number;
  matchReasons: string[];
  outcomesSummary: string;
}

export function findSimilarDecisions(params: {
  queryText?: string;
  category?: DecisionCategory;
  businessUnit?: string;
  linkedEntityIds?: string[];
  excludeDecisionId?: string;
  decisions: BusinessDecision[];
  outcomes: DecisionOutcomeMetric[];
  limit?: number;
}): SimilarDecisionMatch[] {
  const {
    queryText = '',
    category,
    businessUnit,
    linkedEntityIds = [],
    excludeDecisionId,
    decisions,
    outcomes,
    limit = 6,
  } = params;

  const queryTokens = queryText
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  const entitySet = new Set(linkedEntityIds.map((e) => e.toLowerCase()));

  const scored: SimilarDecisionMatch[] = [];
  for (const d of decisions) {
    if (excludeDecisionId && d.id === excludeDecisionId) continue;
    if (d.status === 'ARCHIVED') continue;

    let score = 0;
    const reasons: string[] = [];

    if (category && d.category === category) {
      score += 35;
      reasons.push(`Same category (${d.category})`);
    }
    if (businessUnit && d.businessUnit.toLowerCase() === businessUnit.toLowerCase()) {
      score += 20;
      reasons.push(`Same business unit (${d.businessUnit})`);
    }
    const decEntities = d.linkedEntityRefs.map((e) => e.entityId.toLowerCase());
    const sharedEntities = decEntities.filter((id) => entitySet.has(id));
    if (sharedEntities.length > 0) {
      score += Math.min(30, sharedEntities.length * 15);
      reasons.push(`Shared linked entities (${sharedEntities.join(', ')})`);
    }
    if (queryTokens.length > 0) {
      const hay = `${d.title} ${d.description} ${d.problemStatement} ${d.expectedOutcomeSummary}`.toLowerCase();
      const matchedTokens = queryTokens.filter((t) => hay.includes(t));
      if (matchedTokens.length > 0) {
        score += Math.min(40, matchedTokens.length * 10);
        reasons.push(`Topic keywords: ${matchedTokens.slice(0, 4).join(', ')}`);
      }
    }

    if (score > 0 || (queryTokens.length === 0 && !category)) {
      const decOuts = outcomes.filter((o) => o.decisionId === d.id);
      const outText =
        decOuts.length === 0
          ? `Verdict: ${d.verdict} (no outcome metrics recorded yet)`
          : decOuts
              .slice(0, 3)
              .map(
                (o) =>
                  `${o.metricLabel}: exp ${o.expectedValue}, actual ${o.actualValue ?? 'pending'}${o.variancePct !== null ? ` (${o.variancePct > 0 ? '+' : ''}${o.variancePct}%)` : ''}`,
              )
              .join('; ');
      scored.push({
        decision: d,
        similarityScore: Math.min(100, score),
        matchReasons: reasons.length > 0 ? reasons : ['Workspace historical record'],
        outcomesSummary: outText,
      });
    }
  }

  return scored.sort((a, b) => b.similarityScore - a.similarityScore).slice(0, limit);
}

export function buildDecisionTimeline(params: {
  decisions: BusinessDecision[];
  reviews: DecisionReview[];
  outcomes: DecisionOutcomeMetric[];
  categoryFilter?: DecisionCategory | 'ALL';
  ownerFilter?: string;
  businessUnitFilter?: string;
  verdictFilter?: DecisionVerdict | 'ALL';
  statusFilter?: DecisionStatus | 'ALL';
}): Array<{
  decision: BusinessDecision;
  latestReview?: DecisionReview;
  outcomesCount: number;
  measuredOutcomesCount: number;
}> {
  const {
    decisions,
    reviews,
    outcomes,
    categoryFilter = 'ALL',
    ownerFilter = 'ALL',
    businessUnitFilter = 'ALL',
    verdictFilter = 'ALL',
    statusFilter = 'ALL',
  } = params;

  return decisions
    .filter((d) => {
      if (categoryFilter !== 'ALL' && d.category !== categoryFilter) return false;
      if (ownerFilter !== 'ALL' && d.decisionOwnerUid !== ownerFilter && d.decisionOwnerLabel !== ownerFilter) return false;
      if (businessUnitFilter !== 'ALL' && d.businessUnit !== businessUnitFilter) return false;
      if (verdictFilter !== 'ALL' && d.verdict !== verdictFilter) return false;
      if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
      return true;
    })
    .map((d) => {
      const decRevs = reviews.filter((r) => r.decisionId === d.id);
      const decOuts = outcomes.filter((o) => o.decisionId === d.id);
      return {
        decision: d,
        latestReview: decRevs[0],
        outcomesCount: decOuts.length,
        measuredOutcomesCount: decOuts.filter((o) => o.actualValue !== null).length,
      };
    })
    .sort((a, b) => b.decision.decisionDate.localeCompare(a.decision.decisionDate));
}

export function buildDecisionKnowledgeGraphEntries(params: {
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisions: BusinessDecision[];
  existingEntities: KnowledgeEntity[];
}): {
  entities: KnowledgeEntity[];
  relationships: KnowledgeRelationship[];
  evidence: KnowledgeEvidence[];
} {
  const { workspaceId, ownerId, authorizedUids, decisions, existingEntities } = params;
  const entities: KnowledgeEntity[] = [];
  const relationships: KnowledgeRelationship[] = [];
  const evidence: KnowledgeEvidence[] = [];

  const entityLookup = new Map<string, KnowledgeEntity>();
  for (const ent of existingEntities) {
    entityLookup.set(ent.id, ent);
    if (ent.externalKey) entityLookup.set(ent.externalKey, ent);
  }

  for (const dec of decisions) {
    if (dec.status === 'ARCHIVED') continue;
    const nodeId = `ke_decision_${dec.id}`;
    const evId = `kev_decision_${dec.id}`;

    evidence.push({
      id: evId,
      workspaceId,
      ownerId,
      authorizedUids,
      sourceType: 'DECISION_LOG',
      sourceRefId: dec.id,
      sourceTitle: `Management Decision: ${dec.title}`,
      excerpt: `${dec.category} · Verdict: ${dec.verdict} · Expected: ${dec.expectedOutcomeSummary}`.slice(0, 500),
      extractedBy: 'decisionMemoryEngine',
      actorUid: dec.createdBy,
      observedAt: dec.decisionDate,
    });

    entities.push({
      id: nodeId,
      workspaceId,
      ownerId,
      authorizedUids,
      entityType: 'MANAGEMENT_DECISION',
      canonicalName: dec.title,
      normalizedName: dec.title.trim().toLowerCase(),
      externalKey: dec.id,
      aliases: [dec.businessUnit, dec.category],
      categoryLabel: dec.category,
      sourceBasis: 'FACTUAL_RECORD',
      sourceRecordType: 'businessDecisions',
      sourceRecordId: dec.id,
      confidence: 1,
      status: 'ACTIVE',
      attributesSummary: `${dec.category} · ${dec.status} · Verdict: ${dec.verdict} · Owner: ${dec.decisionOwnerLabel}`,
      attributes: {
        decisionId: dec.id,
        category: dec.category,
        status: dec.status,
        verdict: dec.verdict,
        decisionDate: dec.decisionDate,
        followUpDate: dec.followUpDate,
      },
      firstObservedAt: dec.decisionDate,
      lastObservedAt: dec.decisionDate,
    });

    for (const ref of dec.linkedEntityRefs) {
      const target =
        entityLookup.get(ref.entityId) ||
        existingEntities.find((e) => e.canonicalName.toLowerCase() === ref.label.toLowerCase());
      if (target) {
        relationships.push({
          id: `kr_dec_${dec.id}_${target.id}`.slice(0, 120),
          workspaceId,
          ownerId,
          authorizedUids,
          sourceEntityId: nodeId,
          sourceEntityType: 'MANAGEMENT_DECISION',
          sourceEntityLabel: dec.title,
          targetEntityId: target.id,
          targetEntityType: target.entityType,
          targetEntityLabel: target.canonicalName,
          relationshipType: 'REFERENCES',
          knowledgeBasis: 'FACTUAL_RECORD',
          evidenceId: evId,
          evidenceSource: `Decision ${dec.id} linked to ${ref.entityType} "${ref.label}".`,
          confidence: 1,
          validFrom: dec.decisionDate,
          isActive: true,
          recordedAt: dec.decisionDate,
        });
      }
    }

    for (const riskId of dec.linkedRiskAlertIds) {
      const riskTarget =
        entityLookup.get(`ke_risk_${riskId}`) ||
        entityLookup.get(riskId);
      if (riskTarget) {
        relationships.push({
          id: `kr_decrisk_${dec.id}_${riskId}`.slice(0, 120),
          workspaceId,
          ownerId,
          authorizedUids,
          sourceEntityId: nodeId,
          sourceEntityType: 'MANAGEMENT_DECISION',
          sourceEntityLabel: dec.title,
          targetEntityId: riskTarget.id,
          targetEntityType: riskTarget.entityType,
          targetEntityLabel: riskTarget.canonicalName,
          relationshipType: 'MITIGATES',
          knowledgeBasis: 'FACTUAL_RECORD',
          evidenceId: evId,
          evidenceSource: `Decision ${dec.id} created to address risk alert ${riskId}.`,
          confidence: 1,
          validFrom: dec.decisionDate,
          isActive: true,
          recordedAt: dec.decisionDate,
        });
      }
    }

    for (const prevId of dec.linkedPreviousDecisionIds) {
      const prevNodeId = `ke_decision_${prevId}`;
      const prevDec = decisions.find((d) => d.id === prevId);
      if (prevDec) {
        relationships.push({
          id: `kr_decprev_${dec.id}_${prevId}`.slice(0, 120),
          workspaceId,
          ownerId,
          authorizedUids,
          sourceEntityId: nodeId,
          sourceEntityType: 'MANAGEMENT_DECISION',
          sourceEntityLabel: dec.title,
          targetEntityId: prevNodeId,
          targetEntityType: 'MANAGEMENT_DECISION',
          targetEntityLabel: prevDec.title,
          relationshipType: 'REFERENCES',
          knowledgeBasis: 'FACTUAL_RECORD',
          evidenceId: evId,
          evidenceSource: `Decision ${dec.id} explicitly builds on precedent decision ${prevId}.`,
          confidence: 1,
          validFrom: dec.decisionDate,
          isActive: true,
          recordedAt: dec.decisionDate,
        });
      }
    }
  }

  return { entities, relationships, evidence };
}
