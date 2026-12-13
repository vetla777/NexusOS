export type UserRole = 'ADMIN' | 'OWNER' | 'ANALYST' | 'OPERATIONS_MANAGER' | 'VIEWER';

export type IndustryType =
  | 'Retail'
  | 'E-commerce'
  | 'Manufacturing'
  | 'Healthcare'
  | 'Logistics'
  | 'Professional services'
  | 'Wholesale'
  | 'Hospitality'
  | 'Other';

export type DateRangePreset = 'today' | '7d' | '30d' | '90d' | '12m' | 'custom';

export interface UserPreferences {
  defaultDatePreset?: DateRangePreset;
  darkMode?: boolean;
  compactDensity?: boolean;
  criticalRiskAlertsOnly?: boolean;
}

export interface UnifiedFilterState {
  datePreset: DateRangePreset;
  region: string;
  category: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  activeWorkspaceId?: string;
  preferences?: UserPreferences;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  authorizedUids: string[];
  isDemo: boolean;
  onboardingCompleted: boolean;
  industry?: IndustryType;
  currency?: string;
}

export interface WorkspaceMember {
  uid: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  email: string;
  displayName: string;
  role: UserRole;
  status: 'ACTIVE' | 'REVOKED';
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  email: string;
  role: UserRole;
  invitedBy: string;
  status: 'PENDING' | 'ACCEPTED' | 'CANCELLED';
}

export interface BusinessProfile {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  businessName: string;
  industry: IndustryType;
  businessType?: string;
  country?: string;
  currency: string;
  timezone?: string;
  employeeCount?: number;
  description?: string;
  mainProductsOrServices?: string;
  operationalLocations?: string[];
  reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
}

export interface Product {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  sku: string;
  name: string;
  category?: string;
  unitPrice: number;
  unitCost: number;
  supplierId?: string;
  importId?: string;
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface Customer {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  name: string;
  email?: string;
  segment: string;
  region: string;
  feedbackSentiment?: string;
  feedbackNote?: string;
  importId?: string;
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface Supplier {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  name: string;
  category?: string;
  avgLeadTimeDays: number;
  onTimeRate: number;
  missedDeliveries?: number;
  region?: string;
  importId?: string;
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface Sale {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  date: string;
  productId?: string;
  productName: string;
  customerId?: string;
  customerName?: string;
  region?: string;
  quantity: number;
  grossAmount?: number;
  discount?: number;
  returns?: number;
  netRevenue: number;
  cogs: number;
  paymentStatus?: 'PAID' | 'PENDING' | 'PARTIAL';
  importId?: string;
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface Expense {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  date: string;
  category: string;
  vendor?: string;
  amount: number;
  isCashPaid: boolean;
  location?: string;
  notes?: string;
  importId?: string;
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface Invoice {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  invoiceNumber: string;
  type: 'RECEIVABLE' | 'PAYABLE';
  counterparty: string;
  issueDate?: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: 'PAID' | 'OPEN' | 'OVERDUE' | 'PARTIAL';
  importId?: string;
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface InventoryItem {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  productId?: string;
  sku: string;
  productName: string;
  warehouse: string;
  quantityOnHand: number;
  reorderThreshold: number;
  unitCost: number;
  daysInStock?: number;
  importId?: string;
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface InventoryMovement {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  productId?: string;
  sku: string;
  date: string;
  type: 'INBOUND' | 'OUTBOUND' | 'ADJUSTMENT';
  quantity: number;
  warehouse?: string;
  reference?: string;
}

export interface PurchaseOrder {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  poNumber: string;
  supplierId?: string;
  supplierName: string;
  sku: string;
  quantity: number;
  totalCost: number;
  orderDate?: string;
  expectedDate?: string;
  receivedDate?: string;
  status: 'ORDERED' | 'IN_TRANSIT' | 'RECEIVED' | 'DELAYED';
}

export interface OperationsTask {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  processName: string;
  department: string;
  assignee?: string;
  dueDate?: string;
  cycleTimeHours?: number;
  costImpact?: number;
  failureCount?: number;
  isRepetitive?: boolean;
  status: 'ON_TRACK' | 'DELAYED' | 'BLOCKED' | 'COMPLETED';
  sourceSystemId?: string;
  sourceConnectorId?: string;
}

export interface DataImport {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  fileName: string;
  fileType?: string;
  targetDataset: string;
  totalRows: number;
  importedRows: number;
  duplicateRows?: number;
  failedRows?: number;
  validationSummary?: string;
  status: 'COMPLETED' | 'ROLLED_BACK' | 'FAILED';
  importedBy: string;
  createdAt?: unknown;
}

export interface SimulationParameters {
  priceChangePct: number;
  volumeChangePct: number;
  demandElasticity: number;
  unitCostChangePct?: number;
  opexChangePct: number;
  marketingExpenseChangePct?: number;
  employeeExpenseChangePct: number;
  inventoryPurchaseChangePct: number;
  inventoryReorderQtyChangePct?: number;
  supplierLeadTimeDeltaDays: number;
  expansionCost?: number;
  newProductMonthlyRevenue: number;
  newProductMarginPct: number;
  newLocationMonthlyRevenue: number;
  newLocationMonthlyOpex: number;
}

export interface SimulationSnapshot {
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  operatingExpenses: number;
  marketingExpenses?: number;
  employeeExpenses: number;
  expansionCost?: number;
  operatingProfit: number;
  inventoryValue: number;
  workingCapitalNeed: number;
  unitsSold?: number;
  customerDemandOrders?: number;
  cashPosition?: number | null;
  stockoutRiskCount: number;
}

export interface Scenario {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  name: string;
  parameters: SimulationParameters;
  baseline: SimulationSnapshot;
  projected: SimulationSnapshot;
  assumptions?: string[];
  limitations?: string[];
  aiExplanation?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface ForecastPoint {
  period: string;
  actual: number | null;
  forecast: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  isForecast: boolean;
}

export interface Forecast {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  metric: string;
  method: string;
  horizonMonths: number;
  dataPointsCount: number;
  series?: ForecastPoint[];
  limitations?: string;
  createdAt?: unknown;
}

export interface Insight {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  title: string;
  description: string;
  evidence: string;
  sourcePeriod?: string;
  affectedMetric?: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  suggestedAction?: string;
  reviewed: boolean;
  resolved: boolean;
}

export type AgentType = 'FINANCE' | 'INVENTORY' | 'CUSTOMER' | 'OPERATIONS' | 'EXECUTIVE';

export interface AgentToolCallTrace {
  toolName: string;
  args: Record<string, unknown>;
  status: 'SUCCESS' | 'ERROR' | 'BLOCKED';
  durationMs: number;
  summary: string;
  error?: string;
}

export interface DelegatedSubRunSummary {
  agentType: AgentType;
  task: string;
  status: 'COMPLETED' | 'FAILED';
  durationMs: number;
  invokedTools: string[];
  summary: string;
  observedFacts: string[];
  confirmedCauses: string[];
  error?: string;
}

export interface AgentRun {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  agentType: AgentType;
  modelUsed?: string;
  task: string;
  status: 'COMPLETED' | 'FAILED';
  durationMs?: number;
  invokedTools?: string[];
  toolCallTrace?: AgentToolCallTrace[];
  delegatedSubRuns?: DelegatedSubRunSummary[];
  summary: string;
  observedFacts?: string[];
  correlations?: string[];
  hypotheses?: string[];
  confirmedCauses?: string[];
  findings?: string[];
  confidenceNote?: string;
  errorMessage?: string;
  triggeredBy: string;
  createdAt?: unknown;
}

export interface Recommendation {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  agentType: AgentType;
  title: string;
  rationale: string;
  evidence?: string;
  proposedAction?: string;
  actionDomain?: string;
  executionNote?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  decidedBy?: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  actorUid: string;
  actorEmail?: string;
  actionType: string;
  targetEntity?: string;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt?: unknown;
}

export interface BusinessRelationship {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  sourceType: string;
  sourceId?: string;
  sourceLabel: string;
  targetType: string;
  targetId?: string;
  targetLabel: string;
  relationshipType: string;
  evidence: string;
  strength?: number;
}

// --- Module 06: Autonomous Workflow Builder Types ---

export type WorkflowNodeType =
  | 'TRIGGER'
  | 'ACTION'
  | 'CONDITION'
  | 'APPROVAL'
  | 'DELAY'
  | 'VALIDATION'
  | 'NOTIFICATION'
  | 'ERROR_HANDLER';

export type WorkflowStatus = 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'DISABLED';

export type WorkflowBranchType =
  | 'DEFAULT'
  | 'TRUE'
  | 'FALSE'
  | 'ON_ERROR'
  | 'APPROVED'
  | 'REJECTED';

export type WorkflowExecutionStatus =
  | 'RUNNING'
  | 'PAUSED'
  | 'WAITING_APPROVAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'SIMULATED';

export type WorkflowApprovalStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'CHANGES_REQUESTED';

export type WorkflowActionDomain =
  | 'PURCHASE_ORDER'
  | 'PAYMENT'
  | 'EXTERNAL_COMM'
  | 'SENSITIVE_RECORD'
  | 'IRREVERSIBLE_ACTION'
  | 'OPERATIONS_TASK'
  | 'READ_ONLY_CHECK';

export interface WorkflowNodeConfig {
  triggerType?:
    | 'INVENTORY_BELOW_THRESHOLD'
    | 'INVOICE_RECEIVED'
    | 'TASK_DELAYED'
    | 'SCHEDULED'
    | 'MANUAL'
    | 'CUSTOM_EVENT';
  thresholdField?: string;
  thresholdValue?: number;
  conditionField?: string;
  conditionOperator?: 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'neq' | 'contains';
  conditionValue?: string | number | boolean;
  actionType?:
    | 'FETCH_PRODUCT_INFO'
    | 'CHECK_SUPPLIER_AVAILABILITY'
    | 'CALCULATE_REORDER_QTY'
    | 'PREPARE_PURCHASE_RECOMMENDATION'
    | 'CREATE_PURCHASE_ORDER'
    | 'VALIDATE_INVOICE'
    | 'COMPARE_INVOICE_PO'
    | 'DETECT_DISCREPANCIES'
    | 'CREATE_OPERATIONS_TASK'
    | 'SEND_NOTIFICATION'
    | 'LOG_AUDIT_EVENT'
    | 'CUSTOM_ACTION';
  actionDomain?: WorkflowActionDomain;
  requiresApproval?: boolean;
  approverRole?: UserRole;
  delaySeconds?: number;
  retryCount?: number;
  timeoutMs?: number;
  notificationChannel?: 'IN_APP' | 'EMAIL_DIGEST' | 'OPS_ALERT';
  validationRule?: string;
  simulateFailure?: boolean;
  notes?: string;
}

export interface WorkflowNode {
  id: string;
  type: WorkflowNodeType;
  label: string;
  description: string;
  config: WorkflowNodeConfig;
  x: number;
  y: number;
}

export interface WorkflowEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  branch: WorkflowBranchType;
  label?: string;
}

export interface WorkflowDefinition {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  name: string;
  description: string;
  status: WorkflowStatus;
  version: number;
  killSwitchActive: boolean;
  triggerType: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  aiExplanation?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowVersion {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  workflowId: string;
  version: number;
  name: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  changeNote?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowTrigger {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  workflowId: string;
  workflowName: string;
  triggerType: string;
  eventPattern: string;
  thresholdValue?: number;
  enabled: boolean;
  lastTriggeredAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowExecution {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  workflowId: string;
  workflowName: string;
  workflowVersion: number;
  mode: 'LIVE' | 'DRY_RUN';
  status: WorkflowExecutionStatus;
  idempotencyKey: string;
  triggerPayload: Record<string, unknown>;
  currentNodeIds: string[];
  completedNodeIds: string[];
  skippedNodeIds: string[];
  contextData: Record<string, unknown>;
  pendingApprovalId?: string;
  errorMessage?: string;
  totalDurationMs: number;
  startedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowExecutionStep {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  executionId: string;
  workflowId: string;
  nodeId: string;
  nodeLabel: string;
  nodeType: WorkflowNodeType;
  status: 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'WAITING_APPROVAL' | 'RETRIED';
  attemptCount: number;
  durationMs: number;
  inputSummary: string;
  outputSummary: string;
  conditionResult?: boolean;
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowApproval {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  workflowId: string;
  workflowName: string;
  executionId: string;
  stepNodeId: string;
  actionTitle: string;
  actionType: string;
  actionDomain: WorkflowActionDomain;
  supportingData: Record<string, unknown>;
  reason: string;
  status: WorkflowApprovalStatus;
  decisionNote?: string;
  decidedBy?: string;
  decidedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowSuggestion {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  title: string;
  processDescription: string;
  observedFrequency: string;
  typicalExecutionHours?: number;
  sourceEvidence: string;
  aiAssumptions: string;
  automationOpportunity: string;
  expectedBenefit: string;
  requiredIntegrations: string[];
  risksAndLimitations: string;
  status: 'NEW' | 'ACCEPTED' | 'DISMISSED';
  suggestedNodes: WorkflowNode[];
  suggestedEdges: WorkflowEdge[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowTemplate {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  name: string;
  category: string;
  description: string;
  requiresApproval: boolean;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

// --- Module 07: Predictive Risk Intelligence Engine Types ---

export type RiskCategory = 'FINANCIAL' | 'INVENTORY' | 'CUSTOMER' | 'OPERATIONAL';

export type RiskSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type RiskStatus =
  | 'OPEN'
  | 'EMERGING'
  | 'UNDER_INVESTIGATION'
  | 'MITIGATING'
  | 'RESOLVED';

export type RiskLikelihoodAssessment =
  | 'HIGH'
  | 'MODERATE'
  | 'LOW'
  | 'INSUFFICIENT_DATA';

export interface RiskScoreBreakdown {
  impactScore: number;
  likelihoodScore: number;
  evidenceScore: number;
  dataQualityScore: number;
  weightsNote: string;
  isValidatedProbability: boolean;
}

export interface RiskAssessment {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  modelVersion: string;
  overallScore: number;
  financialScore: number;
  inventoryScore: number;
  customerScore: number;
  operationalScore: number;
  dataQualityScore: number;
  evaluatedRecordsCount: number;
  alertCount: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  missingDomains: string[];
  summary: string;
  isSyntheticDemo: boolean;
  triggeredBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RiskEvent {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  assessmentId: string;
  dedupKey: string;
  category: RiskCategory;
  riskType: string;
  title: string;
  severity: RiskSeverity;
  detectionMethod: string;
  riskScore: number;
  timePeriod: string;
  metricObserved: string;
  supportingRecords: string[];
  isSyntheticDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RiskModel {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  modelVersion: string;
  name: string;
  description: string;
  methods: string[];
  weights: {
    impact: number;
    likelihood: number;
    evidenceStrength: number;
    dataQuality: number;
  };
  calibrationNote: string;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RiskRule {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  name: string;
  category: RiskCategory;
  metricKey: string;
  operator: 'gt' | 'gte' | 'lt' | 'lte';
  thresholdValue: number;
  severity: RiskSeverity;
  enabled: boolean;
  description: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RiskAlert {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  dedupKey: string;
  modelVersion: string;
  category: RiskCategory;
  riskType: string;
  title: string;
  description: string;
  severity: RiskSeverity;
  status: RiskStatus;
  riskScore: number;
  likelihoodAssessment: RiskLikelihoodAssessment;
  likelihoodNote: string;
  businessImpact: string;
  estimatedExposureAmount?: number;
  evidenceStrength: 'STRONG' | 'MODERATE' | 'WEAK';
  dataQualityScore: number;
  timePeriod: string;
  occurrenceCount: number;
  affectedEntityType?: string;
  affectedEntityId?: string;
  affectedEntityLabel?: string;
  supportingRecords: string[];
  recommendedAction: string;
  scoreBreakdown: RiskScoreBreakdown;
  assignedTo?: string;
  resolutionNote?: string;
  isSyntheticDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RiskInvestigation {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  alertId: string;
  alertTitle: string;
  modelUsed: string;
  summary: string;
  observedFacts: string[];
  competingExplanations: string[];
  missingInformation: string[];
  recommendedSteps: string[];
  correlationVsCausationNote: string;
  invokedTools: string[];
  investigatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RiskMitigationPlan {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  alertId: string;
  alertTitle: string;
  actionTitle: string;
  department: string;
  ownerName: string;
  dueDate: string;
  linkedTaskId?: string;
  status: 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RiskHistoryEntry {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  alertId: string;
  alertTitle: string;
  eventType:
    | 'DETECTED'
    | 'DEDUP_GROUPED'
    | 'STATUS_CHANGED'
    | 'ASSIGNED'
    | 'COMMENT_ADDED'
    | 'INVESTIGATED'
    | 'MITIGATION_CREATED';
  actorUid: string;
  actorLabel: string;
  previousStatus?: string;
  newStatus?: string;
  comment: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceDataset {
  profile: BusinessProfile | null;
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  sales: Sale[];
  expenses: Expense[];
  invoices: Invoice[];
  inventory: InventoryItem[];
  inventoryMovements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  operationsTasks: OperationsTask[];
  imports: DataImport[];
  scenarios: Scenario[];
  forecasts: Forecast[];
  insights: Insight[];
  agentRuns: AgentRun[];
  recommendations: Recommendation[];
  auditLogs: AuditLog[];
  businessRelationships: BusinessRelationship[];
  workflowDefinitions?: WorkflowDefinition[];
  workflowVersions?: WorkflowVersion[];
  workflowTriggers?: WorkflowTrigger[];
  workflowExecutions?: WorkflowExecution[];
  workflowExecutionSteps?: WorkflowExecutionStep[];
  workflowApprovals?: WorkflowApproval[];
  workflowSuggestions?: WorkflowSuggestion[];
  workflowTemplates?: WorkflowTemplate[];
  riskAssessments?: RiskAssessment[];
  riskEvents?: RiskEvent[];
  riskModels?: RiskModel[];
  riskRules?: RiskRule[];
  riskAlerts?: RiskAlert[];
  riskInvestigations?: RiskInvestigation[];
  riskMitigationPlans?: RiskMitigationPlan[];
  riskHistory?: RiskHistoryEntry[];
  knowledgeEntities?: KnowledgeEntity[];
  knowledgeRelationships?: KnowledgeRelationship[];
  knowledgeEvidence?: KnowledgeEvidence[];
  knowledgeDocuments?: KnowledgeDocument[];
  knowledgeFacts?: KnowledgeFact[];
  knowledgeHistory?: KnowledgeHistoryEntry[];
  entityResolutionCandidates?: EntityResolutionCandidate[];
  voiceSessions?: VoiceSessionRecord[];
  connectors?: DataConnector[];
  connectorMappings?: ConnectorMappingConfig[];
  connectorSyncRuns?: ConnectorSyncRun[];
  connectorWebhookEvents?: ConnectorWebhookEvent[];
  businessDecisions?: BusinessDecision[];
  decisionEvidence?: DecisionEvidenceRecord[];
  decisionAssumptions?: DecisionAssumption[];
  decisionAlternatives?: DecisionAlternative[];
  decisionSnapshots?: DecisionSnapshot[];
  decisionOutcomeMetrics?: DecisionOutcomeMetric[];
  decisionReviews?: DecisionReview[];
  decisionLessons?: DecisionLesson[];
  decisionHistory?: DecisionHistoryEntry[];
  businessEvents?: BusinessEvent[];
}

// --- Module 08: Business Knowledge Graph ---

export type KnowledgeEntityType =
  | 'PRODUCT'
  | 'CUSTOMER'
  | 'SUPPLIER'
  | 'EMPLOYEE'
  | 'LOCATION'
  | 'SALE'
  | 'INVOICE'
  | 'EXPENSE'
  | 'PURCHASE_ORDER'
  | 'INVENTORY'
  | 'BUSINESS_PROCESS'
  | 'DOCUMENT'
  | 'RISK'
  | 'AI_RECOMMENDATION'
  | 'MANAGEMENT_DECISION';

export type KnowledgeRelationBasis = 'FACTUAL_RECORD' | 'INFERRED_KNOWLEDGE';

export interface KnowledgeEntity {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  entityType: KnowledgeEntityType;
  canonicalName: string;
  normalizedName: string;
  externalKey?: string;
  aliases: string[];
  categoryLabel: string;
  sourceBasis: KnowledgeRelationBasis;
  sourceRecordType: string;
  sourceRecordId: string;
  confidence: number;
  status: 'ACTIVE' | 'MERGED' | 'ARCHIVED';
  mergedIntoEntityId?: string;
  attributesSummary: string;
  attributes?: Record<string, string | number | boolean>;
  firstObservedAt: string;
  lastObservedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeRelationship {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  sourceEntityId: string;
  sourceEntityLabel: string;
  sourceEntityType: KnowledgeEntityType;
  targetEntityId: string;
  targetEntityLabel: string;
  targetEntityType: KnowledgeEntityType;
  relationshipType: string;
  knowledgeBasis: KnowledgeRelationBasis;
  evidenceId: string;
  evidenceSource: string;
  confidence: number;
  validFrom: string;
  validTo?: string;
  isActive: boolean;
  recordedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeEvidence {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  sourceType:
    | 'WORKSPACE_RECORD'
    | 'UPLOADED_DOCUMENT'
    | 'INVOICE'
    | 'MEETING_RECORD'
    | 'BUSINESS_REPORT'
    | 'OPERATIONAL_EVENT'
    | 'DECISION_LOG';
  sourceRefId: string;
  sourceTitle: string;
  excerpt: string;
  extractedBy: string;
  actorUid: string;
  observedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeDocument {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  title: string;
  documentType:
    | 'INVOICE'
    | 'CONTRACT'
    | 'MEETING_RECORD'
    | 'BUSINESS_REPORT'
    | 'SOP'
    | 'OPERATIONAL_LOG'
    | 'OTHER';
  contentHash: string;
  excerpt: string;
  extractionStatus: 'PROCESSED' | 'FAILED' | 'PARTIAL';
  modelUsed: string;
  extractedEntityCount: number;
  extractedRelationshipCount: number;
  extractedFactCount: number;
  promptInjectionFlagged: boolean;
  uploadedByUid: string;
  uploadedByLabel: string;
  documentDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeFact {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  entityId: string;
  entityLabel: string;
  attributeKey: string;
  factValue: string;
  normalizedValue: string;
  knowledgeBasis: KnowledgeRelationBasis;
  evidenceId: string;
  evidenceSource: string;
  confidence: number;
  validFrom: string;
  validTo?: string;
  recordedAt: string;
  isSuperseded: boolean;
  supersededByFactId?: string;
  conflictStatus: 'NONE' | 'CONFLICTING' | 'RESOLVED_SUPERSEDED' | 'RESOLVED_ACCEPTED';
  conflictingFactIds: string[];
  conflictNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeHistoryEntry {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  entityId: string;
  entityLabel: string;
  eventType:
    | 'ENTITY_CREATED'
    | 'ENTITY_MERGED'
    | 'RELATIONSHIP_ADDED'
    | 'FACT_RECORDED'
    | 'FACT_SUPERSEDED'
    | 'CONTRADICTION_DETECTED'
    | 'CONTRADICTION_RESOLVED'
    | 'DOCUMENT_INGESTED'
    | 'RESOLUTION_REJECTED';
  summary: string;
  relatedRecordId?: string;
  evidenceId?: string;
  actorUid: string;
  actorLabel: string;
  occurredAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EntityResolutionCandidate {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  entityType: KnowledgeEntityType;
  primaryEntityId: string;
  primaryEntityName: string;
  candidateEntityId: string;
  candidateEntityName: string;
  similarityScore: number;
  thresholdUsed: number;
  matchSignals: string[];
  status: 'PENDING' | 'CONFIRMED_MERGED' | 'REJECTED_DISTINCT';
  reviewedByUid?: string;
  reviewedByLabel?: string;
  resolutionNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// --- Module 09: Executive Voice Assistant ---

export type VoiceResponseMode = 'CONCISE' | 'DETAILED';

export interface VoiceChartSeries {
  title: string;
  type: 'bar' | 'area';
  unit: string;
  points: Array<{ label: string; value: number; secondaryValue?: number }>;
}

export interface VoicePendingAction {
  actionId: string;
  actionType:
    | 'CREATE_OPERATIONS_TASK'
    | 'CREATE_RECOMMENDATION'
    | 'SAVE_SCENARIO'
    | 'CREATE_RISK_MITIGATION';
  title: string;
  expectedResult: string;
  targetCollection: string;
  payloadSummary: string;
  parameters: Record<string, string | number | boolean>;
  status: 'AWAITING_APPROVAL' | 'EXECUTED' | 'REJECTED' | 'CANCELLED';
  verifiedOutcome?: string;
}

export interface VoiceConversationTurn {
  id: string;
  role: 'user' | 'assistant';
  transcript: string;
  spokenSummary?: string;
  inputMode: 'VOICE' | 'TEXT';
  responseMode?: VoiceResponseMode;
  timestamp: string;
  resolvedTopic?: string;
  invokedTools?: string[];
  supportingData?: Array<{ metric: string; value: string; source: string }>;
  chartData?: VoiceChartSeries;
  followUpSuggestions?: string[];
  confidenceNote?: string;
  pendingAction?: VoicePendingAction;
}

export interface VoiceSessionRecord {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  actorUid: string;
  actorLabel: string;
  title: string;
  turnCount: number;
  summaryText: string;
  lastTopic?: string;
  recordedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// --- Module 10: Multi-Company Intelligence ---

export type PortfolioRole =
  | 'PORTFOLIO_OWNER'
  | 'PORTFOLIO_ADMIN'
  | 'COMPANY_ADMIN'
  | 'COMPANY_ANALYST'
  | 'COMPANY_VIEWER';

export interface Portfolio {
  id: string;
  name: string;
  description: string;
  baseCurrency: string;
  reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
  exchangeRates: Record<string, number>;
  fxMethodologyNote: string;
  ownerId: string;
  authorizedUids: string[];
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortfolioMember {
  uid: string;
  portfolioId: string;
  ownerId: string;
  authorizedUids: string[];
  email: string;
  displayName: string;
  role: PortfolioRole;
  assignedWorkspaceIds: string[];
  status: 'ACTIVE' | 'REVOKED';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortfolioWorkspaceAccess {
  id: string;
  portfolioId: string;
  workspaceId: string;
  workspaceName: string;
  industry: string;
  currency: string;
  reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
  employeeCount?: number;
  ownerId: string;
  authorizedUids: string[];
  allowedUids: string[];
  status: 'ACTIVE' | 'REVOKED';
  addedByUid: string;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompanyPortfolioMetricSnapshot {
  workspaceId: string;
  workspaceName: string;
  industry: string;
  currency: string;
  reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
  employeeCount: number;
  isDemo: boolean;
  fxRateToBase: number | null;
  periodCompatible: boolean;
  currencyCompatible: boolean;
  exclusionReason?: string;
  nativeMetrics: {
    revenue: number;
    revenueGrowthPct: number | null;
    operatingExpenses: number;
    operatingProfit: number;
    operatingMarginPct: number;
    grossMarginPct: number;
    expenseRatioPct: number;
    cashBalance: number | null;
    inventoryValue: number;
    inventoryTurnover: number;
    overdueReceivables: number;
    customerRetentionRatePct: number;
    supplierOnTimeRatePct: number;
    openRiskCount: number;
    maxRiskScore: number;
    topAlerts: string[];
  };
  convertedToBase: {
    revenue: number | null;
    operatingExpenses: number | null;
    operatingProfit: number | null;
    cashBalance: number | null;
    inventoryValue: number | null;
    overdueReceivables: number | null;
  };
}

export interface PortfolioReport {
  id: string;
  portfolioId: string;
  ownerId: string;
  authorizedUids: string[];
  title: string;
  baseCurrency: string;
  reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
  includedWorkspaceIds: string[];
  excludedWorkspaces: Array<{ workspaceId: string; workspaceName: string; reason: string }>;
  totalRevenueBase: number;
  totalOperatingExpensesBase: number;
  totalOperatingProfitBase: number;
  weightedOperatingMarginPct: number;
  totalCashBase: number | null;
  totalInventoryExposureBase: number;
  totalOverdueReceivablesBase: number;
  totalOpenRisks: number;
  summary: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortfolioComparison {
  id: string;
  portfolioId: string;
  ownerId: string;
  authorizedUids: string[];
  title: string;
  workspaceIds: string[];
  normalizedBy: 'NONE' | 'REVENUE_RATIO' | 'PER_EMPLOYEE';
  metricsSnapshot: CompanyPortfolioMetricSnapshot[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortfolioInsight {
  id: string;
  portfolioId: string;
  ownerId: string;
  authorizedUids: string[];
  category:
    | 'SUPPLIER_DELAY'
    | 'BOTTLENECK'
    | 'EXPENSE_EFFICIENCY'
    | 'INVENTORY_RISK'
    | 'RECEIVABLES';
  title: string;
  patternSummary: string;
  affectedWorkspaceIds: string[];
  affectedWorkspaceNames: string[];
  causationCaveat: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PortfolioAuditLog {
  id: string;
  portfolioId: string;
  ownerId: string;
  authorizedUids: string[];
  actorUid: string;
  actorEmail: string;
  actionType: string;
  targetEntity: string;
  summary: string;
  createdAt?: unknown;
}

// --- Module 11: Intelligent Data Connector ---

export type ConnectorCategory =
  | 'ACCOUNTING'
  | 'CRM'
  | 'ERP'
  | 'INVENTORY'
  | 'E_COMMERCE'
  | 'PAYMENT'
  | 'PROJECT_MANAGEMENT'
  | 'CLOUD_STORAGE'
  | 'TABULAR'
  | 'CUSTOM_API'
  | 'WEBHOOK';

export type ConnectorProviderId =
  | 'csv'
  | 'excel'
  | 'generic_rest_api'
  | 'webhook_ingestion'
  | 'google_sheets'
  | 'quickbooks_online'
  | 'xero_accounting'
  | 'hubspot_crm'
  | 'shopify_commerce'
  | 'stripe_payments'
  | 'netsuite_erp';

export type ConnectorAuthType =
  | 'NONE'
  | 'API_KEY'
  | 'BEARER_TOKEN'
  | 'BASIC_AUTH'
  | 'OAUTH2'
  | 'HMAC_WEBHOOK';

export type ConnectorTargetEntity =
  | 'sales'
  | 'expenses'
  | 'products'
  | 'customers'
  | 'suppliers'
  | 'inventory'
  | 'invoices'
  | 'operationsTasks';

export type ConnectorStatus =
  | 'DRAFT'
  | 'CONNECTED'
  | 'PAUSED'
  | 'AUTH_ERROR'
  | 'ERROR'
  | 'COMING_SOON'
  | 'DISCONNECTED';

export interface ConnectorCatalogEntry {
  providerId: ConnectorProviderId;
  displayName: string;
  category: ConnectorCategory;
  description: string;
  authTypes: ConnectorAuthType[];
  supportedEntities: ConnectorTargetEntity[];
  availability: 'LIVE_ADAPTER' | 'OAUTH_REQUIRED' | 'COMING_SOON';
  notes: string;
}

export interface DataConnector {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  name: string;
  providerId: ConnectorProviderId;
  category: ConnectorCategory;
  authType: ConnectorAuthType;
  targetEntity: ConnectorTargetEntity;
  endpointUrl?: string;
  sheetId?: string;
  sheetRange?: string;
  sourceIdField: string;
  syncMode: 'MANUAL' | 'SCHEDULED' | 'WEBHOOK';
  syncIntervalMinutes: number;
  incrementalCursorField?: string;
  lastIncrementalCursor?: string;
  defaultCurrency?: string;
  status: ConnectorStatus;
  hasStoredSecret: boolean;
  credentialRefId?: string;
  tokenExpiresAt?: string;
  lastSyncAt?: string;
  nextSyncAt?: string;
  lastError?: string;
  totalImportedCount: number;
  lastAddedCount: number;
  lastUpdatedCount: number;
  lastSkippedCount: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type MappingTransformType =
  | 'DIRECT'
  | 'STRING'
  | 'NUMBER'
  | 'BOOLEAN'
  | 'DATE_ISO'
  | 'CURRENCY_UPPER'
  | 'UNIT_STANDARD'
  | 'TX_TYPE';

export interface ConnectorMappingRule {
  sourceField: string;
  targetField: string;
  transform: MappingTransformType;
  defaultValue?: string;
  required: boolean;
}

export interface ConnectorMappingConfig {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  connectorId: string;
  targetEntity: ConnectorTargetEntity;
  version: number;
  sourceIdField: string;
  rules: ConnectorMappingRule[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConnectorSyncErrorItem {
  rowIndex: number;
  sourceSystemId?: string;
  field?: string;
  reason: string;
  severity: 'ERROR' | 'CONFLICT' | 'DUPLICATE';
}

export interface ConnectorSyncRun {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  connectorId: string;
  connectorName: string;
  providerId: ConnectorProviderId;
  targetEntity: ConnectorTargetEntity;
  mode: 'INITIAL' | 'INCREMENTAL' | 'WEBHOOK' | 'PREVIEW';
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'AUTH_ERROR' | 'RATE_LIMITED';
  startedAt: string;
  completedAt: string;
  fetchedCount: number;
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  conflictCount: number;
  cursorBefore?: string;
  cursorAfter?: string;
  errorSummary?: string;
  errorsSample: ConnectorSyncErrorItem[];
  triggeredBy: string;
  createdAt?: unknown;
}

export interface ConnectorWebhookEvent {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  connectorId: string;
  eventId: string;
  eventType: string;
  signatureVerified: boolean;
  status: 'PROCESSED' | 'DUPLICATE_IGNORED' | 'REJECTED_SIGNATURE' | 'FAILED';
  recordCount: number;
  receivedAt: string;
  errorMessage?: string;
  createdAt?: unknown;
}

export interface ConnectorPreviewResult {
  connectorId: string;
  targetEntity: ConnectorTargetEntity;
  detectedHeaders: string[];
  normalizedRecords: Array<Record<string, unknown> & { _sourceSystemId: string; _action: 'ADD' | 'UPDATE' | 'SKIP' }>;
  conflicts: ConnectorSyncErrorItem[];
  errors: ConnectorSyncErrorItem[];
  summary: {
    totalRows: number;
    validRows: number;
    toAdd: number;
    toUpdate: number;
    toSkipDuplicate: number;
    failedRows: number;
    conflictRows: number;
  };
}

// --- Module 12: Business Decision Memory ---

export type DecisionCategory =
  | 'FINANCIAL'
  | 'INVENTORY'
  | 'CUSTOMER'
  | 'OPERATIONS'
  | 'MARKETING'
  | 'SUPPLIER'
  | 'EXPANSION'
  | 'TECHNOLOGY'
  | 'STRATEGIC';

export type DecisionStatus =
  | 'PROPOSED'
  | 'APPROVED'
  | 'IN_EXECUTION'
  | 'MONITORING'
  | 'REVIEWED'
  | 'ARCHIVED';

export type DecisionVerdict =
  | 'PENDING'
  | 'SUCCESSFUL'
  | 'UNSUCCESSFUL'
  | 'MIXED'
  | 'INCONCLUSIVE';

export interface BusinessDecision {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  title: string;
  category: DecisionCategory;
  description: string;
  problemStatement: string;
  expectedOutcomeSummary: string;
  decisionDate: string;
  decisionOwnerUid: string;
  decisionOwnerLabel: string;
  businessUnit: string;
  status: DecisionStatus;
  verdict: DecisionVerdict;
  followUpDate: string;
  nextReviewDate: string;
  retentionPolicyDays: number;
  version: number;
  linkedEntityRefs: Array<{ entityType: string; entityId: string; label: string }>;
  linkedRiskAlertIds: string[];
  linkedScenarioIds: string[];
  linkedRecommendationIds: string[];
  linkedPreviousDecisionIds: string[];
  latestSnapshotId?: string;
  aiSummary?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecisionEvidenceRecord {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  evidenceType: 'FINANCIAL_METRIC' | 'SCENARIO' | 'RISK_ALERT' | 'REPORT' | 'SUPPLIER_RECORD' | 'CUSTOMER_RECORD' | 'INVENTORY_RECORD' | 'AI_RECOMMENDATION' | 'EXTERNAL_DOC';
  title: string;
  sourceRefId: string;
  summary: string;
  metricValue?: number;
  metricUnit?: string;
  recordedAt: string;
  addedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecisionAssumption {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  statement: string;
  category: 'DEMAND' | 'COST' | 'SUPPLIER' | 'PRICING' | 'TIMELINE' | 'CAPACITY' | 'OTHER';
  confidenceLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  validationStatus: 'UNVERIFIED' | 'VALIDATED' | 'INVALIDATED' | 'PARTIAL';
  validationNotes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecisionAlternative {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  title: string;
  description: string;
  estimatedUpside: string;
  estimatedRisk: string;
  rejectionReason: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecisionSnapshot {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  snapshotVersion: number;
  capturedAt: string;
  capturedBy: string;
  metrics: {
    revenue: number;
    grossProfit: number;
    operatingExpenses: number;
    operatingProfit: number;
    inventoryValue: number;
    overdueReceivables: number;
    customerCount: number;
    supplierCount: number;
    openRiskCount: number;
    cashPosition: number | null;
  };
  openRiskTitles: string[];
  dataCompletenessNote: string;
  createdAt?: unknown;
}

export interface DecisionOutcomeMetric {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  metricKey: 'REVENUE' | 'OPERATING_PROFIT' | 'OPERATING_EXPENSES' | 'GROSS_MARGIN_PCT' | 'INVENTORY_VALUE' | 'OVERDUE_RECEIVABLES' | 'CUSTOMERS_ACTIVE' | 'CUSTOM';
  metricLabel: string;
  unit: 'CURRENCY' | 'PERCENT' | 'COUNT' | 'DAYS';
  expectedValue: number;
  baselineValue: number;
  actualValue: number | null;
  varianceAbsolute: number | null;
  variancePct: number | null;
  measurementDate?: string;
  status: 'AWAITING_ACTUAL' | 'ON_TARGET' | 'EXCEEDED' | 'BELOW_TARGET';
  sourceNote: string;
  recordedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecisionReview {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  decisionTitle: string;
  reviewerUid: string;
  reviewerLabel: string;
  scheduledDate: string;
  completedDate?: string;
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE';
  verdict: DecisionVerdict;
  assessmentNotes: string;
  unexpectedConsequences?: string;
  confoundingFactorsNote: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecisionLesson {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  decisionTitle: string;
  category: DecisionCategory;
  patternType: 'REPEATED_SUCCESS' | 'REPEATED_FAILURE' | 'INCORRECT_ASSUMPTION' | 'UNDERESTIMATED_COST' | 'OVEROPTIMISTIC_FORECAST' | 'UNEXPECTED_CONSEQUENCE';
  title: string;
  summary: string;
  supportingMetricsNote: string;
  confoundingCaveat: string;
  actionableGuidance: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DecisionHistoryEntry {
  id: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  decisionId: string;
  version: number;
  eventType: 'CREATED' | 'UPDATED' | 'EVIDENCE_ADDED' | 'ASSUMPTION_UPDATED' | 'SNAPSHOT_CAPTURED' | 'OUTCOME_RECORDED' | 'REVIEWED' | 'ARCHIVED';
  actorUid: string;
  actorLabel: string;
  summary: string;
  previousStateSummary?: string;
  recordedAt: string;
  createdAt?: unknown;
}

// --- Final System Integration: Unified Event Bus & Cross-Module UX Types ---

export type BusinessEventType =
  | 'sales.record.created'
  | 'inventory.stock.updated'
  | 'supplier.delivery.delayed'
  | 'invoice.overdue.detected'
  | 'risk.alert.created'
  | 'scenario.completed'
  | 'workflow.approval.requested'
  | 'decision.recorded'
  | 'connector.sync.completed';

export interface BusinessEvent {
  id: string;
  eventId: string;
  workspaceId: string;
  ownerId: string;
  authorizedUids: string[];
  eventType: BusinessEventType;
  sourceEntity: string;
  sourceEntityId: string;
  timestamp: string;
  payload: Record<string, unknown>;
  version: string;
  correlationId: string;
  idempotencyKey: string;
  processingStatus: 'PROCESSED' | 'DUPLICATE_IGNORED';
  reactionsTriggered: string[];
  actorUid: string;
  createdAt?: unknown;
}

export interface UnifiedNotificationItem {
  id: string;
  kind:
    | 'RISK_ALERT'
    | 'APPROVAL_WORKFLOW'
    | 'APPROVAL_RECOMMENDATION'
    | 'DECISION_REVIEW'
    | 'CONNECTOR_ERROR'
    | 'KG_CONFLICT';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  summary: string;
  targetRoute: string;
  timestamp: string;
  sourceId: string;
}

export interface GlobalSearchResultItem {
  id: string;
  kind:
    | 'NAVIGATION'
    | 'PRODUCT'
    | 'CUSTOMER'
    | 'SUPPLIER'
    | 'RISK'
    | 'DECISION'
    | 'WORKFLOW'
    | 'CONNECTOR'
    | 'KNOWLEDGE_ENTITY'
    | 'INVOICE';
  title: string;
  subtitle: string;
  targetRoute: string;
  kgFocusHint?: string;
}


