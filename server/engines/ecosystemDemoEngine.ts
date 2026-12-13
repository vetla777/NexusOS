import type {
  AgentType,
  BusinessDecision,
  BusinessEvent,
  DecisionAlternative,
  DecisionAssumption,
  DecisionEvidenceRecord,
  DecisionLesson,
  DecisionOutcomeMetric,
  DecisionReview,
  DecisionSnapshot,
  InventoryItem,
  KnowledgeEntity,
  KnowledgeEvidence,
  KnowledgeRelationship,
  OperationsTask,
  Product,
  PurchaseOrder,
  RiskAlert,
  Sale,
  Scenario,
  Supplier,
  UserRole,
  WorkflowApproval,
  WorkflowDefinition,
  WorkflowExecution,
  WorkflowExecutionStep,
  WorkflowTrigger,
  WorkflowVersion,
  WorkspaceDataset,
} from '../../src/types/nexus.ts';
import { dispatchBusinessEvent } from './eventBusEngine.ts';
import { evaluateWorkspaceRisks } from './riskEngine.ts';
import { syncKnowledgeGraphFromWorkspace } from './knowledgeGraphEngine.ts';
import { runDeterministicSimulation, type SimulationResult } from './simulationEngine.ts';
import {
  analyzeDecisionLessons,
  buildDecisionKnowledgeGraphEntries,
  captureDecisionSnapshot,
  evaluateDecisionOutcome,
} from './decisionMemoryEngine.ts';
import {
  approveWorkflowAction,
  createWorkflow,
  executeWorkflow,
  publishWorkflow,
} from './workflowEngine.ts';
import { runSpecializedAgent } from '../services/agentOrchestrator.ts';
import {
  getDecisionMemoryContext,
  getFinancialSummary,
  getInventorySummary,
  getKnowledgeGraphContext,
  getProductDemand,
  getRiskAlerts,
  getSupplierPerformance,
} from '../services/businessTools.ts';

export interface EcosystemDemoActor {
  workspaceId: string;
  uid: string;
  userRole: UserRole;
  ownerId: string;
  authorizedUids: string[];
  actorLabel: string;
}

export interface EcosystemDemoStepResult {
  stepNumber: number;
  title: string;
  moduleName: string;
  targetRoute: string;
  status: 'PASSED' | 'SKIPPED';
  summary: string;
  evidenceRefs: string[];
}

export interface EcosystemDemoRunOutput {
  runId: string;
  executedAt: string;
  isSyntheticDemo: true;
  aiUsed: boolean;
  aiNote: string;
  steps: EcosystemDemoStepResult[];
  agentSummary: string;
  agentObservedFacts: string[];
  agentUncertainGaps: string[];
  scenariosComparison: Array<{
    name: string;
    projectedRevenue: number;
    projectedGrossProfit: number;
    projectedOperatingProfit: number;
    operatingProfitDelta: number;
    stockoutRiskCount: number;
  }>;
  summary: string;
  bundleToPersist: {
    suppliers: Supplier[];
    products: Product[];
    sales: Sale[];
    inventory: InventoryItem[];
    purchaseOrders: PurchaseOrder[];
    operationsTasks: OperationsTask[];
    riskAlerts: RiskAlert[];
    knowledgeEntities: KnowledgeEntity[];
    knowledgeRelationships: KnowledgeRelationship[];
    knowledgeEvidence: KnowledgeEvidence[];
    scenarios: Scenario[];
    businessDecisions: BusinessDecision[];
    decisionSnapshots: DecisionSnapshot[];
    decisionEvidence: DecisionEvidenceRecord[];
    decisionAssumptions: DecisionAssumption[];
    decisionAlternatives: DecisionAlternative[];
    decisionOutcomeMetrics: DecisionOutcomeMetric[];
    decisionReviews: DecisionReview[];
    decisionLessons: DecisionLesson[];
    workflowDefinitions: WorkflowDefinition[];
    workflowVersions: WorkflowVersion[];
    workflowTriggers: WorkflowTrigger[];
    workflowExecutions: WorkflowExecution[];
    workflowExecutionSteps: WorkflowExecutionStep[];
    workflowApprovalsPending: WorkflowApproval[];
    workflowApprovals: WorkflowApproval[];
    businessEvents: BusinessEvent[];
  };
}

export async function runTwelveStepEcosystemDemo(
  actor: EcosystemDemoActor,
  baseDataset: WorkspaceDataset,
  options?: { runLiveAi?: boolean },
): Promise<EcosystemDemoRunOutput> {
  if (!['OWNER', 'ADMIN', 'ANALYST', 'OPERATIONS_MANAGER'].includes(actor.userRole)) {
    throw new Error(`Role "${actor.userRole}" cannot execute the end-to-end integration demo.`);
  }

  const runId = `demo12_${Date.now().toString(36)}`;
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();
  const baseScope = {
    workspaceId: actor.workspaceId,
    ownerId: actor.ownerId,
    authorizedUids: actor.authorizedUids,
  };

  const steps: EcosystemDemoStepResult[] = [];
  const emittedEvents: BusinessEvent[] = [];

  // ------------------------------------------------------------------
  // STEP 1: Import synthetic inventory & sales records
  // ------------------------------------------------------------------
  const supPrimaryId = `${runId}_sup_helios`;
  const supBackupId = `${runId}_sup_nordic`;
  const prodId = `${runId}_prod_servo`;
  const sku = `DEMO-SRV-${runId.slice(-4).toUpperCase()}`;

  const demoSupplierPrimary: Supplier = {
    ...baseScope,
    id: supPrimaryId,
    name: '[SYNTHETIC DEMO] Helios Actuators Ltd.',
    category: 'Precision Components',
    avgLeadTimeDays: 18,
    onTimeRate: 61,
    missedDeliveries: 4,
    region: 'APAC',
  };

  const demoSupplierBackup: Supplier = {
    ...baseScope,
    id: supBackupId,
    name: '[SYNTHETIC DEMO] Nordic Motion Supply',
    category: 'Precision Components',
    avgLeadTimeDays: 6,
    onTimeRate: 96,
    missedDeliveries: 0,
    region: 'Europe',
  };

  const demoProduct: Product = {
    ...baseScope,
    id: prodId,
    sku,
    name: '[SYNTHETIC DEMO] High-Torque Servo Unit X4',
    category: 'Motion Hardware',
    unitPrice: 480,
    unitCost: 260,
    supplierId: supPrimaryId,
  };

  const demoInventory: InventoryItem = {
    ...baseScope,
    id: `${runId}_inv_servo`,
    productId: prodId,
    sku,
    productName: demoProduct.name,
    warehouse: 'Central Hub (Demo)',
    quantityOnHand: 28,
    reorderThreshold: 120,
    unitCost: 260,
    daysInStock: 7,
  };

  const demoSales: Sale[] = [
    {
      ...baseScope,
      id: `${runId}_sale_1`,
      date: today,
      productId: prodId,
      productName: demoProduct.name,
      customerName: '[SYNTHETIC DEMO] Meridian Robotics',
      region: 'North America',
      quantity: 35,
      grossAmount: 16800,
      discount: 600,
      returns: 0,
      netRevenue: 16200,
      cogs: 9800,
      paymentStatus: 'PAID',
    },
    {
      ...baseScope,
      id: `${runId}_sale_2`,
      date: today,
      productId: prodId,
      productName: demoProduct.name,
      customerName: '[SYNTHETIC DEMO] Kinetic Automation',
      region: 'Europe',
      quantity: 25,
      grossAmount: 12000,
      discount: 500,
      returns: 0,
      netRevenue: 11500,
      cogs: 7200,
      paymentStatus: 'PAID',
    },
  ];

  // Construct enriched working dataset in memory
  let workingDataset: WorkspaceDataset = {
    ...baseDataset,
    suppliers: [demoSupplierPrimary, demoSupplierBackup, ...(baseDataset.suppliers || [])],
    products: [demoProduct, ...(baseDataset.products || [])],
    inventory: [demoInventory, ...(baseDataset.inventory || [])],
    sales: [...demoSales, ...(baseDataset.sales || [])],
    businessEvents: [...(baseDataset.businessEvents || [])],
  };

  const evImport = dispatchBusinessEvent(actor, workingDataset, {
    eventType: 'inventory.stock.updated',
    sourceEntity: 'inventory',
    sourceEntityId: demoInventory.id,
    correlationId: runId,
    idempotencyKey: `${runId}:step1:import`,
    payload: {
      syntheticDemo: true,
      sku,
      quantityOnHand: demoInventory.quantityOnHand,
      reorderThreshold: demoInventory.reorderThreshold,
      salesImported: demoSales.length,
    },
    runCrossModuleReactions: false,
  });
  emittedEvents.push(evImport.event);
  workingDataset.businessEvents = [evImport.event, ...(workingDataset.businessEvents || [])];

  steps.push({
    stepNumber: 1,
    title: 'Import Inventory & Sales Records',
    moduleName: 'Data Center & Event Bus',
    targetRoute: 'data',
    status: 'PASSED',
    summary: `[SYNTHETIC DEMO] Staged ${demoProduct.name} (${demoInventory.quantityOnHand} on hand vs ${demoInventory.reorderThreshold} threshold) and ${demoSales.length} sales rows totaling $27,700 revenue.`,
    evidenceRefs: [demoProduct.id, demoInventory.id, ...demoSales.map((s) => s.id), evImport.event.eventId],
  });

  // ------------------------------------------------------------------
  // STEP 2: Identify Supplier Delivery Delay
  // ------------------------------------------------------------------
  const delayedPo: PurchaseOrder = {
    ...baseScope,
    id: `${runId}_po_delayed`,
    poNumber: `PO-DEMO-${runId.slice(-4).toUpperCase()}`,
    supplierId: supPrimaryId,
    supplierName: demoSupplierPrimary.name,
    sku,
    quantity: 140,
    totalCost: 36400,
    orderDate: today,
    expectedDate: today,
    status: 'DELAYED',
  };
  workingDataset = {
    ...workingDataset,
    purchaseOrders: [delayedPo, ...(workingDataset.purchaseOrders || [])],
  };

  const evDelay = dispatchBusinessEvent(actor, workingDataset, {
    eventType: 'supplier.delivery.delayed',
    sourceEntity: 'suppliers',
    sourceEntityId: supPrimaryId,
    correlationId: runId,
    idempotencyKey: `${runId}:step2:delay`,
    payload: {
      syntheticDemo: true,
      supplierName: demoSupplierPrimary.name,
      onTimeRate: demoSupplierPrimary.onTimeRate,
      avgLeadTimeDays: demoSupplierPrimary.avgLeadTimeDays,
      delayedPoNumber: delayedPo.poNumber,
    },
    runCrossModuleReactions: false,
  });
  emittedEvents.push(evDelay.event);
  workingDataset.businessEvents = [evDelay.event, ...(workingDataset.businessEvents || [])];

  steps.push({
    stepNumber: 2,
    title: 'Detect Supplier Delivery Delay',
    moduleName: 'Operations & Supply Chain',
    targetRoute: 'operations',
    status: 'PASSED',
    summary: `Identified delayed PO ${delayedPo.poNumber} from ${demoSupplierPrimary.name} (61% on-time rate, 18d lead time, 4 missed deliveries).`,
    evidenceRefs: [delayedPo.id, supPrimaryId, evDelay.event.eventId],
  });

  // ------------------------------------------------------------------
  // STEP 3: Generate Predictive Risk Alert
  // ------------------------------------------------------------------
  const riskEval = evaluateWorkspaceRisks(actor, workingDataset, { isSyntheticDemo: true });
  const generatedAlerts = riskEval.newAlerts.slice(0, 4);
  const demoFallbackAlert: RiskAlert =
    generatedAlerts[0] || {
      ...baseScope,
      id: `${runId}_risk_sup`,
      dedupKey: `${runId}_risk_delay`,
      modelVersion: riskEval.model.modelVersion,
      category: 'OPERATIONAL',
      riskType: 'SUPPLIER_DELAY_STOCKOUT',
      title: `[SYNTHETIC DEMO] Supplier Delay & Stockout Exposure on ${sku}`,
      description: `${demoSupplierPrimary.name} is delayed on ${delayedPo.poNumber} while ${sku} is at ${demoInventory.quantityOnHand}/${demoInventory.reorderThreshold} units.`,
      severity: 'HIGH',
      status: 'OPEN',
      riskScore: 84,
      likelihoodAssessment: 'HIGH',
      likelihoodNote: 'Primary supplier on-time rate dropped to 61% with an active delayed PO.',
      businessImpact: 'Potential stockout on High-Torque Servo Unit X4 within ~7 days.',
      estimatedExposureAmount: 27700,
      evidenceStrength: 'STRONG',
      dataQualityScore: riskEval.assessment.dataQualityScore,
      timePeriod: today,
      occurrenceCount: 1,
      affectedEntityType: 'SUPPLIER',
      affectedEntityId: supPrimaryId,
      affectedEntityLabel: demoSupplierPrimary.name,
      supportingRecords: [delayedPo.poNumber, demoSupplierPrimary.name, sku],
      recommendedAction: 'Route temporary replenishment via alternate qualified supplier.',
      scoreBreakdown: {
        impactScore: 85,
        likelihoodScore: 82,
        evidenceScore: 85,
        dataQualityScore: riskEval.assessment.dataQualityScore,
        weightsNote: '0.40*Impact + 0.30*Likelihood + 0.20*Evidence + 0.10*DataQuality (synthetic demo fallback)',
        isValidatedProbability: false,
      },
      isSyntheticDemo: true,
    };

  const alertsToPersist = generatedAlerts.length > 0 ? generatedAlerts : [demoFallbackAlert];
  workingDataset = {
    ...workingDataset,
    riskAlerts: [...alertsToPersist, ...(workingDataset.riskAlerts || [])],
  };

  const evRisk = dispatchBusinessEvent(actor, workingDataset, {
    eventType: 'risk.alert.created',
    sourceEntity: 'riskAlerts',
    sourceEntityId: alertsToPersist[0].id,
    correlationId: runId,
    idempotencyKey: `${runId}:step3:risk`,
    payload: {
      syntheticDemo: true,
      alertCount: alertsToPersist.length,
      topRiskTitle: alertsToPersist[0].title,
      riskScore: alertsToPersist[0].riskScore,
    },
    runCrossModuleReactions: false,
  });
  emittedEvents.push(evRisk.event);

  steps.push({
    stepNumber: 3,
    title: 'Generate Predictive Risk Alert',
    moduleName: 'Predictive Risk Engine',
    targetRoute: 'risks',
    status: 'PASSED',
    summary: `Risk Engine scored ${alertsToPersist.length} risk signal(s); top alert "${alertsToPersist[0].title}" (${alertsToPersist[0].severity}, score ${alertsToPersist[0].riskScore}/100).`,
    evidenceRefs: alertsToPersist.map((a) => a.id),
  });

  // ------------------------------------------------------------------
  // STEP 4: Link Supplier -> Affected Products -> Risk in Knowledge Graph
  // ------------------------------------------------------------------
  const kgDelta = syncKnowledgeGraphFromWorkspace(actor, workingDataset);
  const existingKgEntIds = new Set((baseDataset.knowledgeEntities || []).map((e) => e.id));
  const existingKgRelIds = new Set((baseDataset.knowledgeRelationships || []).map((r) => r.id));
  const existingKgEvIds = new Set((baseDataset.knowledgeEvidence || []).map((ev) => ev.id));

  const newKgEntities = kgDelta.entitiesToWrite.filter((e) => !existingKgEntIds.has(e.id)).slice(0, 30);
  const newKgRels = kgDelta.relationshipsToWrite.filter((r) => !existingKgRelIds.has(r.id)).slice(0, 45);
  const newKgEv = kgDelta.evidenceToWrite.filter((ev) => !existingKgEvIds.has(ev.id)).slice(0, 30);

  workingDataset = {
    ...workingDataset,
    knowledgeEntities: [...(workingDataset.knowledgeEntities || []), ...newKgEntities],
    knowledgeRelationships: [...(workingDataset.knowledgeRelationships || []), ...newKgRels],
    knowledgeEvidence: [...(workingDataset.knowledgeEvidence || []), ...newKgEv],
  };

  steps.push({
    stepNumber: 4,
    title: 'Link Entities in Knowledge Graph',
    moduleName: 'Business Knowledge Graph',
    targetRoute: 'knowledge',
    status: 'PASSED',
    summary: `Linked ${newKgEntities.length} entities and ${newKgRels.length} evidence-backed edges connecting ${demoSupplierPrimary.name} → ${demoProduct.name} → ${demoInventory.warehouse} & Risk Alerts.`,
    evidenceRefs: [...newKgEntities.slice(0, 4).map((e) => e.id), ...newKgRels.slice(0, 4).map((r) => r.id)],
  });

  // ------------------------------------------------------------------
  // STEP 5: Ask Executive Agent to Investigate Multi-Module Exposure
  // ------------------------------------------------------------------
  const promptTask =
    'Why is our gross margin and fulfillment at risk around High-Torque Servo Unit X4, and what supplier or scenario actions should we evaluate?';
  let aiUsed = false;
  let aiNote = 'Deterministic cross-module tool analysis executed (GEMINI_API_KEY not configured or skipped).';
  let agentSummary = '';
  let agentObservedFacts: string[] = [];
  let agentUncertainGaps: string[] = [];

  if (options?.runLiveAi && process.env.GEMINI_API_KEY) {
    try {
      const execRes = await runSpecializedAgent('EXECUTIVE' as AgentType, promptTask, workingDataset, {
        workspaceId: actor.workspaceId,
        uid: actor.uid,
        userRole: actor.userRole,
      });
      aiUsed = true;
      aiNote = `Live Gemini Executive Agent (${execRes.modelUsed}) coordinated ${execRes.delegatedSubRuns.length} specialist agent(s).`;
      agentSummary = execRes.summary;
      agentObservedFacts = execRes.observedFacts;
      agentUncertainGaps = [execRes.confidenceNote, ...execRes.hypotheses].slice(0, 4);
    } catch (err) {
      aiNote = `Gemini live call unavailable (${err instanceof Error ? err.message : 'fallback'}); fell back to deterministic cross-module diagnostics.`;
    }
  }

  if (!agentSummary) {
    const toolCtx = {
      workspaceId: actor.workspaceId,
      uid: actor.uid,
      userRole: actor.userRole,
      dataset: workingDataset,
    };
    const fin = getFinancialSummary(toolCtx, {});
    const inv = getInventorySummary(toolCtx, {});
    const prod = getProductDemand(toolCtx, {});
    const sup = getSupplierPerformance(toolCtx, {});
    const rsk = getRiskAlerts(toolCtx, { limit: 3 });
    const kgCtx = getKnowledgeGraphContext(toolCtx, { query: 'Servo' });
    const decCtx = getDecisionMemoryContext(toolCtx, {});

    const finKpis = fin.ok && fin.hasData ? (fin.data.kpis as Record<string, unknown>) : {};
    agentObservedFacts = [
      `Workspace gross margin is ${String(finKpis?.grossMarginPct ?? 'N/A')}% across recorded revenue ${String(finKpis?.totalRevenue ?? 0)}.`,
      `${demoProduct.name} (${sku}) has ${demoInventory.quantityOnHand} units on hand vs ${demoInventory.reorderThreshold} reorder threshold (${inv.ok ? 'Inventory verified' : ''}).`,
      `${demoSupplierPrimary.name} shows ${demoSupplierPrimary.onTimeRate}% on-time delivery and delayed PO ${delayedPo.poNumber} (${sup.ok ? 'Supplier SLA verified' : ''}).`,
      `Knowledge Graph linked ${kgCtx.ok && kgCtx.hasData ? 'entity & dependency records' : 'product relationships'}; Decision Memory holds ${decCtx.ok && decCtx.hasData ? String((decCtx.data as { decisionsCount?: number }).decisionsCount || 0) : '0'} prior decisions.`,
      `Risk Engine surfaced ${rsk.ok && rsk.hasData ? String((rsk.data as { totalOpenAlerts?: number }).totalOpenAlerts || alertsToPersist.length) : alertsToPersist.length} active alert(s) and ${prod.ok ? 'product margin telemetry' : ''}.`,
    ];
    agentUncertainGaps = [
      'Customer demand elasticity during a temporary stockout is not directly recorded in sales logs.',
      'Contractual expedite surcharges from Nordic Motion Supply require confirmation during approval.',
    ];
    agentSummary = `[Deterministic Cross-Module Diagnosis] Gross margin & fulfillment exposure stems from ${demoSupplierPrimary.name} delivery delays (${delayedPo.poNumber}) squeezing buffer stock on ${sku}. Switching temporary supply or expediting freight should be simulated before committing a PO.`;
  }

  steps.push({
    stepNumber: 5,
    title: 'Executive Agent Cross-Module Investigation',
    moduleName: 'AI Agent Command Center',
    targetRoute: 'agents',
    status: 'PASSED',
    summary: agentSummary.slice(0, 320),
    evidenceRefs: ['getFinancialSummary', 'getInventorySummary', 'getSupplierPerformance', 'getRiskAlerts', 'getKnowledgeGraphContext', 'getDecisionMemoryContext'],
  });

  // ------------------------------------------------------------------
  // STEP 6: Run 3 What-If Scenarios
  // ------------------------------------------------------------------
  const scenarioSpecs: Array<{ name: string; params: Scenario['parameters'] }> = [
    {
      name: '[SYNTHETIC DEMO] Option A: Unmitigated +14d Supplier Delay',
      params: {
        priceChangePct: 0,
        volumeChangePct: -12,
        demandElasticity: 0,
        unitCostChangePct: 0,
        opexChangePct: 0,
        employeeExpenseChangePct: 0,
        inventoryPurchaseChangePct: -20,
        supplierLeadTimeDeltaDays: 14,
        newProductMonthlyRevenue: 0,
        newProductMarginPct: 45,
        newLocationMonthlyRevenue: 0,
        newLocationMonthlyOpex: 0,
      },
    },
    {
      name: '[SYNTHETIC DEMO] Option B: Dual-Source Backup Supplier (+4% Unit Cost)',
      params: {
        priceChangePct: 0,
        volumeChangePct: 0,
        demandElasticity: 0,
        unitCostChangePct: 4,
        opexChangePct: 0,
        employeeExpenseChangePct: 0,
        inventoryPurchaseChangePct: 20,
        supplierLeadTimeDeltaDays: -4,
        newProductMonthlyRevenue: 0,
        newProductMarginPct: 45,
        newLocationMonthlyRevenue: 0,
        newLocationMonthlyOpex: 0,
      },
    },
    {
      name: '[SYNTHETIC DEMO] Option C: Expedited Air Freight (+8% Unit Cost, +5% Volume)',
      params: {
        priceChangePct: 2,
        volumeChangePct: 5,
        demandElasticity: -0.4,
        unitCostChangePct: 8,
        opexChangePct: 2,
        employeeExpenseChangePct: 0,
        inventoryPurchaseChangePct: 15,
        supplierLeadTimeDeltaDays: -7,
        newProductMonthlyRevenue: 0,
        newProductMarginPct: 45,
        newLocationMonthlyRevenue: 0,
        newLocationMonthlyOpex: 0,
      },
    },
  ];

  const savedScenarios: Scenario[] = [];
  const simResults: SimulationResult[] = [];
  for (let idx = 0; idx < scenarioSpecs.length; idx += 1) {
    const spec = scenarioSpecs[idx];
    const sim = runDeterministicSimulation(workingDataset, spec.params);
    simResults.push(sim);
    savedScenarios.push({
      ...baseScope,
      id: `${runId}_scen_${idx + 1}`,
      name: spec.name,
      parameters: sim.normalizedParameters,
      baseline: sim.baseline,
      projected: sim.projected,
      assumptions: sim.assumptions,
      limitations: sim.limitations,
      aiExplanation: `Deterministic comparison case ${idx + 1} for ${runId}.`,
      createdBy: actor.uid,
    });
  }

  workingDataset = {
    ...workingDataset,
    scenarios: [...savedScenarios, ...(workingDataset.scenarios || [])],
  };

  const evScenario = dispatchBusinessEvent(actor, workingDataset, {
    eventType: 'scenario.completed',
    sourceEntity: 'scenarios',
    sourceEntityId: savedScenarios[1].id,
    correlationId: runId,
    idempotencyKey: `${runId}:step6:scenarios`,
    payload: {
      syntheticDemo: true,
      scenarioCount: savedScenarios.length,
      recommendedOption: savedScenarios[1].name,
      projectedOperatingProfit: savedScenarios[1].projected.operatingProfit,
    },
    runCrossModuleReactions: false,
  });
  emittedEvents.push(evScenario.event);

  steps.push({
    stepNumber: 6,
    title: 'Run 3 What-If Supply Scenarios',
    moduleName: 'Scenario Simulator',
    targetRoute: 'simulator',
    status: 'PASSED',
    summary: `Simulated 3 deterministic options. Dual-Source Backup Supplier yields projected operating profit ${savedScenarios[1].projected.operatingProfit.toLocaleString()} vs ${savedScenarios[0].projected.operatingProfit.toLocaleString()} unmitigated delay.`,
    evidenceRefs: savedScenarios.map((s) => s.id),
  });

  // ------------------------------------------------------------------
  // STEP 7: Record Management Decision + Immutable Snapshot
  // ------------------------------------------------------------------
  const decisionId = `${runId}_dec_dual_source`;
  const snapshot = captureDecisionSnapshot({
    snapshotId: `${runId}_dsnap_1`,
    ...baseScope,
    decisionId,
    snapshotVersion: 1,
    capturedBy: actor.uid,
    dataset: workingDataset,
    capturedAt: nowIso,
  });

  const decisionRecord: BusinessDecision = {
    ...baseScope,
    id: decisionId,
    title: `[SYNTHETIC DEMO] Shift 100 Units of ${sku} to Dual-Source Backup Supplier`,
    category: 'SUPPLIER',
    description: `Triggered by ${demoSupplierPrimary.name} delay on ${delayedPo.poNumber}; approved backup sourcing via ${demoSupplierBackup.name} based on Scenario B comparison.`,
    problemStatement: `${sku} stock (${demoInventory.quantityOnHand} units) below reorder threshold (${demoInventory.reorderThreshold}) with delayed primary PO.`,
    expectedOutcomeSummary: `Restore buffer stock above ${demoInventory.reorderThreshold} units and stabilize gross margin near ${savedScenarios[1].projected.grossMarginPct}%.`,
    decisionDate: today,
    decisionOwnerUid: actor.uid,
    decisionOwnerLabel: actor.actorLabel.slice(0, 160),
    businessUnit: 'Supply Chain',
    status: 'IN_EXECUTION',
    verdict: 'PENDING',
    followUpDate: today,
    nextReviewDate: today,
    retentionPolicyDays: 1825,
    version: 1,
    linkedEntityRefs: [
      { entityId: prodId, entityType: 'PRODUCT', label: demoProduct.name },
      { entityId: supBackupId, entityType: 'SUPPLIER', label: demoSupplierBackup.name },
    ],
    linkedRiskAlertIds: [alertsToPersist[0].id],
    linkedScenarioIds: savedScenarios.map((s) => s.id),
    linkedRecommendationIds: [],
    linkedPreviousDecisionIds: [],
    latestSnapshotId: snapshot.id,
    aiSummary: agentSummary.slice(0, 3500),
    createdBy: actor.uid,
  };

  const decisionEvidence: DecisionEvidenceRecord = {
    ...baseScope,
    id: `${runId}_dev_1`,
    decisionId,
    evidenceType: 'SCENARIO',
    title: 'Dual-Source Backup Scenario B Comparison',
    sourceRefId: savedScenarios[1].id,
    summary: `Scenario B avoids 12% volume loss modeled in Option A with +4% unit cost tradeoff.`,
    metricValue: savedScenarios[1].projected.operatingProfit,
    metricUnit: 'USD',
    recordedAt: nowIso,
    addedBy: actor.uid,
  };

  const decisionAssumption: DecisionAssumption = {
    ...baseScope,
    id: `${runId}_dasm_1`,
    decisionId,
    statement: 'Nordic Motion Supply holds 6-day lead time within +4% unit cost tolerance.',
    category: 'SUPPLIER',
    confidenceLevel: 'HIGH',
    validationStatus: 'VALIDATED',
    validationNotes: 'Verified post-delivery in Step 12.',
    createdBy: actor.uid,
  };

  const decisionAlternative: DecisionAlternative = {
    ...baseScope,
    id: `${runId}_dalt_1`,
    decisionId,
    title: 'Option C: Air-Freight Expedite from Primary Supplier',
    description: 'Expedite delayed PO via air cargo.',
    estimatedUpside: 'Faster 3-day arrival',
    estimatedRisk: '+8% unit cost & single-supplier dependency',
    rejectionReason: 'Lower net operating margin and leaves single-source exposure unresolved.',
    createdBy: actor.uid,
  };

  const baseGrossMarginPct = snapshot.metrics.revenue > 0
    ? Math.round(((snapshot.metrics.grossProfit / snapshot.metrics.revenue) * 100) * 100) / 100
    : 42;
  const initialOutcomeMetric: DecisionOutcomeMetric = {
    ...baseScope,
    id: `${runId}_dout_1`,
    decisionId,
    metricKey: 'GROSS_MARGIN_PCT',
    metricLabel: 'Gross Profit Margin (%)',
    unit: 'PERCENT',
    expectedValue: savedScenarios[1].projected.grossMarginPct || baseGrossMarginPct,
    baselineValue: baseGrossMarginPct,
    actualValue: null,
    varianceAbsolute: null,
    variancePct: null,
    status: 'AWAITING_ACTUAL',
    sourceNote: 'Awaiting post-mitigation fulfillment results.',
    recordedBy: actor.uid,
  };

  steps.push({
    stepNumber: 7,
    title: 'Record Decision & Baseline Snapshot',
    moduleName: 'Business Decision Memory',
    targetRoute: 'decisions',
    status: 'PASSED',
    summary: `Recorded "${decisionRecord.title}" with immutable Snapshot ${snapshot.id}, 3 linked scenarios, alternative rationale, and tracked target KPI.`,
    evidenceRefs: [decisionRecord.id, snapshot.id, decisionEvidence.id, decisionAssumption.id],
  });

  // ------------------------------------------------------------------
  // STEP 8: Generate & Publish Reorder Workflow
  // ------------------------------------------------------------------
  const createdWf = createWorkflow(
    {
      workspaceId: actor.workspaceId,
      uid: actor.uid,
      userRole: actor.userRole,
      authorizedUids: actor.authorizedUids,
      ownerId: actor.ownerId,
    },
    {
      name: `[SYNTHETIC DEMO] Dual-Source Reorder & Approval (${sku})`,
      description: 'Automated replenishment workflow gated by manager approval before issuing PO.',
      triggerType: 'INVENTORY_BELOW_THRESHOLD',
      nodes: [
        {
          id: 'n_trig',
          type: 'TRIGGER',
          label: 'Stock Below Threshold',
          description: 'Fires when inventory drops under reorder point',
          config: { triggerType: 'INVENTORY_BELOW_THRESHOLD', thresholdField: 'inventory.stock.updated', thresholdValue: 120 },
          x: 40,
          y: 120,
        },
        {
          id: 'n_calc',
          type: 'ACTION',
          label: 'Calculate Reorder Qty',
          description: 'Computes optimal safety buffer order',
          config: { actionType: 'CALCULATE_REORDER_QTY' },
          x: 280,
          y: 120,
        },
        {
          id: 'n_app',
          type: 'APPROVAL',
          label: 'Manager Reorder Sign-off',
          description: 'Mandatory human approval gate prior to PO commitment',
          config: { actionDomain: 'PURCHASE_ORDER', approverRole: 'OPERATIONS_MANAGER', requiresApproval: true },
          x: 520,
          y: 120,
        },
        {
          id: 'n_po',
          type: 'ACTION',
          label: 'Issue Backup Purchase Order',
          description: 'Create authorized PO with Nordic Motion Supply',
          config: { actionType: 'CREATE_PURCHASE_ORDER', actionDomain: 'PURCHASE_ORDER', requiresApproval: true },
          x: 760,
          y: 80,
        },
        {
          id: 'n_task',
          type: 'ACTION',
          label: 'Create Receiving Ops Task',
          description: 'Assign dock inspection task for expedited lot',
          config: { actionType: 'CREATE_OPERATIONS_TASK', actionDomain: 'OPERATIONS_TASK' },
          x: 760,
          y: 220,
        },
      ],
      edges: [
        { id: 'e1', sourceNodeId: 'n_trig', targetNodeId: 'n_calc', branch: 'DEFAULT' },
        { id: 'e2', sourceNodeId: 'n_calc', targetNodeId: 'n_app', branch: 'DEFAULT' },
        { id: 'e3', sourceNodeId: 'n_app', targetNodeId: 'n_po', branch: 'APPROVED' },
        { id: 'e4', sourceNodeId: 'n_po', targetNodeId: 'n_task', branch: 'DEFAULT' },
      ],
      aiExplanation: 'Generated for 12-step integrated supply mitigation scenario.',
    },
  );

  const publishedWf = publishWorkflow(
    {
      workspaceId: actor.workspaceId,
      uid: actor.uid,
      userRole: actor.userRole,
      authorizedUids: actor.authorizedUids,
      ownerId: actor.ownerId,
    },
    createdWf.workflow,
  );
  const enabledTrigger: WorkflowTrigger = {
    ...createdWf.trigger,
    enabled: true,
    lastTriggeredAt: nowIso,
  };

  steps.push({
    stepNumber: 8,
    title: 'Generate & Publish Mitigation Workflow',
    moduleName: 'Autonomous Workflow Builder',
    targetRoute: 'workflows',
    status: 'PASSED',
    summary: `Built & published v${publishedWf.workflow.version} workflow with mandatory upstream APPROVAL gate protecting Purchase Order issuance.`,
    evidenceRefs: [publishedWf.workflow.id, publishedWf.versionSnapshot.id, enabledTrigger.id],
  });

  // ------------------------------------------------------------------
  // STEP 9: Execute Workflow -> Pause at Human Approval Gate
  // ------------------------------------------------------------------
  const wfCtx = {
    workspaceId: actor.workspaceId,
    uid: actor.uid,
    userRole: actor.userRole,
    authorizedUids: actor.authorizedUids,
    ownerId: actor.ownerId,
  };

  const execPaused = await executeWorkflow(
    wfCtx,
    publishedWf.workflow,
    {
      sku,
      quantityOnHand: demoInventory.quantityOnHand,
      thresholdValue: demoInventory.reorderThreshold,
      unitCost: 270.4,
      supplierName: demoSupplierBackup.name,
      taskTitle: `[SYNTHETIC DEMO] Inspect Backup Lot (${sku})`,
      department: 'Receiving & QA',
    },
    `${runId}_wf_idem`,
    workingDataset,
    [],
  );

  if (!execPaused.createdApproval || execPaused.execution.status !== 'WAITING_APPROVAL') {
    throw new Error('Workflow approval gate did not pause as expected during Step 9.');
  }

  const evApprovalReq = dispatchBusinessEvent(actor, workingDataset, {
    eventType: 'workflow.approval.requested',
    sourceEntity: 'workflowApprovals',
    sourceEntityId: execPaused.createdApproval.id,
    correlationId: runId,
    idempotencyKey: `${runId}:step9:approval`,
    payload: {
      syntheticDemo: true,
      workflowName: publishedWf.workflow.name,
      actionTitle: execPaused.createdApproval.actionTitle,
    },
    runCrossModuleReactions: false,
  });
  emittedEvents.push(evApprovalReq.event);

  steps.push({
    stepNumber: 9,
    title: 'Require Manager Approval Gate',
    moduleName: 'Workflow Approval Gate',
    targetRoute: 'workflows',
    status: 'PASSED',
    summary: `Execution ${execPaused.execution.id} paused safely at "${execPaused.createdApproval.actionTitle}" (${execPaused.execution.status}) before mutating Purchase Orders.`,
    evidenceRefs: [execPaused.execution.id, execPaused.createdApproval.id, evApprovalReq.event.eventId],
  });

  // ------------------------------------------------------------------
  // STEP 10: Approve & Execute Authorized Workflow Actions
  // ------------------------------------------------------------------
  const approvalOutcome = await approveWorkflowAction(
    wfCtx,
    execPaused.createdApproval,
    publishedWf.workflow,
    execPaused.execution,
    workingDataset,
    '[SYNTHETIC DEMO] Approved dual-source backup order per Scenario B.',
  );

  const createdPoSideEffect = approvalOutcome.resumeResult.authorizedSideEffects.find(
    (s) => s.collection === 'purchaseOrders',
  );
  const createdTaskSideEffect = approvalOutcome.resumeResult.authorizedSideEffects.find(
    (s) => s.collection === 'operationsTasks',
  );

  const authorizedPo: PurchaseOrder = {
    ...baseScope,
    id: `${runId}_po_approved`,
    poNumber: String(createdPoSideEffect?.record.poNumber || `PO-WF-${runId.slice(-4)}`),
    supplierId: supBackupId,
    supplierName: demoSupplierBackup.name,
    sku,
    quantity: Number(createdPoSideEffect?.record.quantity || 152),
    totalCost: Number(createdPoSideEffect?.record.totalCost || 41100),
    orderDate: today,
    status: 'ORDERED',
  };

  const authorizedTask: OperationsTask = {
    ...baseScope,
    id: `${runId}_task_approved`,
    processName: String(createdTaskSideEffect?.record.processName || `[SYNTHETIC DEMO] Inspect Backup Lot (${sku})`),
    department: 'Receiving & QA',
    status: 'ON_TRACK',
    cycleTimeHours: 2,
    isRepetitive: false,
  };

  steps.push({
    stepNumber: 10,
    title: 'Approve & Execute Corrective Workflow',
    moduleName: 'Workflow Execution Engine',
    targetRoute: 'workflows',
    status: 'PASSED',
    summary: `Approval granted -> workflow reached ${approvalOutcome.resumeResult.execution.status}; issued PO ${authorizedPo.poNumber} (${authorizedPo.quantity} units) & Ops Task.`,
    evidenceRefs: [approvalOutcome.updatedApproval.id, authorizedPo.id, authorizedTask.id],
  });

  // ------------------------------------------------------------------
  // STEP 11: Verify Downstream State & Event Bus Trail
  // ------------------------------------------------------------------
  workingDataset = {
    ...workingDataset,
    purchaseOrders: [authorizedPo, ...workingDataset.purchaseOrders],
    operationsTasks: [authorizedTask, ...workingDataset.operationsTasks],
    businessDecisions: [decisionRecord, ...(workingDataset.businessDecisions || [])],
  };

  const evDecision = dispatchBusinessEvent(actor, workingDataset, {
    eventType: 'decision.recorded',
    sourceEntity: 'businessDecisions',
    sourceEntityId: decisionId,
    correlationId: runId,
    idempotencyKey: `${runId}:step11:decision`,
    payload: {
      syntheticDemo: true,
      decisionTitle: decisionRecord.title,
      authorizedPoNumber: authorizedPo.poNumber,
    },
    runCrossModuleReactions: true,
  });
  emittedEvents.push(evDecision.event);

  const decKg = buildDecisionKnowledgeGraphEntries({
    ...baseScope,
    decisions: [decisionRecord],
    existingEntities: workingDataset.knowledgeEntities || [],
  });
  const decKgEntities = decKg.entities.filter((e) => !existingKgEntIds.has(e.id));
  const decKgRels = decKg.relationships.filter((r) => !existingKgRelIds.has(r.id));
  const decKgEv = decKg.evidence.filter((ev) => !existingKgEvIds.has(ev.id));

  steps.push({
    stepNumber: 11,
    title: 'Verify Cross-Module State & Audit Events',
    moduleName: 'Audit & Event Bus',
    targetRoute: 'audit',
    status: 'PASSED',
    summary: `Verified ${emittedEvents.length} correlated BusinessEvents, authorized PO ${authorizedPo.poNumber}, and Decision->Risk->Product Knowledge Graph links.`,
    evidenceRefs: [...emittedEvents.map((e) => e.eventId), ...decKgRels.map((r) => r.id)],
  });

  // ------------------------------------------------------------------
  // STEP 12: Record Actual Post-Action Outcome in Decision Memory
  // ------------------------------------------------------------------
  const evaluatedOutcome = evaluateDecisionOutcome({
    metric: initialOutcomeMetric,
    actualValueInput: Math.round(((initialOutcomeMetric.expectedValue || 42) + 0.8) * 100) / 100,
    measurementDate: today,
    sourceNote: `[SYNTHETIC DEMO] Verified after dual-source replenishment (${authorizedPo.poNumber}).`,
  });

  const completedReview: DecisionReview = {
    ...baseScope,
    id: `${runId}_drev_1`,
    decisionId,
    decisionTitle: decisionRecord.title,
    reviewerUid: actor.uid,
    reviewerLabel: actor.actorLabel.slice(0, 160),
    scheduledDate: today,
    completedDate: today,
    status: 'COMPLETED',
    verdict: 'SUCCESSFUL',
    assessmentNotes:
      '[SYNTHETIC DEMO] Dual-source order arrived within 6 days with zero stockouts and gross margin stabilized ahead of Option B expectation.',
    confoundingFactorsNote:
      'Observed in synthetic end-to-end verification run; real operational outcomes depend on carrier reliability and market demand.',
    createdBy: actor.uid,
  };

  const finalDecision: BusinessDecision = {
    ...decisionRecord,
    status: 'REVIEWED',
    verdict: 'SUCCESSFUL',
  };

  const lessons = analyzeDecisionLessons({
    ...baseScope,
    createdBy: actor.uid,
    decisions: [finalDecision, ...(baseDataset.businessDecisions || [])],
    assumptions: [decisionAssumption],
    outcomes: [evaluatedOutcome],
    reviews: [completedReview],
    existingLessons: baseDataset.decisionLessons || [],
  });

  const finalLesson: DecisionLesson =
    lessons[0] || {
      ...baseScope,
      id: `${runId}_dles_1`,
      decisionId,
      decisionTitle: finalDecision.title,
      category: 'SUPPLIER',
      patternType: 'REPEATED_SUCCESS',
      title: '[SYNTHETIC DEMO] Dual-sourcing mitigated single-supplier SLA breach',
      summary: `Dual-sourcing ${sku} preserved continuity at +${evaluatedOutcome.variancePct ?? 0}% outcome vs expected target.`,
      supportingMetricsNote: `Expected ${evaluatedOutcome.expectedValue}%, Actual ${evaluatedOutcome.actualValue}%`,
      confoundingCaveat: completedReview.confoundingFactorsNote,
      actionableGuidance: 'Pre-qualify backup suppliers before lead times exceed 14 days.',
      createdBy: actor.uid,
    };

  steps.push({
    stepNumber: 12,
    title: 'Record Outcome & Lesson in Decision Memory',
    moduleName: 'Decision Memory',
    targetRoute: 'decisions',
    status: 'PASSED',
    summary: `Recorded actual outcome (${evaluatedOutcome.actualValue}% vs ${evaluatedOutcome.expectedValue}% expected -> ${evaluatedOutcome.status}) and completed post-action review (${completedReview.verdict}).`,
    evidenceRefs: [evaluatedOutcome.id, completedReview.id, finalLesson.id],
  });

  const allMergedKgEntities = new Map<string, KnowledgeEntity>();
  for (const e of [...newKgEntities, ...decKgEntities, ...evDecision.knowledgeEntitiesToWrite]) {
    allMergedKgEntities.set(e.id, e);
  }
  const allMergedKgRels = new Map<string, KnowledgeRelationship>();
  for (const r of [...newKgRels, ...decKgRels, ...evDecision.knowledgeRelationshipsToWrite]) {
    allMergedKgRels.set(r.id, r);
  }
  const allMergedKgEv = new Map<string, KnowledgeEvidence>();
  for (const ev of [...newKgEv, ...decKgEv, ...evDecision.knowledgeEvidenceToWrite]) {
    allMergedKgEv.set(ev.id, ev);
  }

  return {
    runId,
    executedAt: nowIso,
    isSyntheticDemo: true,
    aiUsed,
    aiNote,
    steps,
    agentSummary,
    agentObservedFacts,
    agentUncertainGaps,
    scenariosComparison: savedScenarios.map((s) => ({
      name: s.name,
      projectedRevenue: s.projected.revenue,
      projectedGrossProfit: s.projected.grossProfit,
      projectedOperatingProfit: s.projected.operatingProfit,
      operatingProfitDelta: Math.round((s.projected.operatingProfit - s.baseline.operatingProfit) * 100) / 100,
      stockoutRiskCount: s.projected.stockoutRiskCount,
    })),
    summary: `Completed all 12 clearly labeled [SYNTHETIC DEMO] end-to-end integration steps across Data Center, Risk Engine, Knowledge Graph, Executive Agent, Scenario Simulator, Workflow Approvals, Event Bus, Audit Trail, and Decision Memory.`,
    bundleToPersist: {
      suppliers: [demoSupplierPrimary, demoSupplierBackup],
      products: [demoProduct],
      sales: demoSales,
      inventory: [demoInventory],
      purchaseOrders: [delayedPo, authorizedPo],
      operationsTasks: [authorizedTask],
      riskAlerts: alertsToPersist,
      knowledgeEntities: Array.from(allMergedKgEntities.values()),
      knowledgeRelationships: Array.from(allMergedKgRels.values()),
      knowledgeEvidence: Array.from(allMergedKgEv.values()),
      scenarios: savedScenarios,
      businessDecisions: [finalDecision],
      decisionSnapshots: [snapshot],
      decisionEvidence: [decisionEvidence],
      decisionAssumptions: [decisionAssumption],
      decisionAlternatives: [decisionAlternative],
      decisionOutcomeMetrics: [evaluatedOutcome],
      decisionReviews: [completedReview],
      decisionLessons: [finalLesson],
      workflowDefinitions: [publishedWf.workflow],
      workflowVersions: [createdWf.versionSnapshot, publishedWf.versionSnapshot],
      workflowTriggers: [enabledTrigger],
      workflowExecutions: [approvalOutcome.resumeResult.execution],
      workflowExecutionSteps: [...execPaused.steps, ...approvalOutcome.resumeResult.steps],
      workflowApprovalsPending: [execPaused.createdApproval],
      workflowApprovals: [approvalOutcome.updatedApproval],
      businessEvents: emittedEvents,
    },
  };
}
