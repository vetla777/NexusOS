import type {
  ForecastPoint,
  RiskAlert,
  RiskAssessment,
  RiskCategory,
  RiskEvent,
  RiskHistoryEntry,
  RiskLikelihoodAssessment,
  RiskModel,
  RiskRule,
  RiskScoreBreakdown,
  RiskSeverity,
  UserRole,
  WorkspaceDataset,
} from '../../src/types/nexus.ts';
import {
  analyzeDependencyImpact,
  buildBusinessDigitalTwin,
  type BusinessDigitalTwinGraph,
  type TwinNode,
} from '../../src/lib/digitalTwinEngine.ts';
import { computeWorkspaceMetrics } from './metricsEngine.ts';
import { runStatisticalForecast } from './forecastEngine.ts';

export const RISK_MODEL_VERSION = 'nexus-risk-v1.2-stat';

export interface RiskActorContext {
  workspaceId: string;
  uid: string;
  userRole: UserRole;
  ownerId: string;
  authorizedUids: string[];
}

export class RiskEngineError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface RiskPredictionItem {
  id: string;
  domain: 'STOCKOUT_RISK' | 'EXPENSE_SURGE' | 'REVENUE_DECLINE' | 'SUPPLIER_DELAY' | 'CUSTOMER_INACTIVITY';
  title: string;
  category: RiskCategory;
  horizonLabel: string;
  statisticalMethod: string;
  historicalObservationsCount: number;
  insufficientEvidence: boolean;
  likelihoodLabel: RiskLikelihoodAssessment;
  predictedValueLabel: string;
  uncertaintyRangeLabel: string;
  baselineLabel: string;
  series?: ForecastPoint[];
  affectedEntities: string[];
  limitations: string;
}

export interface RiskPredictionReport {
  workspaceId: string;
  modelVersion: string;
  isSyntheticDemo: boolean;
  generatedAt: string;
  predictions: RiskPredictionItem[];
}

export interface TwinRiskImpactReport {
  alertId: string;
  alertTitle: string;
  focusNode: TwinNode | null;
  confirmedDirectImpacts: Array<{
    nodeId: string;
    label: string;
    type: string;
    relationship: string;
    evidence: string;
  }>;
  possibleDownstreamImpacts: Array<{
    nodeId: string;
    label: string;
    type: string;
    exposure: number;
    pathSummary: string;
    containsCorrelation: boolean;
  }>;
  upstreamDrivers: Array<{
    nodeId: string;
    label: string;
    type: string;
    pathSummary: string;
  }>;
  exposedRevenue: number;
  disclaimer: string;
}

export interface RiskEvaluationResult {
  assessment: RiskAssessment;
  model: RiskModel;
  events: RiskEvent[];
  alerts: RiskAlert[];
  newAlerts: RiskAlert[];
  updatedAlerts: RiskAlert[];
  historyEntries: RiskHistoryEntry[];
  defaultRules: RiskRule[];
  twinImpacts: Record<string, TwinRiskImpactReport>;
  predictions: RiskPredictionReport;
  dataQualityIssues: string[];
  monthlyRiskSeries: Array<{
    period: string;
    financialSignalCount: number;
    operationalSignalCount: number;
    compositeIndex: number;
  }>;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

function safeFinite(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function isValidIsoDate(d: unknown): d is string {
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d.trim());
}

// --- Deterministic Statistical Primitives ---

export function computeMean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function computeStdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = computeMean(values);
  const variance = values.reduce((acc, v) => acc + Math.pow(v - m, 2), 0) / (values.length - 1);
  return Math.sqrt(Math.max(0, variance));
}

export function computeZScore(value: number, mean: number, stdDev: number): number {
  if (stdDev <= 1e-9) return 0;
  return (value - mean) / stdDev;
}

export function computeEwma(values: number[], alpha = 0.4): number[] {
  if (values.length === 0) return [];
  const res: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    res.push(alpha * values[i] + (1 - alpha) * res[i - 1]);
  }
  return res;
}

export function computeIqrBounds(values: number[]): {
  q1: number;
  q3: number;
  iqr: number;
  lowerFence: number;
  upperFence: number;
  valid: boolean;
} {
  if (values.length < 4) {
    return { q1: 0, q3: 0, iqr: 0, lowerFence: -Infinity, upperFence: Infinity, valid: false };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p: number) => {
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  };
  const q1 = percentile(0.25);
  const q3 = percentile(0.75);
  const iqr = q3 - q1;
  return {
    q1: round2(q1),
    q3: round2(q3),
    iqr: round2(iqr),
    lowerFence: round2(q1 - 1.5 * iqr),
    upperFence: round2(q3 + 1.5 * iqr),
    valid: true,
  };
}

export function computeOlsSlope(values: number[]): { slope: number; intercept: number; pctSlopePerPeriod: number } {
  const n = values.length;
  if (n < 2) return { slope: 0, intercept: values[0] || 0, pctSlopePerPeriod: 0 };
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  const slope = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;
  const pctSlopePerPeriod = Math.abs(meanY) > 1e-6 ? (slope / Math.abs(meanY)) * 100 : 0;
  return { slope, intercept, pctSlopePerPeriod };
}

function severityFromScore(score: number): RiskSeverity {
  if (score >= 80) return 'CRITICAL';
  if (score >= 60) return 'HIGH';
  if (score >= 38) return 'MEDIUM';
  return 'LOW';
}

function buildScore(
  impactRaw: number,
  likelihoodRaw: number,
  evidenceRaw: number,
  dataQualityScore: number,
  hasSufficientHistory: boolean,
): {
  riskScore: number;
  severity: RiskSeverity;
  likelihoodAssessment: RiskLikelihoodAssessment;
  likelihoodNote: string;
  evidenceStrength: 'STRONG' | 'MODERATE' | 'WEAK';
  scoreBreakdown: RiskScoreBreakdown;
} {
  const impactScore = clamp(Math.round(impactRaw), 5, 100);
  const likelihoodScore = clamp(Math.round(likelihoodRaw), 5, 100);
  const evidenceScore = clamp(Math.round(evidenceRaw), 5, 100);
  const dq = clamp(Math.round(dataQualityScore), 10, 100);

  const riskScore = clamp(
    Math.round(0.4 * impactScore + 0.3 * likelihoodScore + 0.2 * evidenceScore + 0.1 * dq),
    0,
    100,
  );

  const likelihoodAssessment: RiskLikelihoodAssessment = !hasSufficientHistory
    ? 'INSUFFICIENT_DATA'
    : likelihoodScore >= 72
      ? 'HIGH'
      : likelihoodScore >= 45
        ? 'MODERATE'
        : 'LOW';

  const likelihoodNote = !hasSufficientHistory
    ? 'Insufficient multi-period historical observations to calibrate empirical probability; flagged from threshold/single-period signal.'
    : 'Heuristic likelihood tier derived from statistical deviation and recurrence — not a validated empirical probability.';

  const evidenceStrength: 'STRONG' | 'MODERATE' | 'WEAK' =
    evidenceScore >= 75 ? 'STRONG' : evidenceScore >= 45 ? 'MODERATE' : 'WEAK';

  return {
    riskScore,
    severity: severityFromScore(riskScore),
    likelihoodAssessment,
    likelihoodNote,
    evidenceStrength,
    scoreBreakdown: {
      impactScore,
      likelihoodScore,
      evidenceScore,
      dataQualityScore: dq,
      weightsNote:
        '0.40*Impact + 0.30*Likelihood + 0.20*Evidence + 0.10*DataQuality (transparent heuristic index, not calibrated probability)',
      isValidatedProbability: false,
    },
  };
}

// --- Workspace Isolation & Data Quality Guardrails ---

export function validateRiskWorkspaceAndDataQuality(
  ctx: RiskActorContext,
  dataset: WorkspaceDataset,
): {
  dataQualityScore: number;
  missingDomains: string[];
  dataQualityIssues: string[];
  evaluatedRecordsCount: number;
} {
  if (!dataset || typeof dataset !== 'object') {
    throw new RiskEngineError(400, 'INVALID_DATASET', 'Workspace dataset payload is required.');
  }
  if (dataset.profile?.workspaceId && dataset.profile.workspaceId !== ctx.workspaceId) {
    throw new RiskEngineError(
      403,
      'WORKSPACE_MISMATCH',
      `Access denied: dataset profile belongs to workspace "${dataset.profile.workspaceId}", not "${ctx.workspaceId}".`,
    );
  }

  const arraysToCheck: Array<{ name: string; rows: Array<{ workspaceId?: string }> | undefined }> = [
    { name: 'sales', rows: dataset.sales },
    { name: 'expenses', rows: dataset.expenses },
    { name: 'products', rows: dataset.products },
    { name: 'customers', rows: dataset.customers },
    { name: 'suppliers', rows: dataset.suppliers },
    { name: 'inventory', rows: dataset.inventory },
    { name: 'inventoryMovements', rows: dataset.inventoryMovements },
    { name: 'invoices', rows: dataset.invoices },
    { name: 'purchaseOrders', rows: dataset.purchaseOrders },
    { name: 'operationsTasks', rows: dataset.operationsTasks },
    { name: 'workflowExecutions', rows: dataset.workflowExecutions },
  ];

  let evaluatedRecordsCount = 0;
  for (const bucket of arraysToCheck) {
    const rows = bucket.rows || [];
    evaluatedRecordsCount += rows.length;
    for (const r of rows) {
      if (r && typeof r.workspaceId === 'string' && r.workspaceId && r.workspaceId !== ctx.workspaceId) {
        throw new RiskEngineError(
          403,
          'WORKSPACE_MISMATCH',
          `Cross-workspace record detected in "${bucket.name}" (belongs to "${r.workspaceId}").`,
        );
      }
    }
  }

  const missingDomains: string[] = [];
  if ((dataset.sales || []).length === 0) missingDomains.push('sales');
  if ((dataset.expenses || []).length === 0) missingDomains.push('expenses');
  if ((dataset.inventory || []).length === 0) missingDomains.push('inventory');
  if ((dataset.customers || []).length === 0) missingDomains.push('customers');
  if ((dataset.suppliers || []).length === 0) missingDomains.push('suppliers');
  if ((dataset.invoices || []).length === 0) missingDomains.push('invoices');
  if ((dataset.purchaseOrders || []).length === 0) missingDomains.push('purchaseOrders');
  if ((dataset.operationsTasks || []).length === 0) missingDomains.push('operationsTasks');

  const dataQualityIssues: string[] = [];
  let invalidFieldCount = 0;

  for (const s of dataset.sales || []) {
    if (!isValidIsoDate(s.date)) {
      invalidFieldCount++;
      if (dataQualityIssues.length < 10) dataQualityIssues.push(`Sale ${s.id}: invalid or missing date.`);
    }
    if (!Number.isFinite(Number(s.netRevenue)) || Number(s.netRevenue) < 0) {
      invalidFieldCount++;
      if (dataQualityIssues.length < 10) dataQualityIssues.push(`Sale ${s.id}: invalid or negative netRevenue.`);
    }
    if (!Number.isFinite(Number(s.quantity)) || Number(s.quantity) < 0) {
      invalidFieldCount++;
      if (dataQualityIssues.length < 10) dataQualityIssues.push(`Sale ${s.id}: invalid or negative quantity.`);
    }
  }

  for (const e of dataset.expenses || []) {
    if (!isValidIsoDate(e.date)) {
      invalidFieldCount++;
      if (dataQualityIssues.length < 10) dataQualityIssues.push(`Expense ${e.id}: invalid or missing date.`);
    }
    if (!Number.isFinite(Number(e.amount)) || Number(e.amount) < 0) {
      invalidFieldCount++;
      if (dataQualityIssues.length < 10) dataQualityIssues.push(`Expense ${e.id}: invalid or negative amount.`);
    }
  }

  for (const inv of dataset.inventory || []) {
    if (!Number.isFinite(Number(inv.quantityOnHand)) || Number(inv.quantityOnHand) < 0) {
      invalidFieldCount++;
      if (dataQualityIssues.length < 10) dataQualityIssues.push(`Inventory ${inv.sku}: negative or NaN quantityOnHand.`);
    }
  }

  for (const sup of dataset.suppliers || []) {
    const rate = Number(sup.onTimeRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      invalidFieldCount++;
      if (dataQualityIssues.length < 10) dataQualityIssues.push(`Supplier ${sup.name}: onTimeRate out of 0–100 bounds.`);
    }
  }

  const domainPenalty = missingDomains.length * 8;
  const invalidityPenalty = Math.min(35, invalidFieldCount * 4);
  const dataQualityScore = clamp(100 - domainPenalty - invalidityPenalty, 15, 100);

  return {
    dataQualityScore,
    missingDomains,
    dataQualityIssues,
    evaluatedRecordsCount,
  };
}

export function getDefaultRiskRules(ctx: RiskActorContext): RiskRule[] {
  const base = {
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
  };
  return [
    {
      ...base,
      id: `rule_${ctx.workspaceId}_margin`,
      name: 'Gross Margin Floor (< 22%)',
      category: 'FINANCIAL',
      metricKey: 'grossMarginPct',
      operator: 'lt',
      thresholdValue: 22,
      severity: 'HIGH',
      enabled: true,
      description: 'Triggers when blended workspace gross margin falls below 22%.',
    },
    {
      ...base,
      id: `rule_${ctx.workspaceId}_overdue_ar`,
      name: 'Overdue Receivables Threshold (> $25,000)',
      category: 'FINANCIAL',
      metricKey: 'overdueReceivables',
      operator: 'gt',
      thresholdValue: 25000,
      severity: 'HIGH',
      enabled: true,
      description: 'Triggers when overdue accounts receivable exceed configured threshold.',
    },
    {
      ...base,
      id: `rule_${ctx.workspaceId}_low_stock`,
      name: 'Low-Stock SKU Count (> 0 SKUs)',
      category: 'INVENTORY',
      metricKey: 'lowStockCount',
      operator: 'gt',
      thresholdValue: 0,
      severity: 'MEDIUM',
      enabled: true,
      description: 'Triggers when one or more inventory SKUs are at or below reorder threshold.',
    },
    {
      ...base,
      id: `rule_${ctx.workspaceId}_supplier_sla`,
      name: 'Supplier On-Time SLA Floor (< 85%)',
      category: 'OPERATIONAL',
      metricKey: 'supplierMinOnTimeRate',
      operator: 'lt',
      thresholdValue: 85,
      severity: 'HIGH',
      enabled: true,
      description: 'Triggers when any active supplier falls below 85% on-time delivery rate.',
    },
    {
      ...base,
      id: `rule_${ctx.workspaceId}_workflow_fail`,
      name: 'Workflow Execution Failures (> 1)',
      category: 'OPERATIONAL',
      metricKey: 'failedWorkflowsCount',
      operator: 'gt',
      thresholdValue: 1,
      severity: 'HIGH',
      enabled: true,
      description: 'Triggers when automated workflow runs fail repeatedly in the workspace.',
    },
  ];
}

export function getActiveRiskModel(ctx: RiskActorContext): RiskModel {
  return {
    id: `model_${RISK_MODEL_VERSION}`,
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    modelVersion: RISK_MODEL_VERSION,
    name: 'NexusOS Hybrid Statistical & Structural Risk Engine',
    description:
      'Combines Z-score, Interquartile Range (IQR Tukey fences), Exponential Weighted Moving Average (EWMA), OLS trend slopes, and deterministic threshold rules, bridged with the Business Digital Twin dependency graph.',
    methods: [
      'Z-Score Anomaly Detection',
      'IQR (Tukey 1.5x) Outlier Fences',
      'EWMA (alpha=0.4) Shift Detection',
      'OLS Linear Trend Regression',
      'Digital Twin Graph Impact Traversal',
      'Deterministic Threshold Rules',
    ],
    weights: {
      impact: 0.4,
      likelihood: 0.3,
      evidenceStrength: 0.2,
      dataQuality: 0.1,
    },
    calibrationNote:
      'Risk scores (0–100) represent transparent heuristic severity indices for prioritization, not validated empirical probabilities.',
    isActive: true,
  };
}

// --- Digital Twin Risk Impact Analyzer ---

function resolveFocusNodeForAlert(
  graph: BusinessDigitalTwinGraph,
  alert: Pick<RiskAlert, 'category' | 'riskType' | 'affectedEntityType' | 'affectedEntityId' | 'affectedEntityLabel'>,
): TwinNode | null {
  if (alert.affectedEntityId) {
    const exact = graph.nodes.find((n) => n.id === alert.affectedEntityId);
    if (exact) return exact;
    const byRecord = graph.nodes.find((n) =>
      n.sourceRecords.some((r) => r.recordId === alert.affectedEntityId),
    );
    if (byRecord) return byRecord;
  }
  if (alert.affectedEntityLabel) {
    const norm = alert.affectedEntityLabel.toLowerCase();
    const byLabel = graph.nodes.find(
      (n) =>
        (!alert.affectedEntityType || n.type.toLowerCase() === alert.affectedEntityType.toLowerCase()) &&
        (n.label.toLowerCase().includes(norm) || norm.includes(n.label.toLowerCase())),
    );
    if (byLabel) return byLabel;
  }
  const preferredTypeMap: Record<RiskCategory, string[]> = {
    FINANCIAL: ['Expense', 'Sale', 'Customer'],
    INVENTORY: ['Inventory', 'Product', 'PurchaseOrder'],
    CUSTOMER: ['Customer', 'Sale'],
    OPERATIONAL: ['Supplier', 'Process', 'PurchaseOrder'],
  };
  for (const t of preferredTypeMap[alert.category]) {
    const flagged = graph.nodes.find((n) => n.type === t && n.riskStatus !== 'HEALTHY');
    if (flagged) return flagged;
  }
  for (const t of preferredTypeMap[alert.category]) {
    const anyNode = graph.nodes.find((n) => n.type === t);
    if (anyNode) return anyNode;
  }
  return graph.nodes[0] || null;
}

export function analyzeRiskImpactWithTwin(
  dataset: WorkspaceDataset,
  alert: Pick<RiskAlert, 'id' | 'title' | 'category' | 'riskType' | 'affectedEntityType' | 'affectedEntityId' | 'affectedEntityLabel'>,
  precomputedGraph?: BusinessDigitalTwinGraph,
): TwinRiskImpactReport {
  const graph = precomputedGraph || buildBusinessDigitalTwin(dataset);
  const focusNode = resolveFocusNodeForAlert(graph, alert);

  if (!focusNode) {
    return {
      alertId: alert.id,
      alertTitle: alert.title,
      focusNode: null,
      confirmedDirectImpacts: [],
      possibleDownstreamImpacts: [],
      upstreamDrivers: [],
      exposedRevenue: 0,
      disclaimer:
        'No connected Business Digital Twin entities were found for this risk yet. Import related master records to map dependency propagation.',
    };
  }

  const impact = analyzeDependencyImpact(graph, focusNode.id, 5);
  const directOutgoingEdges = graph.edges.filter((e) => e.sourceId === focusNode.id);

  const confirmedDirectImpacts = directOutgoingEdges
    .filter((e) => e.linkBasis === 'STRUCTURAL_RECORD')
    .map((e) => ({
      nodeId: e.targetId,
      label: e.targetLabel,
      type: e.targetType,
      relationship: e.relationshipType,
      evidence: e.evidence,
    }));

  const possibleDownstreamImpacts = (impact?.downstreamNodes || []).slice(0, 12).map((n) => {
    const chain = impact?.downstreamChains.find((c) => c.nodeIds.includes(n.id));
    return {
      nodeId: n.id,
      label: n.label,
      type: n.type,
      exposure: n.numericExposure,
      pathSummary: chain ? chain.nodeLabels.join(' → ') : `${focusNode.label} → ${n.label}`,
      containsCorrelation: Boolean(chain?.containsCorrelationHypothesis),
    };
  });

  const upstreamDrivers = (impact?.upstreamNodes || []).slice(0, 8).map((n) => {
    const chain = impact?.upstreamChains.find((c) => c.nodeIds.includes(n.id));
    return {
      nodeId: n.id,
      label: n.label,
      type: n.type,
      pathSummary: chain ? chain.nodeLabels.join(' → ') : `${n.label} → ${focusNode.label}`,
    };
  });

  return {
    alertId: alert.id,
    alertTitle: alert.title,
    focusNode,
    confirmedDirectImpacts,
    possibleDownstreamImpacts,
    upstreamDrivers,
    exposedRevenue: impact?.affectedSummary.exposedMonthlyOrTotalRevenue || 0,
    disclaimer:
      'Confirmed direct impacts come from explicit structural records (e.g. PO→Inventory→Product→Sale). Multi-hop downstream propagation represents potential exposure paths, not guaranteed causal outcomes.',
  };
}

// --- Prediction & Forecasting Extension ---

export function runRiskPredictions(
  dataset: WorkspaceDataset,
  horizonMonths = 3,
  isSyntheticDemo = false,
): RiskPredictionReport {
  const workspaceId = dataset.profile?.workspaceId || 'workspace';
  const currency = dataset.profile?.currency || 'USD';
  const metrics = computeWorkspaceMetrics(dataset);
  const predictions: RiskPredictionItem[] = [];

  const allSaleDates = (dataset.sales || [])
    .map((s) => s.date)
    .filter((d) => isValidIsoDate(d))
    .sort();
  const minMs = allSaleDates.length > 0 ? Date.parse(allSaleDates[0]) : NaN;
  const maxMs = allSaleDates.length > 0 ? Date.parse(allSaleDates[allSaleDates.length - 1]) : NaN;
  const spanDays =
    Number.isFinite(minMs) && Number.isFinite(maxMs)
      ? Math.max(30, Math.round((maxMs - minMs) / 86400000) + 1)
      : 30;

  // 1. Stockout Window Prediction
  const salesPerProduct = new Map<string, { units: number; txCount: number }>();
  for (const s of dataset.sales || []) {
    const key = (s.productName || '').toLowerCase();
    if (!key) continue;
    const prev = salesPerProduct.get(key) || { units: 0, txCount: 0 };
    prev.units += Math.max(0, safeFinite(s.quantity, 0));
    prev.txCount += 1;
    salesPerProduct.set(key, prev);
  }

  const stockoutCandidates: Array<{
    sku: string;
    name: string;
    daysCover: number;
    txCount: number;
    onHand: number;
    dailyRate: number;
  }> = [];

  for (const item of dataset.inventory || []) {
    const pStats = salesPerProduct.get((item.productName || '').toLowerCase());
    const onHand = Math.max(0, safeFinite(item.quantityOnHand, 0));
    if (pStats && pStats.units > 0) {
      const dailyRate = pStats.units / spanDays;
      const daysCover = dailyRate > 0 ? onHand / dailyRate : 999;
      stockoutCandidates.push({
        sku: item.sku,
        name: item.productName,
        daysCover: round2(daysCover),
        txCount: pStats.txCount,
        onHand,
        dailyRate: round2(dailyRate),
      });
    }
  }
  stockoutCandidates.sort((a, b) => a.daysCover - b.daysCover);

  if (stockoutCandidates.length === 0) {
    predictions.push({
      id: 'pred_stockout',
      domain: 'STOCKOUT_RISK',
      title: 'Inventory Stockout Horizon',
      category: 'INVENTORY',
      horizonLabel: 'Next 30 days',
      statisticalMethod: 'Trailing Daily Demand Velocity (Units / Observed Days)',
      historicalObservationsCount: (dataset.sales || []).length,
      insufficientEvidence: true,
      likelihoodLabel: 'INSUFFICIENT_DATA',
      predictedValueLabel: 'Insufficient demand history',
      uncertaintyRangeLabel: 'Wide uncertainty — import sales + inventory records',
      baselineLabel: `${(dataset.inventory || []).length} tracked SKUs`,
      affectedEntities: (dataset.inventory || []).slice(0, 5).map((i) => i.sku),
      limitations:
        'Cannot validate stockout timing without matching historical sales demand per SKU.',
    });
  } else {
    const urgent = stockoutCandidates.filter((c) => c.daysCover <= 25);
    const top = stockoutCandidates[0];
    const hasHistory = top.txCount >= 3 && allSaleDates.length >= 3;
    const lowBound = Math.max(1, Math.round(top.daysCover * 0.72));
    const highBound = Math.round(top.daysCover * 1.32);

    predictions.push({
      id: 'pred_stockout',
      domain: 'STOCKOUT_RISK',
      title: `Projected Stockout Pressure (${urgent.length > 0 ? `${urgent.length} SKU(s) < 25d cover` : 'Watchlist'})`,
      category: 'INVENTORY',
      horizonLabel: 'Next 30 days',
      statisticalMethod: 'Trailing Daily Velocity + Reorder Buffer Comparison',
      historicalObservationsCount: top.txCount,
      insufficientEvidence: !hasHistory,
      likelihoodLabel: !hasHistory
        ? 'INSUFFICIENT_DATA'
        : top.daysCover <= 10
          ? 'HIGH'
          : top.daysCover <= 25
            ? 'MODERATE'
            : 'LOW',
      predictedValueLabel: `${top.sku}: ~${top.daysCover} days cover (${top.onHand}u @ ${top.dailyRate}u/day)`,
      uncertaintyRangeLabel: `${lowBound}–${highBound} days cover range (±28–32% demand variance)`,
      baselineLabel: `${urgent.length} of ${stockoutCandidates.length} matched SKUs below 25-day buffer`,
      affectedEntities: (urgent.length > 0 ? urgent : stockoutCandidates.slice(0, 3)).map(
        (c) => `${c.sku} (${c.daysCover}d)`,
      ),
      limitations: hasHistory
        ? 'Assumes recent average daily unit demand persists and ignores unrecorded manual stock adjustments.'
        : 'Fewer than 3 SKU demand observations; treat days-of-cover estimate as preliminary.',
    });
  }

  // 2. Expense Increase Forecast
  const expForecast = runStatisticalForecast(dataset, 'operatingExpenses', horizonMonths, 'auto');
  const expActuals = expForecast.series.filter((p) => !p.isForecast && p.actual !== null);
  const expFutures = expForecast.series.filter((p) => p.isForecast && p.forecast !== null);
  const latestExp = expActuals[expActuals.length - 1]?.actual ?? 0;
  const nextExp = expFutures[0]?.forecast ?? 0;
  const nextExpLow = expFutures[0]?.lowerBound ?? 0;
  const nextExpHigh = expFutures[0]?.upperBound ?? 0;
  const expSlope = computeOlsSlope(expActuals.map((p) => p.actual || 0));

  predictions.push({
    id: 'pred_expense',
    domain: 'EXPENSE_SURGE',
    title: 'Projected Operating Expense Trajectory',
    category: 'FINANCIAL',
    horizonLabel: `Next ${horizonMonths} month(s)`,
    statisticalMethod: expForecast.method,
    historicalObservationsCount: expForecast.dataPointsCount,
    insufficientEvidence: expForecast.insufficientData,
    likelihoodLabel: expForecast.insufficientData
      ? 'INSUFFICIENT_DATA'
      : expSlope.pctSlopePerPeriod >= 8 || nextExp > latestExp * 1.15
        ? 'HIGH'
        : expSlope.pctSlopePerPeriod >= 3 || nextExp > latestExp * 1.05
          ? 'MODERATE'
          : 'LOW',
    predictedValueLabel:
      expFutures.length > 0
        ? `${currency} ${Math.round(nextExp).toLocaleString()} next period (${expSlope.pctSlopePerPeriod >= 0 ? '+' : ''}${round2(expSlope.pctSlopePerPeriod)}%/mo slope)`
        : 'Insufficient history',
    uncertaintyRangeLabel:
      expFutures.length > 0
        ? `${currency} ${Math.round(nextExpLow).toLocaleString()} – ${currency} ${Math.round(nextExpHigh).toLocaleString()} (~80% band)`
        : 'N/A',
    baselineLabel: `Latest monthly spend: ${currency} ${Math.round(latestExp).toLocaleString()}`,
    series: expForecast.series,
    affectedEntities: metrics.expenseByCategory.slice(0, 3).map((e) => e.category),
    limitations: expForecast.limitations,
  });

  // 3. Revenue Decline Forecast
  const revForecast = runStatisticalForecast(dataset, 'revenue', horizonMonths, 'auto');
  const revActuals = revForecast.series.filter((p) => !p.isForecast && p.actual !== null);
  const revFutures = revForecast.series.filter((p) => p.isForecast && p.forecast !== null);
  const latestRev = revActuals[revActuals.length - 1]?.actual ?? 0;
  const nextRev = revFutures[0]?.forecast ?? 0;
  const nextRevLow = revFutures[0]?.lowerBound ?? 0;
  const nextRevHigh = revFutures[0]?.upperBound ?? 0;
  const revSlope = computeOlsSlope(revActuals.map((p) => p.actual || 0));

  predictions.push({
    id: 'pred_revenue',
    domain: 'REVENUE_DECLINE',
    title: 'Projected Revenue Momentum & Downside Range',
    category: 'FINANCIAL',
    horizonLabel: `Next ${horizonMonths} month(s)`,
    statisticalMethod: revForecast.method,
    historicalObservationsCount: revForecast.dataPointsCount,
    insufficientEvidence: revForecast.insufficientData,
    likelihoodLabel: revForecast.insufficientData
      ? 'INSUFFICIENT_DATA'
      : revSlope.pctSlopePerPeriod <= -6 || nextRev < latestRev * 0.88
        ? 'HIGH'
        : revSlope.pctSlopePerPeriod < 0
          ? 'MODERATE'
          : 'LOW',
    predictedValueLabel:
      revFutures.length > 0
        ? `${currency} ${Math.round(nextRev).toLocaleString()} next period (${revSlope.pctSlopePerPeriod >= 0 ? '+' : ''}${round2(revSlope.pctSlopePerPeriod)}%/mo slope)`
        : 'Insufficient history',
    uncertaintyRangeLabel:
      revFutures.length > 0
        ? `${currency} ${Math.round(nextRevLow).toLocaleString()} – ${currency} ${Math.round(nextRevHigh).toLocaleString()} (~80% band)`
        : 'N/A',
    baselineLabel: `Latest monthly revenue: ${currency} ${Math.round(latestRev).toLocaleString()}`,
    series: revForecast.series,
    affectedEntities: metrics.salesByProduct.slice(0, 3).map((p) => p.productName),
    limitations: revForecast.limitations,
  });

  // 4. Supplier Delay Forecast
  const suppliers = dataset.suppliers || [];
  const openOrDelayedPos = (dataset.purchaseOrders || []).filter((p) => p.status !== 'RECEIVED');
  const riskySuppliers = suppliers.filter((s) => safeFinite(s.onTimeRate, 100) < 90 || safeFinite(s.missedDeliveries, 0) >= 1);
  const hasSupData = suppliers.length > 0 && ((dataset.purchaseOrders || []).length > 0 || riskySuppliers.length > 0);
  const worstSup = [...suppliers].sort((a, b) => safeFinite(a.onTimeRate, 100) - safeFinite(b.onTimeRate, 100))[0];

  predictions.push({
    id: 'pred_supplier_delay',
    domain: 'SUPPLIER_DELAY',
    title: 'Supplier Delivery Delay Exposure',
    category: 'OPERATIONAL',
    horizonLabel: 'Active PO fulfillment cycle',
    statisticalMethod: 'Historical On-Time Rate & Missed-Delivery Heuristic',
    historicalObservationsCount: suppliers.length + (dataset.purchaseOrders || []).length,
    insufficientEvidence: !hasSupData,
    likelihoodLabel: !hasSupData
      ? 'INSUFFICIENT_DATA'
      : riskySuppliers.some((s) => s.onTimeRate < 80 || (s.missedDeliveries || 0) >= 2)
        ? 'HIGH'
        : riskySuppliers.length > 0
          ? 'MODERATE'
          : 'LOW',
    predictedValueLabel: worstSup
      ? `${worstSup.name}: ${worstSup.onTimeRate}% historical on-time (${worstSup.missedDeliveries || 0} missed)`
      : 'No supplier records',
    uncertaintyRangeLabel: worstSup
      ? `Lead time ${Math.max(1, Math.round(worstSup.avgLeadTimeDays * 0.85))}–${Math.round(worstSup.avgLeadTimeDays * 1.45)} days expected`
      : 'N/A',
    baselineLabel: `${openOrDelayedPos.length} open/in-transit/delayed POs tracked`,
    affectedEntities: riskySuppliers.map((s) => s.name),
    limitations:
      'Based on recorded aggregate supplier on-time rates and current PO statuses rather than carrier-level GPS telemetry.',
  });

  // 5. Customer Inactivity Forecast
  const custInsights = metrics.customerInsights || [];
  const atRiskCusts = custInsights.filter((c) => c.retentionRisk === 'HIGH' || c.retentionRisk === 'MEDIUM');
  const hasCustHistory = custInsights.length > 0 && (dataset.sales || []).length >= 3;

  predictions.push({
    id: 'pred_customer_inactivity',
    domain: 'CUSTOMER_INACTIVITY',
    title: 'Customer Inactivity & Churn Watchlist',
    category: 'CUSTOMER',
    horizonLabel: '30–60 day recency window',
    statisticalMethod: 'Recency Gap & Negative Feedback Heuristic',
    historicalObservationsCount: custInsights.length,
    insufficientEvidence: !hasCustHistory,
    likelihoodLabel: !hasCustHistory
      ? 'INSUFFICIENT_DATA'
      : atRiskCusts.filter((c) => c.retentionRisk === 'HIGH').length >= 2
        ? 'HIGH'
        : atRiskCusts.length > 0
          ? 'MODERATE'
          : 'LOW',
    predictedValueLabel: `${atRiskCusts.length} account(s) showing inactivity or friction signals`,
    uncertaintyRangeLabel: `Repeat rate baseline ${metrics.kpis.repeatCustomerRatePct}% (±15% cohort variance)`,
    baselineLabel: `${custInsights.length} tracked customers`,
    affectedEntities: atRiskCusts.slice(0, 5).map((c) => c.name),
    limitations:
      'Inactivity signals are heuristic proxies from order dates and feedback notes, not proof of permanent churn.',
  });

  return {
    workspaceId,
    modelVersion: RISK_MODEL_VERSION,
    isSyntheticDemo,
    generatedAt: new Date().toISOString(),
    predictions,
  };
}

// --- Core Risk Evaluation Engine ---

export function evaluateWorkspaceRisks(
  ctx: RiskActorContext,
  dataset: WorkspaceDataset,
  options?: { isSyntheticDemo?: boolean },
): RiskEvaluationResult {
  const isSyntheticDemo = Boolean(options?.isSyntheticDemo);
  const { dataQualityScore, missingDomains, dataQualityIssues, evaluatedRecordsCount } =
    validateRiskWorkspaceAndDataQuality(ctx, dataset);

  const metrics = computeWorkspaceMetrics(dataset);
  const twinGraph = buildBusinessDigitalTwin(dataset);
  const model = getActiveRiskModel(ctx);
  const defaultRules = getDefaultRiskRules(ctx);
  const activeRules = (dataset.riskRules && dataset.riskRules.length > 0 ? dataset.riskRules : defaultRules).filter(
    (r) => r.enabled,
  );
  const currency = dataset.profile?.currency || 'USD';

  const assessmentId = makeId('r_assess');
  const events: RiskEvent[] = [];

  interface CandidateAlert {
    dedupKey: string;
    category: RiskCategory;
    riskType: string;
    title: string;
    description: string;
    detectionMethod: string;
    impactRaw: number;
    likelihoodRaw: number;
    evidenceRaw: number;
    hasSufficientHistory: boolean;
    businessImpact: string;
    estimatedExposureAmount?: number;
    timePeriod: string;
    affectedEntityType?: string;
    affectedEntityId?: string;
    affectedEntityLabel?: string;
    supportingRecords: string[];
    recommendedAction: string;
    metricObserved: string;
  }

  const candidates: CandidateAlert[] = [];
  const monthly = metrics.monthlySeries.filter((m) => m.month !== 'Unknown');
  const latestMonth = monthly[monthly.length - 1]?.month || new Date().toISOString().slice(0, 7);

  // =========================================================================
  // 1. FINANCIAL RISKS
  // =========================================================================
  const monthlyExpenses = monthly.map((m) => m.expenses);
  if (monthlyExpenses.length >= 3) {
    const priorExp = monthlyExpenses.slice(0, -1);
    const latestExp = monthlyExpenses[monthlyExpenses.length - 1];
    const expMean = computeMean(priorExp);
    const expStd = computeStdDev(priorExp);
    const z = computeZScore(latestExp, expMean, expStd);
    const ewma = computeEwma(monthlyExpenses, 0.4);
    const prevEwma = ewma[ewma.length - 2] || expMean;
    const ewmaJumpPct = prevEwma > 0 ? ((latestExp - prevEwma) / prevEwma) * 100 : 0;

    if (z >= 1.65 || ewmaJumpPct >= 28) {
      const latestExpRecs = (dataset.expenses || [])
        .filter((e) => (e.date || '').startsWith(latestMonth))
        .sort((a, b) => safeFinite(b.amount) - safeFinite(a.amount))
        .slice(0, 6)
        .map((e) => `expenses/${e.id}`);

      candidates.push({
        dedupKey: `FINANCIAL:EXPENSE_SPIKE:${latestMonth}`,
        category: 'FINANCIAL',
        riskType: 'UNUSUAL_EXPENSE_INCREASE',
        title: `Unusual Monthly Expense Spike in ${latestMonth}`,
        description: `Operating expenses reached ${currency} ${Math.round(latestExp).toLocaleString()} in ${latestMonth}, representing a ${round2(ewmaJumpPct)}% jump above EWMA baseline (${currency} ${Math.round(prevEwma).toLocaleString()}) with Z-score ${round2(z)}.`,
        detectionMethod: z >= 1.65 ? 'Z_SCORE_ANOMALY + EWMA_SHIFT' : 'EWMA_SHIFT',
        impactRaw: clamp(55 + ewmaJumpPct * 0.7, 55, 96),
        likelihoodRaw: clamp(58 + z * 12, 50, 95),
        evidenceRaw: clamp(55 + monthlyExpenses.length * 7, 50, 92),
        hasSufficientHistory: monthlyExpenses.length >= 3,
        businessImpact: `Direct operating profit compression of ~${currency} ${Math.round(Math.max(0, latestExp - prevEwma)).toLocaleString()} vs baseline spend.`,
        estimatedExposureAmount: round2(Math.max(0, latestExp - prevEwma)),
        timePeriod: latestMonth,
        affectedEntityType: 'Expense',
        supportingRecords: latestExpRecs,
        recommendedAction: 'Audit top expense vouchers in the flagged month and isolate one-off vs recurring vendor cost increases.',
        metricObserved: `Spend=${round2(latestExp)}, Z=${round2(z)}, EWMA+${round2(ewmaJumpPct)}%`,
      });
    }
  }

  // Individual expense outliers via IQR / Z-score
  const expenseAmounts = (dataset.expenses || []).map((e) => Math.max(0, safeFinite(e.amount)));
  if (expenseAmounts.length >= 4) {
    const iqr = computeIqrBounds(expenseAmounts);
    const meanAmt = computeMean(expenseAmounts);
    const stdAmt = computeStdDev(expenseAmounts);
    const outliers = (dataset.expenses || []).filter((e) => {
      const amt = safeFinite(e.amount);
      return (iqr.valid && amt > iqr.upperFence && amt > meanAmt * 1.5) || computeZScore(amt, meanAmt, stdAmt) >= 2.2;
    });
    for (const out of outliers.slice(0, 3)) {
      const z = computeZScore(safeFinite(out.amount), meanAmt, stdAmt);
      candidates.push({
        dedupKey: `FINANCIAL:EXPENSE_OUTLIER:${normalizeKey(out.category)}`,
        category: 'FINANCIAL',
        riskType: 'EXPENSE_OUTLIER_ENTRY',
        title: `Anomalous ${out.category} Expense Outlier (${currency} ${Math.round(out.amount).toLocaleString()})`,
        description: `Recorded expense (${out.vendor || out.category}, ${(out.date || '').slice(0, 10)}) exceeds IQR upper fence (${currency} ${Math.round(iqr.upperFence).toLocaleString()}) with Z-score ${round2(z)}.${out.notes ? ` Notes: "${out.notes}".` : ''}`,
        detectionMethod: 'IQR_OUTLIER + Z_SCORE_ANOMALY',
        impactRaw: clamp(60 + (safeFinite(out.amount) / Math.max(1, meanAmt)) * 8, 55, 94),
        likelihoodRaw: clamp(60 + z * 10, 52, 92),
        evidenceRaw: 82,
        hasSufficientHistory: expenseAmounts.length >= 4,
        businessImpact: `Single anomalous outflow of ${currency} ${Math.round(out.amount).toLocaleString()} in ${out.category}.`,
        estimatedExposureAmount: round2(safeFinite(out.amount)),
        timePeriod: (out.date || latestMonth).slice(0, 7),
        affectedEntityType: 'Expense',
        affectedEntityLabel: out.category,
        supportingRecords: [`expenses/${out.id}`],
        recommendedAction: `Verify approval & vendor contract for ${out.vendor || out.category} entry (${out.id}).`,
        metricObserved: `Amount=${out.amount}, UpperFence=${iqr.upperFence}, Z=${round2(z)}`,
      });
    }
  }

  // Declining revenue
  const monthlyRevenue = monthly.map((m) => m.revenue);
  if (monthlyRevenue.length >= 3) {
    const { pctSlopePerPeriod } = computeOlsSlope(monthlyRevenue);
    const latestRev = monthlyRevenue[monthlyRevenue.length - 1];
    const ma3 = computeMean(monthlyRevenue.slice(-4, -1));
    const dropVsMaPct = ma3 > 0 ? ((latestRev - ma3) / ma3) * 100 : 0;
    const revZ = computeZScore(latestRev, computeMean(monthlyRevenue.slice(0, -1)), computeStdDev(monthlyRevenue.slice(0, -1)));

    if (pctSlopePerPeriod <= -5 || dropVsMaPct <= -14 || revZ <= -1.5) {
      const latestSalesRecs = (dataset.sales || [])
        .filter((s) => (s.date || '').startsWith(latestMonth))
        .slice(0, 6)
        .map((s) => `sales/${s.id}`);

      candidates.push({
        dedupKey: `FINANCIAL:REVENUE_DECLINE:workspace`,
        category: 'FINANCIAL',
        riskType: 'DECLINING_REVENUE',
        title: `Revenue Contraction Signal (${round2(dropVsMaPct)}% vs Trailing Avg)`,
        description: `Revenue in ${latestMonth} (${currency} ${Math.round(latestRev).toLocaleString()}) fell ${round2(Math.abs(dropVsMaPct))}% below trailing 3-month average (${currency} ${Math.round(ma3).toLocaleString()}); OLS trend slope is ${round2(pctSlopePerPeriod)}%/month.`,
        detectionMethod: 'OLS_TREND + MOVING_AVERAGE_DROP',
        impactRaw: clamp(65 + Math.abs(dropVsMaPct) * 0.9, 60, 96),
        likelihoodRaw: clamp(60 + Math.abs(pctSlopePerPeriod) * 2.5, 55, 92),
        evidenceRaw: clamp(60 + monthlyRevenue.length * 6, 55, 95),
        hasSufficientHistory: monthlyRevenue.length >= 3,
        businessImpact: `Estimated monthly revenue shortfall of ${currency} ${Math.round(Math.max(0, ma3 - latestRev)).toLocaleString()} against recent baseline.`,
        estimatedExposureAmount: round2(Math.max(0, ma3 - latestRev)),
        timePeriod: latestMonth,
        affectedEntityType: 'Sale',
        supportingRecords: latestSalesRecs,
        recommendedAction: 'Compare SKU unit volume vs pricing changes and check whether stockouts or customer inactivity preceded the decline.',
        metricObserved: `LatestRev=${round2(latestRev)}, Slope=${round2(pctSlopePerPeriod)}%/mo, Drop=${round2(dropVsMaPct)}%`,
      });
    }
  }

  // Cash Shortfall Risk
  if (metrics.kpis.cashBalance !== null && (metrics.kpis.cashBalance < 0 || (monthly.length > 0 && monthly[monthly.length - 1].cashFlow < 0))) {
    const latestBurn = monthly.length > 0 ? monthly[monthly.length - 1].cashFlow : metrics.kpis.cashBalance;
    candidates.push({
      dedupKey: `FINANCIAL:CASH_SHORTFALL:workspace`,
      category: 'FINANCIAL',
      riskType: 'CASH_SHORTFALL',
      title: metrics.kpis.cashBalance < 0 ? 'Negative Cash Balance Detected' : `Negative Net Cash Flow in ${latestMonth}`,
      description: `Cash-basis inflows minus outflows stand at ${currency} ${Math.round(metrics.kpis.cashBalance).toLocaleString()} cumulative (latest period cash flow: ${currency} ${Math.round(latestBurn).toLocaleString()}).`,
      detectionMethod: 'CASH_FLOW_THRESHOLD',
      impactRaw: metrics.kpis.cashBalance < 0 ? 92 : 76,
      likelihoodRaw: 78,
      evidenceRaw: 85,
      hasSufficientHistory: monthly.length >= 2,
      businessImpact: 'Potential working capital squeeze affecting supplier payables and payroll coverage.',
      estimatedExposureAmount: round2(Math.abs(Math.min(metrics.kpis.cashBalance, latestBurn))),
      timePeriod: latestMonth,
      affectedEntityType: 'Expense',
      supportingRecords: (dataset.expenses || []).filter((e) => e.isCashPaid).slice(0, 5).map((e) => `expenses/${e.id}`),
      recommendedAction: 'Accelerate overdue receivables collection and defer non-essential discretionary cash outflows.',
      metricObserved: `CashBalance=${metrics.kpis.cashBalance}, LatestCashFlow=${latestBurn}`,
    });
  }

  // Overdue Receivables
  const overdueAR = (dataset.invoices || []).filter((i) => i.type === 'RECEIVABLE' && i.status === 'OVERDUE');
  if (overdueAR.length > 0 && metrics.kpis.overdueReceivables > 0) {
    const arSharePct = metrics.kpis.outstandingReceivables > 0
      ? (metrics.kpis.overdueReceivables / metrics.kpis.outstandingReceivables) * 100
      : 100;
    candidates.push({
      dedupKey: `FINANCIAL:OVERDUE_RECEIVABLES:workspace`,
      category: 'FINANCIAL',
      riskType: 'OVERDUE_RECEIVABLES',
      title: `Overdue Receivables Exposure (${currency} ${Math.round(metrics.kpis.overdueReceivables).toLocaleString()})`,
      description: `${overdueAR.length} receivable invoice(s) are marked OVERDUE, representing ${round2(arSharePct)}% of total outstanding receivables.`,
      detectionMethod: 'THRESHOLD_RULE',
      impactRaw: clamp(55 + (metrics.kpis.overdueReceivables / 2000), 50, 92),
      likelihoodRaw: clamp(65 + overdueAR.length * 8, 55, 92),
      evidenceRaw: 90,
      hasSufficientHistory: true,
      businessImpact: `Locked cash of ${currency} ${Math.round(metrics.kpis.overdueReceivables).toLocaleString()} across ${overdueAR.length} customer invoice(s).`,
      estimatedExposureAmount: metrics.kpis.overdueReceivables,
      timePeriod: latestMonth,
      affectedEntityType: 'Customer',
      affectedEntityLabel: overdueAR[0]?.counterparty,
      supportingRecords: overdueAR.slice(0, 10).map((i) => `invoices/${i.id}`),
      recommendedAction: 'Trigger collections outreach and pause credit extensions for overdue counterparties.',
      metricObserved: `OverdueAR=${metrics.kpis.overdueReceivables}, Count=${overdueAR.length}`,
    });
  }

  // Margin Compression
  if (monthly.length >= 2) {
    const prevM = monthly[monthly.length - 2];
    const currM = monthly[monthly.length - 1];
    const prevGm = prevM.revenue > 0 ? (prevM.grossProfit / prevM.revenue) * 100 : 0;
    const currGm = currM.revenue > 0 ? (currM.grossProfit / currM.revenue) * 100 : 0;
    const gmDrop = prevGm - currGm;
    if (gmDrop >= 4.5 || currM.operatingProfit < 0) {
      candidates.push({
        dedupKey: `FINANCIAL:MARGIN_COMPRESSION:workspace`,
        category: 'FINANCIAL',
        riskType: 'DECLINING_PROFIT_MARGINS',
        title: `Profit Margin Compression (${round2(currGm)}% Gross Margin)`,
        description: `Gross margin shifted from ${round2(prevGm)}% (${prevM.month}) to ${round2(currGm)}% (${currM.month}); operating profit in ${currM.month} is ${currency} ${Math.round(currM.operatingProfit).toLocaleString()}.`,
        detectionMethod: 'PERIOD_MARGIN_DELTA',
        impactRaw: currM.operatingProfit < 0 ? 86 : clamp(55 + gmDrop * 3, 50, 88),
        likelihoodRaw: clamp(62 + Math.max(0, gmDrop) * 3, 55, 90),
        evidenceRaw: 85,
        hasSufficientHistory: monthly.length >= 2,
        businessImpact: 'Reduced unit profitability and lower operating buffer per dollar of revenue.',
        estimatedExposureAmount: currM.operatingProfit < 0 ? Math.abs(currM.operatingProfit) : undefined,
        timePeriod: currM.month,
        affectedEntityType: 'Product',
        supportingRecords: (dataset.sales || []).filter((s) => (s.date || '').startsWith(currM.month)).slice(0, 5).map((s) => `sales/${s.id}`),
        recommendedAction: 'Review discount/return leakage, rising unit COGS, and elevated operating expenses.',
        metricObserved: `GM=${round2(currGm)}% (delta ${round2(-gmDrop)}pp), OpProfit=${currM.operatingProfit}`,
      });
    }
  }

  // Customer Financial Concentration
  if (metrics.kpis.totalRevenue > 0 && metrics.customerInsights.length >= 2) {
    const sortedCust = [...metrics.customerInsights].sort((a, b) => b.totalSpend - a.totalSpend);
    const top1 = sortedCust[0];
    const top1Share = (top1.totalSpend / metrics.kpis.totalRevenue) * 100;
    if (top1Share >= 35) {
      candidates.push({
        dedupKey: `FINANCIAL:CUSTOMER_CONCENTRATION:${normalizeKey(top1.name)}`,
        category: 'FINANCIAL',
        riskType: 'CUSTOMER_FINANCIAL_DEPENDENCY',
        title: `High Revenue Concentration in ${top1.name} (${round2(top1Share)}%)`,
        description: `${top1.name} accounts for ${round2(top1Share)}% (${currency} ${Math.round(top1.totalSpend).toLocaleString()}) of recognized workspace revenue.`,
        detectionMethod: 'CONCENTRATION_RATIO',
        impactRaw: clamp(50 + top1Share * 0.75, 50, 92),
        likelihoodRaw: 62,
        evidenceRaw: 88,
        hasSufficientHistory: true,
        businessImpact: `Loss or delay from ${top1.name} places ${round2(top1Share)}% of revenue at direct risk.`,
        estimatedExposureAmount: top1.totalSpend,
        timePeriod: latestMonth,
        affectedEntityType: 'Customer',
        affectedEntityLabel: top1.name,
        supportingRecords: [`customers/${(dataset.customers || []).find((c) => c.name === top1.name)?.id || top1.name}`],
        recommendedAction: 'Diversify account pipeline and establish executive retention check-ins with key accounts.',
        metricObserved: `Top1Share=${round2(top1Share)}% (${top1.name})`,
      });
    }
  }

  // =========================================================================
  // 2. INVENTORY RISKS
  // =========================================================================
  for (const low of metrics.lowStockItems) {
    const invRec = (dataset.inventory || []).find((i) => i.sku === low.sku);
    const ratio = low.reorderThreshold > 0 ? low.quantityOnHand / low.reorderThreshold : 0;
    const criticalShort = ratio <= 0.5 || (low.estimatedDaysCover !== null && low.estimatedDaysCover <= 10);
    candidates.push({
      dedupKey: `INVENTORY:STOCK_SHORTAGE:${normalizeKey(low.sku)}`,
      category: 'INVENTORY',
      riskType: 'POTENTIAL_STOCK_SHORTAGE',
      title: `Stock Shortage Risk: ${low.sku} (${low.quantityOnHand} units left)`,
      description: `${low.productName} at ${low.warehouse} has ${low.quantityOnHand} units on hand (reorder threshold: ${low.reorderThreshold}${low.estimatedDaysCover !== null ? `, ~${low.estimatedDaysCover} days cover` : ''}).`,
      detectionMethod: 'THRESHOLD_RULE + VELOCITY_COVER',
      impactRaw: criticalShort ? 88 : 68,
      likelihoodRaw: criticalShort ? 85 : 65,
      evidenceRaw: 88,
      hasSufficientHistory: (dataset.sales || []).length >= 2,
      businessImpact: `Fulfillment interruption risk for ${low.productName}; recommended reorder +${low.recommendedReorderQty} units.`,
      timePeriod: latestMonth,
      affectedEntityType: 'Inventory',
      affectedEntityId: invRec ? `Inventory:${invRec.id}` : undefined,
      affectedEntityLabel: low.sku,
      supportingRecords: invRec ? [`inventory/${invRec.id}`] : [],
      recommendedAction: `Stage purchase order for +${low.recommendedReorderQty} units of ${low.sku} and verify supplier lead time.`,
      metricObserved: `OnHand=${low.quantityOnHand}, Threshold=${low.reorderThreshold}, DaysCover=${low.estimatedDaysCover ?? 'N/A'}`,
    });
  }

  for (const slow of metrics.excessOrSlowItems) {
    const invRec = (dataset.inventory || []).find((i) => i.sku === slow.sku);
    candidates.push({
      dedupKey: `INVENTORY:SLOW_MOVING:${normalizeKey(slow.sku)}`,
      category: 'INVENTORY',
      riskType: 'SLOW_MOVING_EXCESS_INVENTORY',
      title: `Slow-Moving / Excess Stock: ${slow.sku} (${slow.daysInStock}d in stock)`,
      description: `${slow.productName} holds ${slow.quantityOnHand} units (${currency} ${Math.round(slow.inventoryValue).toLocaleString()}) with ${slow.daysInStock} days in stock.`,
      detectionMethod: 'AGING_THRESHOLD',
      impactRaw: clamp(48 + slow.inventoryValue / 1500, 45, 82),
      likelihoodRaw: 68,
      evidenceRaw: 82,
      hasSufficientHistory: true,
      businessImpact: `Working capital of ${currency} ${Math.round(slow.inventoryValue).toLocaleString()} immobilized in slow-moving inventory.`,
      estimatedExposureAmount: slow.inventoryValue,
      timePeriod: latestMonth,
      affectedEntityType: 'Inventory',
      affectedEntityId: invRec ? `Inventory:${invRec.id}` : undefined,
      affectedEntityLabel: slow.sku,
      supportingRecords: invRec ? [`inventory/${invRec.id}`] : [],
      recommendedAction: `Evaluate targeted bundle pricing or rebalance reorder quantities for ${slow.sku}.`,
      metricObserved: `DaysInStock=${slow.daysInStock}, Value=${slow.inventoryValue}`,
    });
  }

  // Unusual Inventory Movements (IQR / Z-score outlier)
  const movQtys = (dataset.inventoryMovements || []).map((m) => Math.abs(safeFinite(m.quantity)));
  if (movQtys.length >= 4) {
    const movIqr = computeIqrBounds(movQtys);
    const movMean = computeMean(movQtys);
    const movStd = computeStdDev(movQtys);
    const anomalousMovs = (dataset.inventoryMovements || []).filter((m) => {
      const q = Math.abs(safeFinite(m.quantity));
      return (movIqr.valid && q > movIqr.upperFence && q > movMean * 1.4) || computeZScore(q, movMean, movStd) >= 1.8 || m.type === 'ADJUSTMENT';
    });
    for (const m of anomalousMovs.slice(0, 3)) {
      const z = computeZScore(Math.abs(safeFinite(m.quantity)), movMean, movStd);
      candidates.push({
        dedupKey: `INVENTORY:UNUSUAL_MOVEMENT:${normalizeKey(m.sku)}`,
        category: 'INVENTORY',
        riskType: 'UNUSUAL_INVENTORY_MOVEMENT',
        title: `Unusual Stock ${m.type}: ${m.sku} (${m.quantity} units)`,
        description: `Inventory movement on ${(m.date || '').slice(0, 10)} (${m.reference || m.type}) recorded ${m.quantity} units vs average ${round2(movMean)} units (Z=${round2(z)}).`,
        detectionMethod: 'IQR_OUTLIER + Z_SCORE_ANOMALY',
        impactRaw: clamp(58 + Math.max(0, z) * 10, 52, 88),
        likelihoodRaw: clamp(60 + Math.max(0, z) * 10, 50, 88),
        evidenceRaw: 80,
        hasSufficientHistory: movQtys.length >= 4,
        businessImpact: `Sudden stock balance shift on ${m.sku} at ${m.warehouse || 'warehouse'}.`,
        timePeriod: (m.date || latestMonth).slice(0, 7),
        affectedEntityType: 'Inventory',
        affectedEntityLabel: m.sku,
        supportingRecords: [`inventoryMovements/${m.id}`],
        recommendedAction: `Reconcile physical cycle count for ${m.sku} against movement reference "${m.reference || m.id}".`,
        metricObserved: `Qty=${m.quantity}, Avg=${round2(movMean)}, Z=${round2(z)}`,
      });
    }
  }

  // Demand Fluctuation across monthly unit volume
  const monthlyUnits = new Map<string, number>();
  for (const s of dataset.sales || []) {
    const ym = (s.date || '').slice(0, 7);
    if (!ym) continue;
    monthlyUnits.set(ym, (monthlyUnits.get(ym) || 0) + Math.max(0, safeFinite(s.quantity)));
  }
  const unitSeries = Array.from(monthlyUnits.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  if (unitSeries.length >= 3) {
    const uMean = computeMean(unitSeries);
    const uStd = computeStdDev(unitSeries);
    const cv = uMean > 0 ? uStd / uMean : 0;
    if (cv >= 0.32) {
      candidates.push({
        dedupKey: `INVENTORY:DEMAND_VOLATILITY:workspace`,
        category: 'INVENTORY',
        riskType: 'DEMAND_FLUCTUATION',
        title: `High Unit Demand Volatility (CV ${round2(cv * 100)}%)`,
        description: `Monthly unit sales fluctuate with coefficient of variation ${round2(cv * 100)}% (mean ${round2(uMean)}u, std dev ${round2(uStd)}u), increasing both stockout and overstock risk.`,
        detectionMethod: 'COEFFICIENT_OF_VARIATION',
        impactRaw: clamp(50 + cv * 55, 48, 82),
        likelihoodRaw: 70,
        evidenceRaw: 78,
        hasSufficientHistory: unitSeries.length >= 3,
        businessImpact: 'Unstable replenishment cadence requires dynamic safety stock buffers.',
        timePeriod: latestMonth,
        affectedEntityType: 'Inventory',
        supportingRecords: (dataset.sales || []).slice(0, 5).map((s) => `sales/${s.id}`),
        recommendedAction: 'Increase safety stock on volatile SKUs and align supplier PO triggers with rolling 30-day demand.',
        metricObserved: `CV=${round2(cv * 100)}%, MeanUnits=${round2(uMean)}`,
      });
    }
  }

  // =========================================================================
  // 3. CUSTOMER RISKS
  // =========================================================================
  for (const c of dataset.customers || []) {
    const insight = metrics.customerInsights.find((ci) => ci.name === c.name);
    const isComplaint =
      c.feedbackSentiment === 'Negative' ||
      /complaint|delay|defect|late|unhappy|cancel|refund|poor|issue/i.test(c.feedbackNote || '');

    if (isComplaint) {
      candidates.push({
        dedupKey: `CUSTOMER:COMPLAINT:${normalizeKey(c.name)}`,
        category: 'CUSTOMER',
        riskType: 'CUSTOMER_COMPLAINT_SIGNAL',
        title: `Customer Friction / Negative Feedback: ${c.name}`,
        description: `${c.name} (${c.segment}, ${c.region}) recorded negative feedback${c.feedbackNote ? `: "${c.feedbackNote}"` : '.'}`,
        detectionMethod: 'SENTIMENT_SIGNAL_DETECTION',
        impactRaw: insight && insight.totalSpend > 10000 ? 84 : 68,
        likelihoodRaw: 78,
        evidenceRaw: 85,
        hasSufficientHistory: true,
        businessImpact: `Account spend of ${currency} ${Math.round(insight?.totalSpend || 0).toLocaleString()} at heightened churn risk.`,
        estimatedExposureAmount: insight?.totalSpend || undefined,
        timePeriod: latestMonth,
        affectedEntityType: 'Customer',
        affectedEntityId: `Customer:${c.id}`,
        affectedEntityLabel: c.name,
        supportingRecords: [`customers/${c.id}`],
        recommendedAction: `Assign account manager follow-up for ${c.name} and trace any delayed shipments or returns.`,
        metricObserved: `Sentiment=${c.feedbackSentiment || 'Negative'}, Spend=${insight?.totalSpend || 0}`,
      });
    } else if (insight && insight.daysSinceLastOrder !== null && insight.daysSinceLastOrder > 45) {
      candidates.push({
        dedupKey: `CUSTOMER:INACTIVITY:${normalizeKey(c.name)}`,
        category: 'CUSTOMER',
        riskType: 'CUSTOMER_INACTIVITY',
        title: `Customer Inactivity Warning: ${c.name} (${insight.daysSinceLastOrder}d quiet)`,
        description: `${c.name} has placed no orders for ${insight.daysSinceLastOrder} days despite ${insight.orderCount} historical order(s) totaling ${currency} ${Math.round(insight.totalSpend).toLocaleString()}.`,
        detectionMethod: 'RECENCY_THRESHOLD',
        impactRaw: clamp(50 + insight.totalSpend / 1200, 45, 84),
        likelihoodRaw: clamp(55 + (insight.daysSinceLastOrder - 45) * 0.6, 50, 88),
        evidenceRaw: 78,
        hasSufficientHistory: insight.orderCount >= 1,
        businessImpact: `Potential silent attrition of ${currency} ${Math.round(insight.totalSpend).toLocaleString()} historical account value.`,
        estimatedExposureAmount: insight.totalSpend,
        timePeriod: latestMonth,
        affectedEntityType: 'Customer',
        affectedEntityId: `Customer:${c.id}`,
        affectedEntityLabel: c.name,
        supportingRecords: [`customers/${c.id}`],
        recommendedAction: `Run proactive retention check-in with ${c.name} to confirm upcoming reorder demand.`,
        metricObserved: `DaysSinceLastOrder=${insight.daysSinceLastOrder}, Orders=${insight.orderCount}`,
      });
    }
  }

  if (metrics.customerInsights.length >= 2 && metrics.kpis.repeatCustomerRatePct < 50) {
    candidates.push({
      dedupKey: `CUSTOMER:LOW_RETENTION:workspace`,
      category: 'CUSTOMER',
      riskType: 'DECLINING_RETENTION',
      title: `Low Repeat Customer Retention (${metrics.kpis.repeatCustomerRatePct}%)`,
      description: `Only ${metrics.kpis.repeatCustomerRatePct}% of ${metrics.customerInsights.length} tracked customers have placed 2 or more orders.`,
      detectionMethod: 'COHORT_REPEAT_RATE',
      impactRaw: 66,
      likelihoodRaw: 65,
      evidenceRaw: 76,
      hasSufficientHistory: (dataset.sales || []).length >= 3,
      businessImpact: 'Heavy reliance on one-off customer acquisition increases CAC pressure.',
      timePeriod: latestMonth,
      affectedEntityType: 'Customer',
      supportingRecords: (dataset.customers || []).slice(0, 5).map((c) => `customers/${c.id}`),
      recommendedAction: 'Audit post-order fulfillment delays and launch structured 30-day reorder follow-up workflows.',
      metricObserved: `RepeatRate=${metrics.kpis.repeatCustomerRatePct}%`,
    });
  }

  // =========================================================================
  // 4. OPERATIONAL RISKS
  // =========================================================================
  // Supplier SLA & Delayed Purchase Orders
  for (const sup of metrics.supplierPerformance) {
    const supRec = (dataset.suppliers || []).find((s) => s.name === sup.name);
    const delayedPos = (dataset.purchaseOrders || []).filter(
      (po) => po.supplierName === sup.name && po.status === 'DELAYED',
    );
    if (sup.riskLevel === 'HIGH' || sup.riskLevel === 'MEDIUM' || delayedPos.length > 0) {
      candidates.push({
        dedupKey: `OPERATIONAL:SUPPLIER_DELAY:${normalizeKey(sup.name)}`,
        category: 'OPERATIONAL',
        riskType: 'SUPPLIER_DELIVERY_RISK',
        title: `Supplier Delivery Risk: ${sup.name} (${sup.onTimeRate}% on-time)`,
        description: `${sup.name} shows ${sup.onTimeRate}% on-time delivery, ${sup.missedDeliveries} missed deliveries, ${sup.avgLeadTimeDays}d avg lead time, and ${delayedPos.length} currently DELAYED purchase order(s).`,
        detectionMethod: 'SUPPLIER_SLA_AND_PO_STATUS',
        impactRaw: delayedPos.length > 0 || sup.onTimeRate < 80 ? 86 : 64,
        likelihoodRaw: clamp(100 - sup.onTimeRate + sup.missedDeliveries * 10, 48, 94),
        evidenceRaw: 88,
        hasSufficientHistory: true,
        businessImpact: `Replenishment bottleneck impacting downstream SKUs and active purchase orders (${delayedPos.map((p) => p.poNumber).join(', ') || 'historical SLAs'}).`,
        estimatedExposureAmount: delayedPos.reduce((a, b) => a + safeFinite(b.totalCost), 0) || undefined,
        timePeriod: latestMonth,
        affectedEntityType: 'Supplier',
        affectedEntityId: supRec ? `Supplier:${supRec.id}` : undefined,
        affectedEntityLabel: sup.name,
        supportingRecords: [
          ...(supRec ? [`suppliers/${supRec.id}`] : []),
          ...delayedPos.slice(0, 5).map((po) => `purchaseOrders/${po.id}`),
        ],
        recommendedAction: `Escalate delayed POs with ${sup.name} and qualify secondary backup supplier capacity.`,
        metricObserved: `OnTime=${sup.onTimeRate}%, Missed=${sup.missedDeliveries}, DelayedPOs=${delayedPos.length}`,
      });
    }
  }

  // Operations Task Delays & Bottlenecks
  for (const task of dataset.operationsTasks || []) {
    if (task.status === 'BLOCKED' || task.status === 'DELAYED' || (task.failureCount || 0) >= 2) {
      candidates.push({
        dedupKey: `OPERATIONAL:TASK_BOTTLENECK:${normalizeKey(task.processName)}`,
        category: 'OPERATIONAL',
        riskType: task.status === 'BLOCKED' ? 'PRODUCTION_BOTTLENECK' : 'TASK_DELAY_RISK',
        title: `Process ${task.status}: ${task.processName}`,
        description: `${task.department} process "${task.processName}" is ${task.status} (${task.cycleTimeHours || 0}h cycle time, ${task.failureCount || 0} recorded failures${task.costImpact ? `, ${currency} ${task.costImpact.toLocaleString()} cost impact` : ''}).`,
        detectionMethod: 'OPERATIONS_BOTTLENECK_MONITOR',
        impactRaw: task.status === 'BLOCKED' ? 84 : 66,
        likelihoodRaw: clamp(60 + (task.failureCount || 0) * 10, 55, 92),
        evidenceRaw: 84,
        hasSufficientHistory: true,
        businessImpact: `Operational slowdown in ${task.department}${task.costImpact ? ` (${currency} ${task.costImpact.toLocaleString()} impact)` : ''}.`,
        estimatedExposureAmount: task.costImpact || undefined,
        timePeriod: (task.dueDate || latestMonth).slice(0, 7),
        affectedEntityType: 'Process',
        affectedEntityId: `Process:${task.id}`,
        affectedEntityLabel: task.processName,
        supportingRecords: [`operationsTasks/${task.id}`],
        recommendedAction: `Unblock "${task.processName}" in ${task.department} and convert repetitive steps into guarded workflows.`,
        metricObserved: `Status=${task.status}, Cycle=${task.cycleTimeHours || 0}h, Failures=${task.failureCount || 0}`,
      });
    }
  }

  // Repeated Workflow Execution Failures (Module 06 integration)
  const failedExecs = (dataset.workflowExecutions || []).filter((ex) => ex.status === 'FAILED');
  if (failedExecs.length > 0) {
    const byWf = new Map<string, typeof failedExecs>();
    for (const ex of failedExecs) {
      const list = byWf.get(ex.workflowId) || [];
      list.push(ex);
      byWf.set(ex.workflowId, list);
    }
    for (const [wfId, runs] of byWf.entries()) {
      const wfName = runs[0]?.workflowName || wfId;
      candidates.push({
        dedupKey: `OPERATIONAL:WORKFLOW_FAILURE:${normalizeKey(wfId)}`,
        category: 'OPERATIONAL',
        riskType: 'REPEATED_WORKFLOW_FAILURES',
        title: `Workflow Failure Hotspot: ${wfName} (${runs.length} failed run${runs.length > 1 ? 's' : ''})`,
        description: `Autonomous workflow "${wfName}" recorded ${runs.length} failed execution(s). Latest error: ${runs[0]?.errorMessage || 'Step execution failure'}.`,
        detectionMethod: 'WORKFLOW_FAILURE_DETECTOR',
        impactRaw: runs.length >= 2 ? 82 : 64,
        likelihoodRaw: clamp(58 + runs.length * 14, 55, 95),
        evidenceRaw: 90,
        hasSufficientHistory: true,
        businessImpact: 'Automated operational handoffs paused or failing silently without manual intervention.',
        timePeriod: latestMonth,
        affectedEntityType: 'Process',
        affectedEntityLabel: wfName,
        supportingRecords: runs.slice(0, 8).map((r) => `workflowExecutions/${r.id}`),
        recommendedAction: `Inspect failed execution steps in Workflow Builder for "${wfName}" and verify error-handler fallback paths.`,
        metricObserved: `FailedRuns=${runs.length} (${wfName})`,
      });
    }
  }

  // Custom Risk Rules Evaluation (only evaluate metrics when underlying domain records exist)
  const metricValues: Record<string, number | undefined> = {
    grossMarginPct: metrics.kpis.totalRevenue > 0 ? metrics.kpis.grossMarginPct : undefined,
    operatingProfit:
      metrics.recordCounts.sales > 0 || metrics.recordCounts.expenses > 0
        ? metrics.kpis.operatingProfit
        : undefined,
    overdueReceivables:
      metrics.recordCounts.invoices > 0 ? metrics.kpis.overdueReceivables : undefined,
    lowStockCount: metrics.recordCounts.inventory > 0 ? metrics.lowStockItems.length : undefined,
    supplierMinOnTimeRate:
      metrics.supplierPerformance.length > 0
        ? Math.min(...metrics.supplierPerformance.map((s) => s.onTimeRate))
        : undefined,
    delayedTasksCount:
      metrics.recordCounts.operationsTasks > 0 ? metrics.operationsBottlenecks.length : undefined,
    failedWorkflowsCount:
      (dataset.workflowExecutions || []).length > 0 ? failedExecs.length : undefined,
    repeatCustomerRatePct:
      metrics.customerInsights.length > 0 && metrics.recordCounts.sales > 0
        ? metrics.kpis.repeatCustomerRatePct
        : undefined,
  };

  for (const rule of activeRules) {
    if (evaluatedRecordsCount === 0) continue;
    const val = metricValues[rule.metricKey];
    if (val === undefined) continue;
    const breached =
      rule.operator === 'gt'
        ? val > rule.thresholdValue
        : rule.operator === 'gte'
          ? val >= rule.thresholdValue
          : rule.operator === 'lt'
            ? val < rule.thresholdValue
            : val <= rule.thresholdValue;
    if (breached) {
      const ruleSeverityBase =
        rule.severity === 'CRITICAL' ? 86 : rule.severity === 'HIGH' ? 72 : rule.severity === 'MEDIUM' ? 50 : 30;
      candidates.push({
        dedupKey: `RULE:${rule.category}:${normalizeKey(rule.metricKey)}`,
        category: rule.category,
        riskType: `RULE_${rule.metricKey.toUpperCase()}`,
        title: `Rule Triggered: ${rule.name}`,
        description: `${rule.description} Observed ${rule.metricKey} = ${round2(val)} (rule: ${rule.operator} ${rule.thresholdValue}).`,
        detectionMethod: 'THRESHOLD_RULE',
        impactRaw: ruleSeverityBase,
        likelihoodRaw: 75,
        evidenceRaw: 85,
        hasSufficientHistory: true,
        businessImpact: `Configured workspace monitoring threshold breached on ${rule.metricKey}.`,
        timePeriod: latestMonth,
        supportingRecords: [`riskRules/${rule.id}`],
        recommendedAction: `Review ${rule.category.toLowerCase()} records driving ${rule.metricKey} and adjust operations or thresholds.`,
        metricObserved: `${rule.metricKey}=${round2(val)} (${rule.operator} ${rule.thresholdValue})`,
      });
    }
  }

  // =========================================================================
  // 5. DEDUPLICATION & ALERT SYNTHESIS
  // =========================================================================
  const existingByDedup = new Map<string, RiskAlert>();
  for (const ex of dataset.riskAlerts || []) {
    if (ex.dedupKey && !existingByDedup.has(ex.dedupKey)) {
      existingByDedup.set(ex.dedupKey, ex);
    }
  }

  const dedupMap = new Map<
    string,
    {
      primary: CandidateAlert;
      occurrences: number;
      mergedRecords: Set<string>;
      methods: Set<string>;
    }
  >();

  for (const cand of candidates) {
    const existingGroup = dedupMap.get(cand.dedupKey);
    if (!existingGroup) {
      dedupMap.set(cand.dedupKey, {
        primary: cand,
        occurrences: 1,
        mergedRecords: new Set(cand.supportingRecords),
        methods: new Set([cand.detectionMethod]),
      });
    } else {
      existingGroup.occurrences += 1;
      for (const r of cand.supportingRecords) existingGroup.mergedRecords.add(r);
      existingGroup.methods.add(cand.detectionMethod);
      if (cand.impactRaw > existingGroup.primary.impactRaw) {
        existingGroup.primary = cand;
      }
    }

    // Record granular immutable RiskEvent for every candidate trigger
    const scored = buildScore(
      cand.impactRaw,
      cand.likelihoodRaw,
      cand.evidenceRaw,
      dataQualityScore,
      cand.hasSufficientHistory,
    );
    events.push({
      id: makeId('revt'),
      workspaceId: ctx.workspaceId,
      ownerId: ctx.ownerId,
      authorizedUids: ctx.authorizedUids,
      assessmentId,
      dedupKey: cand.dedupKey,
      category: cand.category,
      riskType: cand.riskType,
      title: cand.title.slice(0, 200),
      severity: scored.severity,
      detectionMethod: cand.detectionMethod.slice(0, 120),
      riskScore: scored.riskScore,
      timePeriod: cand.timePeriod.slice(0, 64),
      metricObserved: cand.metricObserved.slice(0, 200),
      supportingRecords: Array.from(new Set(cand.supportingRecords)).slice(0, 30),
      isSyntheticDemo,
    });
  }

  const alerts: RiskAlert[] = [];
  const newAlerts: RiskAlert[] = [];
  const updatedAlerts: RiskAlert[] = [];
  const historyEntries: RiskHistoryEntry[] = [];
  const twinImpacts: Record<string, TwinRiskImpactReport> = {};

  for (const [dedupKey, group] of dedupMap.entries()) {
    const c = group.primary;
    const scored = buildScore(
      c.impactRaw,
      c.likelihoodRaw,
      c.evidenceRaw,
      dataQualityScore,
      c.hasSufficientHistory,
    );
    const priorAlert = existingByDedup.get(dedupKey);
    const alertId = priorAlert ? priorAlert.id : makeId('ralert');
    const mergedSupporting = Array.from(
      new Set([...(priorAlert?.supportingRecords || []), ...group.mergedRecords]),
    ).slice(0, 30);

    const status = priorAlert
      ? priorAlert.status
      : scored.riskScore < 50 && c.hasSufficientHistory
        ? 'EMERGING'
        : 'OPEN';

    const alertObj: RiskAlert = {
      id: alertId,
      workspaceId: ctx.workspaceId,
      ownerId: ctx.ownerId,
      authorizedUids: ctx.authorizedUids,
      dedupKey,
      modelVersion: RISK_MODEL_VERSION,
      category: c.category,
      riskType: c.riskType,
      title: c.title.slice(0, 200),
      description: c.description.slice(0, 3000),
      severity: scored.severity,
      status,
      riskScore: scored.riskScore,
      likelihoodAssessment: scored.likelihoodAssessment,
      likelihoodNote: scored.likelihoodNote,
      businessImpact: c.businessImpact.slice(0, 600),
      ...(c.estimatedExposureAmount !== undefined ? { estimatedExposureAmount: round2(c.estimatedExposureAmount) } : {}),
      evidenceStrength: scored.evidenceStrength,
      dataQualityScore,
      timePeriod: c.timePeriod.slice(0, 64),
      occurrenceCount: (priorAlert?.occurrenceCount || 0) + group.occurrences,
      ...(c.affectedEntityType ? { affectedEntityType: c.affectedEntityType } : {}),
      ...(c.affectedEntityId ? { affectedEntityId: c.affectedEntityId } : {}),
      ...(c.affectedEntityLabel ? { affectedEntityLabel: c.affectedEntityLabel.slice(0, 160) } : {}),
      supportingRecords: mergedSupporting,
      recommendedAction: c.recommendedAction.slice(0, 1000),
      scoreBreakdown: scored.scoreBreakdown,
      ...(priorAlert?.assignedTo ? { assignedTo: priorAlert.assignedTo } : {}),
      ...(priorAlert?.resolutionNote ? { resolutionNote: priorAlert.resolutionNote } : {}),
      isSyntheticDemo,
    };

    alerts.push(alertObj);
    if (priorAlert) {
      updatedAlerts.push(alertObj);
      historyEntries.push({
        id: makeId('rhist'),
        workspaceId: ctx.workspaceId,
        ownerId: ctx.ownerId,
        authorizedUids: ctx.authorizedUids,
        alertId,
        alertTitle: alertObj.title,
        eventType: 'DEDUP_GROUPED',
        actorUid: ctx.uid,
        actorLabel: 'Predictive Risk Engine',
        previousStatus: priorAlert.status,
        newStatus: alertObj.status,
        comment: `Grouped ${group.occurrences} recurring detection(s) under dedupKey ${dedupKey} (score ${alertObj.riskScore}).`,
      });
    } else {
      newAlerts.push(alertObj);
      historyEntries.push({
        id: makeId('rhist'),
        workspaceId: ctx.workspaceId,
        ownerId: ctx.ownerId,
        authorizedUids: ctx.authorizedUids,
        alertId,
        alertTitle: alertObj.title,
        eventType: 'DETECTED',
        actorUid: ctx.uid,
        actorLabel: 'Predictive Risk Engine',
        newStatus: alertObj.status,
        comment: `Initial detection via ${Array.from(group.methods).join(' + ')} (score ${alertObj.riskScore}, severity ${alertObj.severity}).`,
      });
    }

    twinImpacts[alertId] = analyzeRiskImpactWithTwin(dataset, alertObj, twinGraph);
  }

  alerts.sort((a, b) => b.riskScore - a.riskScore);

  const avgCategoryScore = (cat: RiskCategory): number => {
    const items = alerts.filter((a) => a.category === cat && a.status !== 'RESOLVED');
    if (items.length === 0) return 0;
    const peak = Math.max(...items.map((i) => i.riskScore));
    const avg = computeMean(items.map((i) => i.riskScore));
    return clamp(Math.round(0.65 * peak + 0.35 * avg), 0, 100);
  };

  const financialScore = avgCategoryScore('FINANCIAL');
  const inventoryScore = avgCategoryScore('INVENTORY');
  const customerScore = avgCategoryScore('CUSTOMER');
  const operationalScore = avgCategoryScore('OPERATIONAL');
  const overallScore = clamp(
    Math.round(0.3 * financialScore + 0.25 * inventoryScore + 0.2 * customerScore + 0.25 * operationalScore),
    0,
    100,
  );

  const activeAlerts = alerts.filter((a) => a.status !== 'RESOLVED');
  const criticalCount = activeAlerts.filter((a) => a.severity === 'CRITICAL').length;
  const highCount = activeAlerts.filter((a) => a.severity === 'HIGH').length;
  const mediumCount = activeAlerts.filter((a) => a.severity === 'MEDIUM').length;
  const lowCount = activeAlerts.filter((a) => a.severity === 'LOW').length;

  const summary =
    evaluatedRecordsCount === 0
      ? 'Workspace has zero operational records. No fabricated risks emitted; import business data or open the clearly labeled Synthetic Stress-Test Demo.'
      : `Evaluated ${evaluatedRecordsCount} workspace record(s) with ${dataQualityScore}% data completeness. Identified ${alerts.length} deduplicated risk alert(s) (${criticalCount} Critical, ${highCount} High, ${mediumCount} Medium, ${lowCount} Low).${missingDomains.length > 0 ? ` Missing domains: ${missingDomains.join(', ')}.` : ''}`;

  const assessment: RiskAssessment = {
    id: assessmentId,
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    modelVersion: RISK_MODEL_VERSION,
    overallScore,
    financialScore,
    inventoryScore,
    customerScore,
    operationalScore,
    dataQualityScore,
    evaluatedRecordsCount,
    alertCount: alerts.length,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    missingDomains,
    summary: summary.slice(0, 2000),
    isSyntheticDemo,
    triggeredBy: ctx.uid,
  };

  // Historical Risk Trend Chart Series across monthly periods
  const monthlyRiskSeries = monthly.map((m, idx) => {
    const finSignals = events.filter(
      (e) => e.timePeriod === m.month && (e.category === 'FINANCIAL' || e.category === 'CUSTOMER'),
    ).length;
    const opsSignals = events.filter(
      (e) => e.timePeriod === m.month && (e.category === 'INVENTORY' || e.category === 'OPERATIONAL'),
    ).length;
    const profitStress = m.operatingProfit < 0 ? 35 : m.revenue > 0 && m.operatingProfit / m.revenue < 0.08 ? 18 : 5;
    const expRatio = m.revenue > 0 ? Math.min(40, (m.expenses / m.revenue) * 35) : 15;
    const signalBoost = (finSignals + opsSignals) * 10;
    const compositeIndex = clamp(
      Math.round(profitStress + expRatio + signalBoost + (idx === monthly.length - 1 ? overallScore * 0.25 : 0)),
      0,
      100,
    );
    return {
      period: m.month,
      financialSignalCount: finSignals,
      operationalSignalCount: opsSignals,
      compositeIndex,
    };
  });

  const predictions = runRiskPredictions(dataset, 3, isSyntheticDemo);

  return {
    assessment,
    model,
    events,
    alerts,
    newAlerts,
    updatedAlerts,
    historyEntries,
    defaultRules,
    twinImpacts,
    predictions,
    dataQualityIssues,
    monthlyRiskSeries,
  };
}

// --- Synthetic Stress-Test Demo Dataset (Explicitly Labeled) ---

export function buildSyntheticRiskDemoScenario(ctx: RiskActorContext): {
  isSyntheticDemo: true;
  disclaimer: string;
  syntheticDataset: WorkspaceDataset;
  evaluation: RiskEvaluationResult;
} {
  const base = {
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
  };

  const syntheticDataset: WorkspaceDataset = {
    profile: {
      ...base,
      id: 'synth_profile',
      businessName: 'SYNTHETIC STRESS-TEST SCENARIO (NOT REAL COMPANY DATA)',
      industry: 'Manufacturing',
      currency: 'USD',
      reportingPeriod: 'Monthly',
      operationalLocations: ['Chicago Plant', 'Newark Hub'],
    },
    suppliers: [
      {
        ...base,
        id: 'synth_sup_1',
        name: 'Vanguard Alloys (Synthetic)',
        category: 'Raw Metals',
        avgLeadTimeDays: 19,
        onTimeRate: 68,
        missedDeliveries: 4,
        region: 'Midwest',
      },
    ],
    products: [
      {
        ...base,
        id: 'synth_prod_1',
        sku: 'SYN-VLV-400',
        name: 'Precision Valve 400 (Synthetic)',
        category: 'Valves',
        unitPrice: 280,
        unitCost: 175,
        supplierId: 'synth_sup_1',
      },
      {
        ...base,
        id: 'synth_prod_2',
        sku: 'SYN-HSG-900',
        name: 'Cast Housing 900 (Synthetic)',
        category: 'Housings',
        unitPrice: 410,
        unitCost: 260,
        supplierId: 'synth_sup_1',
      },
    ],
    customers: [
      {
        ...base,
        id: 'synth_cust_1',
        name: 'Northstar Industrial (Synthetic)',
        segment: 'Enterprise',
        region: 'Midwest',
        feedbackSentiment: 'Negative',
        feedbackNote: 'Repeated shipment delays on SYN-VLV-400 orders; evaluating backup vendor.',
      },
      {
        ...base,
        id: 'synth_cust_2',
        name: 'BlueRidge Assembly (Synthetic)',
        segment: 'Mid-Market',
        region: 'East',
        feedbackSentiment: 'Neutral',
      },
    ],
    inventory: [
      {
        ...base,
        id: 'synth_inv_1',
        productId: 'synth_prod_1',
        sku: 'SYN-VLV-400',
        productName: 'Precision Valve 400 (Synthetic)',
        warehouse: 'Chicago Plant',
        quantityOnHand: 22,
        reorderThreshold: 90,
        unitCost: 175,
        daysInStock: 12,
      },
      {
        ...base,
        id: 'synth_inv_2',
        productId: 'synth_prod_2',
        sku: 'SYN-HSG-900',
        productName: 'Cast Housing 900 (Synthetic)',
        warehouse: 'Newark Hub',
        quantityOnHand: 280,
        reorderThreshold: 50,
        unitCost: 260,
        daysInStock: 115,
      },
    ],
    inventoryMovements: [
      { ...base, id: 'synth_mov_1', sku: 'SYN-VLV-400', date: '2026-08-15', type: 'OUTBOUND', quantity: 40, warehouse: 'Chicago Plant' },
      { ...base, id: 'synth_mov_2', sku: 'SYN-VLV-400', date: '2026-09-12', type: 'OUTBOUND', quantity: 44, warehouse: 'Chicago Plant' },
      { ...base, id: 'synth_mov_3', sku: 'SYN-VLV-400', date: '2026-10-18', type: 'OUTBOUND', quantity: 42, warehouse: 'Chicago Plant' },
      { ...base, id: 'synth_mov_4', sku: 'SYN-VLV-400', date: '2026-11-11', type: 'ADJUSTMENT', quantity: 145, warehouse: 'Chicago Plant', reference: 'Damaged batch write-off' },
    ],
    purchaseOrders: [
      {
        ...base,
        id: 'synth_po_1',
        poNumber: 'SYN-PO-8801',
        supplierId: 'synth_sup_1',
        supplierName: 'Vanguard Alloys (Synthetic)',
        sku: 'SYN-VLV-400',
        quantity: 220,
        totalCost: 38500,
        orderDate: '2026-10-25',
        expectedDate: '2026-11-08',
        status: 'DELAYED',
      },
    ],
    sales: [
      { ...base, id: 'synth_s1', date: '2026-07-14', productId: 'synth_prod_1', productName: 'Precision Valve 400 (Synthetic)', customerId: 'synth_cust_1', customerName: 'Northstar Industrial (Synthetic)', region: 'Midwest', quantity: 110, netRevenue: 30800, cogs: 19250, paymentStatus: 'PAID' },
      { ...base, id: 'synth_s2', date: '2026-08-16', productId: 'synth_prod_1', productName: 'Precision Valve 400 (Synthetic)', customerId: 'synth_cust_1', customerName: 'Northstar Industrial (Synthetic)', region: 'Midwest', quantity: 105, netRevenue: 29400, cogs: 18375, paymentStatus: 'PAID' },
      { ...base, id: 'synth_s3', date: '2026-09-18', productId: 'synth_prod_1', productName: 'Precision Valve 400 (Synthetic)', customerId: 'synth_cust_2', customerName: 'BlueRidge Assembly (Synthetic)', region: 'East', quantity: 92, netRevenue: 25760, cogs: 16100, paymentStatus: 'PAID' },
      { ...base, id: 'synth_s4', date: '2026-10-20', productId: 'synth_prod_1', productName: 'Precision Valve 400 (Synthetic)', customerId: 'synth_cust_1', customerName: 'Northstar Industrial (Synthetic)', region: 'Midwest', quantity: 78, netRevenue: 21840, cogs: 14500, paymentStatus: 'PAID' },
      { ...base, id: 'synth_s5', date: '2026-11-19', productId: 'synth_prod_1', productName: 'Precision Valve 400 (Synthetic)', customerId: 'synth_cust_1', customerName: 'Northstar Industrial (Synthetic)', region: 'Midwest', quantity: 55, netRevenue: 15400, cogs: 11800, paymentStatus: 'PENDING' },
    ],
    expenses: [
      { ...base, id: 'synth_e1', date: '2026-07-28', category: 'Freight & Logistics', vendor: 'Standard Haul', amount: 3400, isCashPaid: true, location: 'Chicago Plant' },
      { ...base, id: 'synth_e2', date: '2026-08-28', category: 'Freight & Logistics', vendor: 'Standard Haul', amount: 3600, isCashPaid: true, location: 'Chicago Plant' },
      { ...base, id: 'synth_e3', date: '2026-09-28', category: 'Freight & Logistics', vendor: 'Standard Haul', amount: 3500, isCashPaid: true, location: 'Chicago Plant' },
      { ...base, id: 'synth_e4', date: '2026-10-28', category: 'Freight & Logistics', vendor: 'Standard Haul', amount: 3900, isCashPaid: true, location: 'Chicago Plant' },
      { ...base, id: 'synth_e5', date: '2026-11-22', category: 'Freight & Logistics', vendor: 'Apex Air Expedite', amount: 21500, isCashPaid: true, location: 'Chicago Plant', notes: 'Emergency air freight due to supplier alloy delay' },
    ],
    invoices: [
      {
        ...base,
        id: 'synth_inv_ar1',
        invoiceNumber: 'SYN-AR-402',
        type: 'RECEIVABLE',
        counterparty: 'Northstar Industrial (Synthetic)',
        dueDate: '2026-10-30',
        amount: 34200,
        paidAmount: 0,
        status: 'OVERDUE',
      },
    ],
    operationsTasks: [
      {
        ...base,
        id: 'synth_ops_1',
        processName: 'CNC Machining Line B',
        department: 'Production',
        assignee: 'Ops Lead',
        dueDate: '2026-11-25',
        cycleTimeHours: 38,
        costImpact: 9200,
        failureCount: 3,
        isRepetitive: true,
        status: 'BLOCKED',
      },
    ],
    imports: [],
    scenarios: [],
    forecasts: [],
    insights: [],
    agentRuns: [],
    recommendations: [],
    auditLogs: [],
    businessRelationships: [],
    workflowExecutions: [
      {
        ...base,
        id: 'synth_wfex_1',
        workflowId: 'synth_wf_replenish',
        workflowName: 'Auto-Replenishment PO Sync (Synthetic)',
        workflowVersion: 1,
        mode: 'LIVE',
        status: 'FAILED',
        idempotencyKey: 'synth_k1',
        triggerPayload: {},
        currentNodeIds: [],
        completedNodeIds: [],
        skippedNodeIds: [],
        contextData: {},
        errorMessage: 'Supplier API timeout on Vanguard Alloys SKU mapping',
        totalDurationMs: 1200,
        startedBy: ctx.uid,
      },
      {
        ...base,
        id: 'synth_wfex_2',
        workflowId: 'synth_wf_replenish',
        workflowName: 'Auto-Replenishment PO Sync (Synthetic)',
        workflowVersion: 1,
        mode: 'LIVE',
        status: 'FAILED',
        idempotencyKey: 'synth_k2',
        triggerPayload: {},
        currentNodeIds: [],
        completedNodeIds: [],
        skippedNodeIds: [],
        contextData: {},
        errorMessage: 'Supplier API timeout on Vanguard Alloys SKU mapping',
        totalDurationMs: 1180,
        startedBy: ctx.uid,
      },
    ],
  };

  const evaluation = evaluateWorkspaceRisks(ctx, syntheticDataset, { isSyntheticDemo: true });

  return {
    isSyntheticDemo: true,
    disclaimer:
      'SYNTHETIC STRESS-TEST DEMO — All figures and risk alerts above are generated from an isolated simulation scenario to demonstrate risk detection, Digital Twin cascading impact, and forecast uncertainty. They do NOT represent actual company performance.',
    syntheticDataset,
    evaluation,
  };
}
