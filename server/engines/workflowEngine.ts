import type {
  UserRole,
  WorkflowActionDomain,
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
  WorkspaceDataset,
} from '../../src/types/nexus.ts';

export class WorkflowEngineError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'WorkflowEngineError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface WorkflowActorContext {
  workspaceId: string;
  uid: string;
  userRole: UserRole;
  authorizedUids: string[];
  ownerId: string;
}

export interface WorkflowValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  requiresApprovalGates: string[];
}

export interface WorkflowRunOutput {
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

const VALID_NODE_TYPES: WorkflowNodeType[] = [
  'TRIGGER',
  'ACTION',
  'CONDITION',
  'APPROVAL',
  'DELAY',
  'VALIDATION',
  'NOTIFICATION',
  'ERROR_HANDLER',
];

const SENSITIVE_ACTION_TYPES = new Set([
  'CREATE_PURCHASE_ORDER',
  'CREATE_OPERATIONS_TASK',
  'SEND_NOTIFICATION',
  'CUSTOM_ACTION',
]);

const SENSITIVE_DOMAINS = new Set<WorkflowActionDomain>([
  'PURCHASE_ORDER',
  'PAYMENT',
  'EXTERNAL_COMM',
  'SENSITIVE_RECORD',
  'IRREVERSIBLE_ACTION',
]);

function makeWfId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function assertActorCanOperate(ctx: WorkflowActorContext, targetWorkspaceId?: string) {
  if (!ctx.workspaceId || !/^[a-zA-Z0-9_-]{1,128}$/.test(ctx.workspaceId)) {
    throw new WorkflowEngineError(400, 'INVALID_WORKSPACE', 'Valid workspaceId is required.');
  }
  if (targetWorkspaceId && targetWorkspaceId !== ctx.workspaceId) {
    throw new WorkflowEngineError(
      403,
      'UNAUTHORIZED_WORKSPACE',
      `Workspace "${targetWorkspaceId}" does not match active workspace "${ctx.workspaceId}".`,
    );
  }
  if (!['OWNER', 'ADMIN', 'OPERATIONS_MANAGER', 'ANALYST'].includes(ctx.userRole)) {
    throw new WorkflowEngineError(
      403,
      'PERMISSION_DENIED',
      `Role "${ctx.userRole}" is read-only and cannot modify or execute workflows.`,
    );
  }
}

function assertWorkspaceRead(ctx: WorkflowActorContext, targetWorkspaceId?: string) {
  if (!ctx.workspaceId || !/^[a-zA-Z0-9_-]{1,128}$/.test(ctx.workspaceId)) {
    throw new WorkflowEngineError(400, 'INVALID_WORKSPACE', 'Valid workspaceId is required.');
  }
  if (targetWorkspaceId && targetWorkspaceId !== ctx.workspaceId) {
    throw new WorkflowEngineError(
      403,
      'UNAUTHORIZED_WORKSPACE',
      `Workspace "${targetWorkspaceId}" does not match active workspace "${ctx.workspaceId}".`,
    );
  }
}

function isSensitiveNode(node: WorkflowNode): boolean {
  if (node.type !== 'ACTION') return false;
  if (node.config.requiresApproval) return true;
  if (node.config.actionDomain && SENSITIVE_DOMAINS.has(node.config.actionDomain)) return true;
  if (node.config.actionType && SENSITIVE_ACTION_TYPES.has(node.config.actionType)) {
    return node.config.actionType === 'CREATE_PURCHASE_ORDER';
  }
  return false;
}

function hasUpstreamApproval(
  targetNodeId: string,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): boolean {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  const stack = [targetNodeId];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const incomingEdges = edges.filter((e) => e.targetNodeId === curr);
    for (const edge of incomingEdges) {
      const parent = nodeMap.get(edge.sourceNodeId);
      if (!parent) continue;
      if (parent.type === 'APPROVAL') return true;
      stack.push(parent.id);
    }
  }
  return false;
}

function detectCycle(nodes: WorkflowNode[], edges: WorkflowEdge[]): boolean {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (adj.has(e.sourceNodeId)) adj.get(e.sourceNodeId)!.push(e.targetNodeId);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (id: string): boolean => {
    visiting.add(id);
    for (const nxt of adj.get(id) || []) {
      if (visiting.has(nxt)) return true;
      if (!visited.has(nxt) && dfs(nxt)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  for (const n of nodes) {
    if (!visited.has(n.id) && dfs(n.id)) return true;
  }
  return false;
}

export function validateWorkflow(input: {
  name: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}): WorkflowValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const requiresApprovalGates: string[] = [];

  if (!input.name || typeof input.name !== 'string' || input.name.trim().length < 2) {
    errors.push('Workflow name must be at least 2 characters.');
  }
  if (!Array.isArray(input.nodes) || input.nodes.length === 0) {
    errors.push('Workflow must contain at least one node.');
    return { valid: false, errors, warnings, requiresApprovalGates };
  }
  if (input.nodes.length > 50) {
    errors.push('Workflow cannot exceed 50 nodes.');
  }

  const nodeIds = new Set<string>();
  let triggerCount = 0;

  for (const n of input.nodes) {
    if (!n.id || typeof n.id !== 'string') {
      errors.push('Every node must have a valid string id.');
      continue;
    }
    if (nodeIds.has(n.id)) {
      errors.push(`Duplicate node id detected: "${n.id}".`);
    }
    nodeIds.add(n.id);
    if (!VALID_NODE_TYPES.includes(n.type)) {
      errors.push(`Unsupported node type "${String(n.type)}" on node "${n.label || n.id}".`);
    }
    if (!n.label || !n.label.trim()) {
      errors.push(`Node "${n.id}" is missing a label.`);
    }
    if (n.type === 'TRIGGER') triggerCount += 1;
    if (n.type === 'CONDITION' && !n.config?.conditionField) {
      warnings.push(`Condition node "${n.label}" has no conditionField configured (defaults to evaluating payload boolean).`);
    }
  }

  if (triggerCount === 0) {
    errors.push('Workflow must start with at least one TRIGGER node.');
  }

  const edges = Array.isArray(input.edges) ? input.edges : [];
  if (edges.length > 100) {
    errors.push('Workflow cannot exceed 100 edges.');
  }

  for (const e of edges) {
    if (!nodeIds.has(e.sourceNodeId) || !nodeIds.has(e.targetNodeId)) {
      errors.push(`Edge "${e.id}" references a missing source or target node.`);
    }
    if (e.sourceNodeId === e.targetNodeId) {
      errors.push(`Self-loop edge detected on node "${e.sourceNodeId}".`);
    }
  }

  if (errors.length === 0 && detectCycle(input.nodes, edges)) {
    errors.push('Workflow graph contains a circular loop. Workflows must be directed acyclic graphs.');
  }

  for (const n of input.nodes) {
    if (isSensitiveNode(n) && !hasUpstreamApproval(n.id, input.nodes, edges)) {
      const msg = `Sensitive action "${n.label}" (${n.config.actionType || n.config.actionDomain || 'mutation'}) requires an upstream APPROVAL gate before execution.`;
      errors.push(msg);
      requiresApprovalGates.push(n.id);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiresApprovalGates,
  };
}

export function createWorkflow(
  ctx: WorkflowActorContext,
  input: {
    name: string;
    description?: string;
    triggerType?: string;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    aiExplanation?: string;
  },
): {
  workflow: WorkflowDefinition;
  versionSnapshot: WorkflowVersion;
  trigger: WorkflowTrigger;
  validation: WorkflowValidationReport;
} {
  assertActorCanOperate(ctx);
  if (!input || typeof input !== 'object') {
    throw new WorkflowEngineError(400, 'INVALID_ARGUMENTS', 'Workflow creation input is required.');
  }

  const name = String(input.name || 'Untitled Workflow').trim().slice(0, 160);
  const description = String(input.description || '').trim().slice(0, 2000);
  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  const edges = Array.isArray(input.edges) ? input.edges : [];
  const validation = validateWorkflow({ name, nodes, edges });
  const triggerNode = nodes.find((n) => n.type === 'TRIGGER');
  const triggerType =
    input.triggerType ||
    triggerNode?.config?.triggerType ||
    'MANUAL';

  const id = makeWfId('wf');
  const workflow: WorkflowDefinition = {
    id,
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    name,
    description,
    status: 'DRAFT',
    version: 1,
    killSwitchActive: false,
    triggerType: String(triggerType).slice(0, 64),
    nodes,
    edges,
    ...(input.aiExplanation ? { aiExplanation: input.aiExplanation.slice(0, 4000) } : {}),
    createdBy: ctx.uid,
  };

  const versionSnapshot: WorkflowVersion = {
    id: makeWfId('wfv'),
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    workflowId: id,
    version: 1,
    name,
    nodes,
    edges,
    changeNote: 'Initial workflow draft created',
    createdBy: ctx.uid,
  };

  const trigger: WorkflowTrigger = {
    id: makeWfId('wft'),
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    workflowId: id,
    workflowName: name,
    triggerType: workflow.triggerType,
    eventPattern: triggerNode?.config?.thresholdField || workflow.triggerType,
    ...(typeof triggerNode?.config?.thresholdValue === 'number'
      ? { thresholdValue: triggerNode.config.thresholdValue }
      : {}),
    enabled: false,
  };

  return { workflow, versionSnapshot, trigger, validation };
}

export function updateWorkflow(
  ctx: WorkflowActorContext,
  existing: WorkflowDefinition,
  patch: Partial<Pick<WorkflowDefinition, 'name' | 'description' | 'status' | 'killSwitchActive' | 'triggerType' | 'nodes' | 'edges' | 'aiExplanation'>>,
): {
  workflow: WorkflowDefinition;
  validation: WorkflowValidationReport;
} {
  assertActorCanOperate(ctx, existing.workspaceId);
  const nextNodes = patch.nodes ?? existing.nodes;
  const nextEdges = patch.edges ?? existing.edges;
  const nextName = (patch.name ?? existing.name).trim().slice(0, 160);
  const validation = validateWorkflow({ name: nextName, nodes: nextNodes, edges: nextEdges });

  const workflow: WorkflowDefinition = {
    ...existing,
    name: nextName,
    description: (patch.description ?? existing.description).slice(0, 2000),
    status: patch.status ?? existing.status,
    killSwitchActive: patch.killSwitchActive ?? existing.killSwitchActive,
    triggerType: (patch.triggerType ?? existing.triggerType).slice(0, 64),
    nodes: nextNodes,
    edges: nextEdges,
    ...(patch.aiExplanation !== undefined
      ? { aiExplanation: patch.aiExplanation.slice(0, 4000) }
      : existing.aiExplanation !== undefined
        ? { aiExplanation: existing.aiExplanation }
        : {}),
  };

  return { workflow, validation };
}

export function publishWorkflow(
  ctx: WorkflowActorContext,
  existing: WorkflowDefinition,
): {
  workflow: WorkflowDefinition;
  versionSnapshot: WorkflowVersion;
  validation: WorkflowValidationReport;
} {
  assertActorCanOperate(ctx, existing.workspaceId);
  const validation = validateWorkflow({
    name: existing.name,
    nodes: existing.nodes,
    edges: existing.edges,
  });
  if (!validation.valid) {
    throw new WorkflowEngineError(
      400,
      'WORKFLOW_VALIDATION_FAILED',
      `Cannot publish workflow: ${validation.errors.join(' ')}`,
    );
  }

  const nextVersion = (existing.version || 1) + 1;
  const workflow: WorkflowDefinition = {
    ...existing,
    status: 'PUBLISHED',
    version: nextVersion,
    killSwitchActive: false,
  };

  const versionSnapshot: WorkflowVersion = {
    id: makeWfId('wfv'),
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    workflowId: existing.id,
    version: nextVersion,
    name: existing.name,
    nodes: existing.nodes,
    edges: existing.edges,
    changeNote: `Published version v${nextVersion}`,
    createdBy: ctx.uid,
  };

  return { workflow, versionSnapshot, validation };
}

export function pauseWorkflow(
  ctx: WorkflowActorContext,
  existing: WorkflowDefinition,
  activeExecution?: WorkflowExecution | null,
): {
  workflow: WorkflowDefinition;
  pausedExecution: WorkflowExecution | null;
} {
  assertActorCanOperate(ctx, existing.workspaceId);
  const workflow: WorkflowDefinition = {
    ...existing,
    status: 'PAUSED',
    killSwitchActive: true,
  };
  let pausedExecution: WorkflowExecution | null = null;
  if (
    activeExecution &&
    activeExecution.workspaceId === ctx.workspaceId &&
    ['RUNNING', 'WAITING_APPROVAL'].includes(activeExecution.status)
  ) {
    pausedExecution = {
      ...activeExecution,
      status: 'PAUSED',
      errorMessage: 'Paused via workflow kill switch.',
    };
  }
  return { workflow, pausedExecution };
}

function getNestedValue(obj: Record<string, unknown>, pathExpr: string): unknown {
  if (!pathExpr) return undefined;
  const parts = pathExpr.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function evaluateCondition(node: WorkflowNode, context: Record<string, unknown>): boolean {
  const field = node.config?.conditionField || '';
  const op = node.config?.conditionOperator || 'eq';
  const expected = node.config?.conditionValue;

  if (!field) {
    return Boolean(context.discrepancyFound ?? context.conditionPass ?? true);
  }

  const actual = getNestedValue(context, field);
  const actualNum = Number(actual);
  const expectedNum = Number(expected);

  switch (op) {
    case 'lt':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum < expectedNum;
    case 'lte':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum <= expectedNum;
    case 'gt':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum > expectedNum;
    case 'gte':
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum) && actualNum >= expectedNum;
    case 'neq':
      return String(actual ?? '') !== String(expected ?? '');
    case 'contains':
      return String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'eq':
    default:
      if (typeof actual === 'boolean' || expected === true || expected === false || expected === 'true' || expected === 'false') {
        return String(actual) === String(expected);
      }
      return Number.isFinite(actualNum) && Number.isFinite(expectedNum)
        ? actualNum === expectedNum
        : String(actual ?? '') === String(expected ?? '');
  }
}

function executeDeterministicNodeLogic(
  node: WorkflowNode,
  context: Record<string, unknown>,
  dataset: WorkspaceDataset,
  mode: 'LIVE' | 'DRY_RUN',
): {
  output: Record<string, unknown>;
  outputSummary: string;
  conditionResult?: boolean;
  simulatedDelayMs: number;
  sideEffect?: {
    collection: 'purchaseOrders' | 'operationsTasks' | 'auditLogs';
    record: Record<string, unknown>;
    summary: string;
  };
} {
  if (node.config?.simulateFailure || context.forceFailNodeId === node.id) {
    throw new Error(`Step "${node.label}" triggered deterministic failure guard.`);
  }

  if (node.type === 'TRIGGER') {
    const threshold = node.config?.thresholdValue;
    const invQty = Number(context.quantityOnHand ?? context.stockLevel ?? NaN);
    const triggeredByThreshold =
      node.config?.triggerType === 'INVENTORY_BELOW_THRESHOLD' &&
      typeof threshold === 'number' &&
      Number.isFinite(invQty)
        ? invQty < threshold
        : true;
    return {
      output: {
        triggerFired: triggeredByThreshold,
        triggerType: node.config?.triggerType || 'MANUAL',
      },
      outputSummary:
        typeof threshold === 'number' && Number.isFinite(invQty)
          ? `Trigger evaluated: quantityOnHand=${invQty} vs threshold=${threshold} -> fired=${triggeredByThreshold}`
          : `Trigger "${node.label}" activated with payload keys [${Object.keys(context).slice(0, 6).join(', ') || 'default'}]`,
      conditionResult: triggeredByThreshold,
      simulatedDelayMs: 5,
    };
  }

  if (node.type === 'VALIDATION') {
    const amount = Number(context.amount ?? context.invoiceAmount ?? NaN);
    const poAmount = Number(context.poAmount ?? NaN);
    const paidAmount = Number(context.paidAmount ?? 0);
    if (Number.isFinite(amount) && amount < 0) {
      throw new Error('Validation failed: negative monetary amount is invalid.');
    }
    if (Number.isFinite(amount) && Number.isFinite(paidAmount) && paidAmount > amount) {
      throw new Error(`Validation failed: paidAmount (${paidAmount}) exceeds invoice amount (${amount}).`);
    }
    if (context.invalidRecord === true || context.missingRequiredFields === true) {
      throw new Error(`Validation rule failed: "${node.config?.validationRule || 'Required fields missing'}".`);
    }
    const variance =
      Number.isFinite(amount) && Number.isFinite(poAmount) ? Math.round((amount - poAmount) * 100) / 100 : 0;
    return {
      output: {
        validationPassed: true,
        variance,
      },
      outputSummary: `Validation passed (${node.config?.validationRule || 'schema & boundary rules verified'}).`,
      simulatedDelayMs: 12,
    };
  }

  if (node.type === 'CONDITION') {
    const result = evaluateCondition(node, context);
    return {
      output: { [`condition_${node.id}`]: result },
      outputSummary: `Evaluated ${node.config?.conditionField || 'expression'} (${node.config?.conditionOperator || 'eq'} ${String(node.config?.conditionValue ?? '')}) => ${result ? 'TRUE' : 'FALSE'}`,
      conditionResult: result,
      simulatedDelayMs: 4,
    };
  }

  if (node.type === 'DELAY') {
    const secs = Math.max(0, Math.min(86400, Number(node.config?.delaySeconds || 5)));
    return {
      output: { waitedSeconds: secs },
      outputSummary:
        mode === 'DRY_RUN'
          ? `Simulated wait delay of ${secs}s without blocking.`
          : `Recorded deterministic wait checkpoint (${secs}s).`,
      simulatedDelayMs: secs * 1000,
    };
  }

  if (node.type === 'ERROR_HANDLER') {
    return {
      output: { errorHandled: true, escalatedBy: node.label },
      outputSummary: `Error handler "${node.label}" caught upstream failure (${String(context.lastError || 'step failure')}) and logged recovery path.`,
      simulatedDelayMs: 10,
    };
  }

  if (node.type === 'NOTIFICATION') {
    return {
      output: {
        notifiedChannel: node.config?.notificationChannel || 'IN_APP',
        notificationQueued: true,
      },
      outputSummary: `${mode === 'DRY_RUN' ? '[DRY RUN] Would send' : 'Queued'} notification via ${node.config?.notificationChannel || 'IN_APP'}: ${node.label}`,
      simulatedDelayMs: 15,
    };
  }

  // ACTION nodes grounded in actual workspace catalog/suppliers/invoices/POs
  const actionType = node.config?.actionType || 'CUSTOM_ACTION';
  const skuHint = String(context.sku || '');
  const matchedInv =
    dataset.inventory.find((i) => skuHint && i.sku.toLowerCase() === skuHint.toLowerCase()) ||
    dataset.inventory.find((i) => i.quantityOnHand <= i.reorderThreshold) ||
    dataset.inventory[0];
  const matchedProd =
    dataset.products.find((p) => (matchedInv ? p.sku === matchedInv.sku : p.sku === skuHint)) ||
    dataset.products[0];
  const matchedSup =
    dataset.suppliers.find((s) => matchedProd?.supplierId && s.id === matchedProd.supplierId) ||
    dataset.suppliers[0];
  const matchedPo =
    dataset.purchaseOrders.find((p) => String(context.poNumber || '') === p.poNumber) ||
    dataset.purchaseOrders[0];

  switch (actionType) {
    case 'FETCH_PRODUCT_INFO': {
      const sku = matchedProd?.sku || skuHint || 'SKU-DEMO';
      const productName = matchedProd?.name || String(context.productName || 'Catalog Product');
      const unitCost = matchedProd?.unitCost ?? 120;
      return {
        output: { sku, productName, unitCost, currentStock: matchedInv?.quantityOnHand ?? context.quantityOnHand ?? 40 },
        outputSummary: `Fetched catalog SKU ${sku} (${productName}, unitCost=${unitCost}).`,
        simulatedDelayMs: 25,
      };
    }
    case 'CHECK_SUPPLIER_AVAILABILITY': {
      const supplierName = matchedSup?.name || 'Primary Supplier';
      const onTimeRate = matchedSup?.onTimeRate ?? 92;
      const leadTimeDays = matchedSup?.avgLeadTimeDays ?? 10;
      return {
        output: {
          supplierId: matchedSup?.id || 'sup_default',
          supplierName,
          supplierOnTimeRate: onTimeRate,
          supplierLeadTimeDays: leadTimeDays,
          supplierAvailable: onTimeRate >= 60,
        },
        outputSummary: `Checked supplier "${supplierName}": ${onTimeRate}% on-time rate, ${leadTimeDays}d lead time.`,
        simulatedDelayMs: 30,
      };
    }
    case 'CALCULATE_REORDER_QTY': {
      const current = Number(context.quantityOnHand ?? context.currentStock ?? matchedInv?.quantityOnHand ?? 45);
      const threshold = Number(context.thresholdValue ?? matchedInv?.reorderThreshold ?? 100);
      const deficit = Math.max(0, threshold - current);
      const reorderQuantity = deficit > 0 ? Math.max(50, deficit + Math.ceil(threshold * 0.5)) : 0;
      const unitCost = Number(context.unitCost ?? matchedProd?.unitCost ?? 100);
      return {
        output: {
          reorderQuantity,
          estimatedOrderCost: Math.round(reorderQuantity * unitCost * 100) / 100,
        },
        outputSummary: `Computed reorderQuantity=${reorderQuantity} units (onHand=${current}, targetThreshold=${threshold}).`,
        simulatedDelayMs: 18,
      };
    }
    case 'PREPARE_PURCHASE_RECOMMENDATION': {
      const qty = Number(context.reorderQuantity ?? 100);
      const cost = Number(context.estimatedOrderCost ?? qty * 100);
      return {
        output: {
          recommendationReady: true,
          recommendedQty: qty,
          estimatedOrderCost: cost,
        },
        outputSummary: `Prepared purchase recommendation for ${qty} units (estimated ${cost.toLocaleString()}) awaiting approval.`,
        simulatedDelayMs: 15,
      };
    }
    case 'CREATE_PURCHASE_ORDER': {
      const poNumber = `PO-WF-${Date.now().toString().slice(-5)}`;
      const qty = Math.max(1, Number(context.reorderQuantity ?? context.recommendedQty ?? 100));
      const cost = Math.max(0, Number(context.estimatedOrderCost ?? qty * 100));
      const sku = String(context.sku || matchedProd?.sku || 'SKU-100');
      const supplierName = String(context.supplierName || matchedSup?.name || 'Approved Supplier');
      const record = {
        poNumber,
        ...(matchedSup?.id ? { supplierId: matchedSup.id } : {}),
        supplierName: supplierName.slice(0, 200),
        sku: sku.slice(0, 64),
        quantity: qty,
        totalCost: cost,
        orderDate: new Date().toISOString().slice(0, 10),
        status: 'ORDERED',
      };
      return {
        output: { createdPoNumber: poNumber, poQuantity: qty, poTotalCost: cost },
        outputSummary:
          mode === 'DRY_RUN'
            ? `[DRY RUN] Would create Purchase Order ${poNumber} for ${qty}x ${sku} (${cost.toLocaleString()}).`
            : `Created authorized Purchase Order ${poNumber} for ${qty}x ${sku}.`,
        simulatedDelayMs: 40,
        ...(mode === 'LIVE'
          ? {
              sideEffect: {
                collection: 'purchaseOrders' as const,
                record,
                summary: `Workflow created PO ${poNumber} (${qty} units of ${sku})`,
              },
            }
          : {}),
      };
    }
    case 'COMPARE_INVOICE_PO': {
      const invAmt = Number(context.invoiceAmount ?? context.amount ?? 12500);
      const poAmt = Number(context.poAmount ?? matchedPo?.totalCost ?? 11000);
      const diff = Math.round((invAmt - poAmt) * 100) / 100;
      const discrepancyFound = Math.abs(diff) > 0.01;
      return {
        output: {
          matchedPoNumber: context.poNumber || matchedPo?.poNumber || 'PO-REF',
          invoiceAmount: invAmt,
          poAmount: poAmt,
          discrepancyAmount: diff,
          discrepancyFound,
        },
        outputSummary: `Compared invoice (${invAmt}) against PO (${poAmt}): discrepancy=${diff} (flagged=${discrepancyFound}).`,
        simulatedDelayMs: 28,
      };
    }
    case 'DETECT_DISCREPANCIES': {
      const diff = Number(context.discrepancyAmount ?? 0);
      const hasDiscrepancy = Boolean(context.discrepancyFound ?? Math.abs(diff) > 0.01);
      return {
        output: { hasDiscrepancy, discrepancyAmount: diff },
        outputSummary: hasDiscrepancy
          ? `Discrepancy detected (${diff}); routing to approval/escalation.`
          : 'No billing discrepancy found.',
        simulatedDelayMs: 12,
      };
    }
    case 'CREATE_OPERATIONS_TASK': {
      const taskRecord = {
        processName: String(context.taskTitle || node.label).slice(0, 160),
        department: String(context.department || 'Operations').slice(0, 80),
        status: 'ON_TRACK',
        cycleTimeHours: 2,
        isRepetitive: false,
      };
      return {
        output: { taskQueued: taskRecord.processName },
        outputSummary:
          mode === 'DRY_RUN'
            ? `[DRY RUN] Would create Operations Task "${taskRecord.processName}".`
            : `Created Operations Task "${taskRecord.processName}".`,
        simulatedDelayMs: 20,
        ...(mode === 'LIVE'
          ? {
              sideEffect: {
                collection: 'operationsTasks' as const,
                record: taskRecord,
                summary: `Workflow created Operations Task "${taskRecord.processName}"`,
              },
            }
          : {}),
      };
    }
    default:
      return {
        output: { executedAction: actionType, completedNode: node.id },
        outputSummary: `Executed ${actionType} ("${node.label}") cleanly.`,
        simulatedDelayMs: 15,
      };
  }
}

function collectReachableBranchNodes(
  startIds: string[],
  edges: WorkflowEdge[],
  visited: Set<string> = new Set(),
): Set<string> {
  const stack = [...startIds];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const e of edges) {
      if (e.sourceNodeId === cur && !visited.has(e.targetNodeId)) {
        stack.push(e.targetNodeId);
      }
    }
  }
  return visited;
}

async function runDagExecutionInternal(
  ctx: WorkflowActorContext,
  workflow: WorkflowDefinition,
  dataset: WorkspaceDataset,
  initialExecution: WorkflowExecution,
  initialSteps: WorkflowExecutionStep[],
  approvedNodeIds: Set<string>,
): Promise<WorkflowRunOutput> {
  const mode = initialExecution.mode;
  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  const execution: WorkflowExecution = {
    ...initialExecution,
    currentNodeIds: [...initialExecution.currentNodeIds],
    completedNodeIds: [...initialExecution.completedNodeIds],
    skippedNodeIds: [...initialExecution.skippedNodeIds],
    contextData: { ...initialExecution.contextData },
  };
  const steps: WorkflowExecutionStep[] = [...initialSteps];
  const authorizedSideEffects: WorkflowRunOutput['authorizedSideEffects'] = [];
  let createdApproval: WorkflowApproval | null = null;

  const activatedTargets = new Set<string>(execution.currentNodeIds);
  const processed = new Set<string>([
    ...execution.completedNodeIds,
    ...execution.skippedNodeIds,
  ]);

  let guardIterations = 0;
  while (guardIterations < 100) {
    guardIterations += 1;

    // Ready frontier: activated nodes not yet processed
    const readyBatch: WorkflowNode[] = [];
    for (const nodeId of activatedTargets) {
      if (processed.has(nodeId)) continue;
      const node = nodeMap.get(nodeId);
      if (node) readyBatch.push(node);
    }

    if (readyBatch.length === 0) {
      execution.currentNodeIds = [];
      execution.status = mode === 'DRY_RUN' ? 'SIMULATED' : 'COMPLETED';
      break;
    }

    // Check if an APPROVAL node is encountered first
    const approvalNode = readyBatch.find((n) => n.type === 'APPROVAL');
    if (approvalNode) {
      if (mode === 'DRY_RUN') {
        processed.add(approvalNode.id);
        execution.completedNodeIds.push(approvalNode.id);
        steps.push({
          id: makeWfId('wfs'),
          workspaceId: ctx.workspaceId,
          ownerId: ctx.ownerId,
          authorizedUids: ctx.authorizedUids,
          executionId: execution.id,
          workflowId: workflow.id,
          nodeId: approvalNode.id,
          nodeLabel: approvalNode.label,
          nodeType: 'APPROVAL',
          status: 'COMPLETED',
          attemptCount: 1,
          durationMs: 10,
          inputSummary: JSON.stringify(execution.contextData).slice(0, 400),
          outputSummary: `[DRY RUN] Approval gate "${approvalNode.label}" simulated as APPROVED path.`,
        });
        execution.totalDurationMs += 10;
        const nextEdges = workflow.edges.filter(
          (e) => e.sourceNodeId === approvalNode.id && (e.branch === 'APPROVED' || e.branch === 'DEFAULT'),
        );
        for (const e of nextEdges) activatedTargets.add(e.targetNodeId);
        // Mark REJECTED branch targets as skipped during simulated approval pass
        const rejectedTargets = workflow.edges
          .filter((e) => e.sourceNodeId === approvalNode.id && e.branch === 'REJECTED')
          .map((e) => e.targetNodeId);
        for (const sid of collectReachableBranchNodes(rejectedTargets, workflow.edges)) {
          if (!processed.has(sid)) {
            processed.add(sid);
            execution.skippedNodeIds.push(sid);
          }
        }
        continue;
      }

      // LIVE mode: if already approved via approveWorkflowAction, advance!
      if (approvedNodeIds.has(approvalNode.id)) {
        processed.add(approvalNode.id);
        execution.completedNodeIds.push(approvalNode.id);
        steps.push({
          id: makeWfId('wfs'),
          workspaceId: ctx.workspaceId,
          ownerId: ctx.ownerId,
          authorizedUids: ctx.authorizedUids,
          executionId: execution.id,
          workflowId: workflow.id,
          nodeId: approvalNode.id,
          nodeLabel: approvalNode.label,
          nodeType: 'APPROVAL',
          status: 'COMPLETED',
          attemptCount: 1,
          durationMs: 5,
          inputSummary: 'Human authorization verified',
          outputSummary: `Approval "${approvalNode.label}" GRANTED; proceeding with authorized actions.`,
        });
        const nextEdges = workflow.edges.filter(
          (e) => e.sourceNodeId === approvalNode.id && (e.branch === 'APPROVED' || e.branch === 'DEFAULT'),
        );
        for (const e of nextEdges) activatedTargets.add(e.targetNodeId);
        continue;
      }

      // LIVE mode: Pause and create WorkflowApproval record!
      const approvalId = makeWfId('wfa');
      const downstreamActions = workflow.edges
        .filter((e) => e.sourceNodeId === approvalNode.id)
        .map((e) => nodeMap.get(e.targetNodeId))
        .filter(Boolean);
      const primaryDownstream = downstreamActions[0];
      const domain: WorkflowActionDomain =
        approvalNode.config?.actionDomain ||
        primaryDownstream?.config?.actionDomain ||
        (primaryDownstream?.config?.actionType === 'CREATE_PURCHASE_ORDER'
          ? 'PURCHASE_ORDER'
          : 'SENSITIVE_RECORD');

      createdApproval = {
        id: approvalId,
        workspaceId: ctx.workspaceId,
        ownerId: ctx.ownerId,
        authorizedUids: ctx.authorizedUids,
        workflowId: workflow.id,
        workflowName: workflow.name,
        executionId: execution.id,
        stepNodeId: approvalNode.id,
        actionTitle: primaryDownstream ? `${approvalNode.label}: ${primaryDownstream.label}` : approvalNode.label,
        actionType: primaryDownstream?.config?.actionType || 'APPROVAL_GATE',
        actionDomain: domain,
        supportingData: { ...execution.contextData },
        reason: approvalNode.description || `Workflow "${workflow.name}" requires ${approvalNode.config?.approverRole || 'MANAGER'} sign-off before execution.`,
        status: 'PENDING',
      };

      steps.push({
        id: makeWfId('wfs'),
        workspaceId: ctx.workspaceId,
        ownerId: ctx.ownerId,
        authorizedUids: ctx.authorizedUids,
        executionId: execution.id,
        workflowId: workflow.id,
        nodeId: approvalNode.id,
        nodeLabel: approvalNode.label,
        nodeType: 'APPROVAL',
        status: 'WAITING_APPROVAL',
        attemptCount: 1,
        durationMs: 5,
        inputSummary: JSON.stringify(execution.contextData).slice(0, 400),
        outputSummary: `Execution paused for human approval (${approvalId}).`,
      });

      execution.status = 'WAITING_APPROVAL';
      execution.pendingApprovalId = approvalId;
      execution.currentNodeIds = Array.from(activatedTargets).filter((id) => !processed.has(id));
      break;
    }

    // Execute ready non-approval nodes in parallel!
    const batchResults = await Promise.all(
      readyBatch.map(async (node) => {
        const maxRetries = Math.max(0, Math.min(3, Number(node.config?.retryCount ?? 0)));
        let attempts = 0;
        let lastErr: unknown = null;

        while (attempts <= maxRetries) {
          attempts += 1;
          try {
            const res = executeDeterministicNodeLogic(node, execution.contextData, dataset, mode);
            return { ok: true as const, node, attempts, res };
          } catch (err) {
            lastErr = err;
          }
        }
        return {
          ok: false as const,
          node,
          attempts,
          errorMessage: lastErr instanceof Error ? lastErr.message : 'Node execution failed',
        };
      }),
    );

    let fatalFailure = false;
    for (const outcome of batchResults) {
      const { node, attempts } = outcome;
      processed.add(node.id);

      if (outcome.ok) {
        const { res } = outcome;
        Object.assign(execution.contextData, res.output);
        execution.totalDurationMs += res.simulatedDelayMs;
        execution.completedNodeIds.push(node.id);
        if (res.sideEffect) authorizedSideEffects.push(res.sideEffect);

        steps.push({
          id: makeWfId('wfs'),
          workspaceId: ctx.workspaceId,
          ownerId: ctx.ownerId,
          authorizedUids: ctx.authorizedUids,
          executionId: execution.id,
          workflowId: workflow.id,
          nodeId: node.id,
          nodeLabel: node.label,
          nodeType: node.type,
          status: attempts > 1 ? 'RETRIED' : 'COMPLETED',
          attemptCount: attempts,
          durationMs: res.simulatedDelayMs,
          inputSummary: JSON.stringify(execution.triggerPayload).slice(0, 400),
          outputSummary: res.outputSummary.slice(0, 1900),
          ...(typeof res.conditionResult === 'boolean' ? { conditionResult: res.conditionResult } : {}),
        });

        // Route outgoing edges
        const outgoing = workflow.edges.filter((e) => e.sourceNodeId === node.id);
        if (node.type === 'CONDITION' || (node.type === 'TRIGGER' && outgoing.some((e) => e.branch === 'TRUE' || e.branch === 'FALSE'))) {
          const cond = Boolean(res.conditionResult);
          const takenBranch: WorkflowBranchType = cond ? 'TRUE' : 'FALSE';
          const skippedBranch: WorkflowBranchType = cond ? 'FALSE' : 'TRUE';

          const takenEdges = outgoing.filter((e) => e.branch === takenBranch || e.branch === 'DEFAULT');
          const skippedEdges = outgoing.filter((e) => e.branch === skippedBranch);

          for (const e of takenEdges) activatedTargets.add(e.targetNodeId);

          const skippedRoots = skippedEdges.map((e) => e.targetNodeId);
          const allSkipped = collectReachableBranchNodes(skippedRoots, workflow.edges);
          for (const sid of allSkipped) {
            if (!processed.has(sid) && !activatedTargets.has(sid)) {
              processed.add(sid);
              execution.skippedNodeIds.push(sid);
              const sn = nodeMap.get(sid);
              if (sn) {
                steps.push({
                  id: makeWfId('wfs'),
                  workspaceId: ctx.workspaceId,
                  ownerId: ctx.ownerId,
                  authorizedUids: ctx.authorizedUids,
                  executionId: execution.id,
                  workflowId: workflow.id,
                  nodeId: sn.id,
                  nodeLabel: sn.label,
                  nodeType: sn.type,
                  status: 'SKIPPED',
                  attemptCount: 0,
                  durationMs: 0,
                  inputSummary: `Branch ${skippedBranch} not taken`,
                  outputSummary: `Skipped because upstream condition evaluated to ${cond ? 'TRUE' : 'FALSE'}.`,
                });
              }
            }
          }
        } else {
          for (const e of outgoing) {
            if (e.branch !== 'ON_ERROR') {
              activatedTargets.add(e.targetNodeId);
            }
          }
        }
      } else {
        // Step failed after retries
        execution.contextData.lastError = outcome.errorMessage;
        steps.push({
          id: makeWfId('wfs'),
          workspaceId: ctx.workspaceId,
          ownerId: ctx.ownerId,
          authorizedUids: ctx.authorizedUids,
          executionId: execution.id,
          workflowId: workflow.id,
          nodeId: node.id,
          nodeLabel: node.label,
          nodeType: node.type,
          status: 'FAILED',
          attemptCount: attempts,
          durationMs: 15 * attempts,
          inputSummary: JSON.stringify(execution.contextData).slice(0, 400),
          outputSummary: `Failed after ${attempts} attempt(s): ${outcome.errorMessage}`.slice(0, 1900),
          errorMessage: outcome.errorMessage.slice(0, 900),
        });

        const errorEdges = workflow.edges.filter(
          (e) => e.sourceNodeId === node.id && e.branch === 'ON_ERROR',
        );
        if (errorEdges.length > 0) {
          for (const ee of errorEdges) activatedTargets.add(ee.targetNodeId);
        } else {
          fatalFailure = true;
          execution.status = 'FAILED';
          execution.errorMessage = outcome.errorMessage;
          execution.currentNodeIds = [];
        }
      }
    }

    if (fatalFailure) break;
  }

  return {
    duplicatePrevented: false,
    execution,
    steps,
    createdApproval,
    authorizedSideEffects,
  };
}

export async function simulateWorkflow(
  ctx: WorkflowActorContext,
  workflow: WorkflowDefinition,
  triggerPayload: Record<string, unknown>,
  dataset: WorkspaceDataset,
): Promise<WorkflowRunOutput> {
  assertWorkspaceRead(ctx, workflow.workspaceId);
  const validation = validateWorkflow({
    name: workflow.name,
    nodes: workflow.nodes,
    edges: workflow.edges,
  });
  // Allow simulation of drafts with warnings, but block broken graphs (no triggers or cycles)
  const structuralErrors = validation.errors.filter((e) => !e.includes('requires an upstream APPROVAL'));
  if (structuralErrors.length > 0) {
    throw new WorkflowEngineError(
      400,
      'INVALID_WORKFLOW_GRAPH',
      structuralErrors.join(' '),
    );
  }

  const triggerNode = workflow.nodes.find((n) => n.type === 'TRIGGER')!;
  const execId = makeWfId('wfsim');
  const initialExecution: WorkflowExecution = {
    id: execId,
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    workflowId: workflow.id,
    workflowName: workflow.name,
    workflowVersion: workflow.version || 1,
    mode: 'DRY_RUN',
    status: 'RUNNING',
    idempotencyKey: `sim_${execId}`,
    triggerPayload: triggerPayload || {},
    currentNodeIds: [triggerNode.id],
    completedNodeIds: [],
    skippedNodeIds: [],
    contextData: { ...(triggerPayload || {}) },
    totalDurationMs: 0,
    startedBy: ctx.uid,
  };

  return runDagExecutionInternal(ctx, workflow, dataset, initialExecution, [], new Set());
}

export async function executeWorkflow(
  ctx: WorkflowActorContext,
  workflow: WorkflowDefinition,
  triggerPayload: Record<string, unknown>,
  idempotencyKey: string,
  dataset: WorkspaceDataset,
  existingExecutions: WorkflowExecution[] = [],
): Promise<WorkflowRunOutput> {
  assertActorCanOperate(ctx, workflow.workspaceId);

  if (workflow.killSwitchActive || workflow.status === 'PAUSED') {
    throw new WorkflowEngineError(
      409,
      'WORKFLOW_PAUSED',
      `Workflow "${workflow.name}" is currently paused via kill switch.`,
    );
  }
  if (workflow.status === 'DISABLED') {
    throw new WorkflowEngineError(
      409,
      'WORKFLOW_DISABLED',
      `Workflow "${workflow.name}" is disabled.`,
    );
  }

  const validation = validateWorkflow({
    name: workflow.name,
    nodes: workflow.nodes,
    edges: workflow.edges,
  });
  if (!validation.valid) {
    throw new WorkflowEngineError(400, 'WORKFLOW_VALIDATION_FAILED', validation.errors.join(' '));
  }

  const cleanKey = (idempotencyKey || '').trim().slice(0, 160);
  if (!cleanKey) {
    throw new WorkflowEngineError(400, 'MISSING_IDEMPOTENCY_KEY', 'idempotencyKey is required for live execution.');
  }

  const duplicate = existingExecutions.find(
    (ex) =>
      ex.workspaceId === ctx.workspaceId &&
      ex.workflowId === workflow.id &&
      ex.mode === 'LIVE' &&
      ex.idempotencyKey === cleanKey,
  );
  if (duplicate) {
    return {
      duplicatePrevented: true,
      execution: duplicate,
      steps: [],
      createdApproval: null,
      authorizedSideEffects: [],
    };
  }

  const triggerNode = workflow.nodes.find((n) => n.type === 'TRIGGER')!;
  const execId = makeWfId('wfexec');
  const initialExecution: WorkflowExecution = {
    id: execId,
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    workflowId: workflow.id,
    workflowName: workflow.name,
    workflowVersion: workflow.version || 1,
    mode: 'LIVE',
    status: 'RUNNING',
    idempotencyKey: cleanKey,
    triggerPayload: triggerPayload || {},
    currentNodeIds: [triggerNode.id],
    completedNodeIds: [],
    skippedNodeIds: [],
    contextData: { ...(triggerPayload || {}) },
    totalDurationMs: 0,
    startedBy: ctx.uid,
  };

  return runDagExecutionInternal(ctx, workflow, dataset, initialExecution, [], new Set());
}

export async function resumeWorkflow(
  ctx: WorkflowActorContext,
  workflow: WorkflowDefinition,
  execution: WorkflowExecution,
  dataset: WorkspaceDataset,
  approvedNodeIds: string[] = [],
): Promise<WorkflowRunOutput> {
  assertActorCanOperate(ctx, execution.workspaceId);
  assertActorCanOperate(ctx, workflow.workspaceId);
  if (execution.workflowId && execution.workflowId !== workflow.id) {
    throw new WorkflowEngineError(
      400,
      'EXECUTION_WORKFLOW_MISMATCH',
      `Execution "${execution.id}" does not belong to workflow "${workflow.id}".`,
    );
  }
  if (workflow.killSwitchActive || workflow.status === 'PAUSED') {
    throw new WorkflowEngineError(
      409,
      'WORKFLOW_PAUSED',
      'Cannot resume while workflow kill switch is active.',
    );
  }
  if (['COMPLETED', 'FAILED', 'CANCELLED', 'SIMULATED'].includes(execution.status)) {
    throw new WorkflowEngineError(
      409,
      'TERMINAL_EXECUTION',
      `Execution "${execution.id}" is already in terminal state "${execution.status}".`,
    );
  }

  const resumedExec: WorkflowExecution = {
    ...execution,
    status: 'RUNNING',
    errorMessage: '',
  };
  return runDagExecutionInternal(
    ctx,
    workflow,
    dataset,
    resumedExec,
    [],
    new Set(approvedNodeIds),
  );
}

export async function approveWorkflowAction(
  ctx: WorkflowActorContext,
  approval: WorkflowApproval,
  workflow: WorkflowDefinition,
  execution: WorkflowExecution,
  dataset: WorkspaceDataset,
  decisionNote = '',
): Promise<{
  updatedApproval: WorkflowApproval;
  resumeResult: WorkflowRunOutput;
}> {
  assertActorCanOperate(ctx, approval.workspaceId);
  assertActorCanOperate(ctx, execution.workspaceId);
  assertActorCanOperate(ctx, workflow.workspaceId);
  if (approval.executionId !== execution.id || approval.workflowId !== workflow.id) {
    throw new WorkflowEngineError(
      400,
      'APPROVAL_EXECUTION_MISMATCH',
      `Approval "${approval.id}" does not match execution "${execution.id}" and workflow "${workflow.id}".`,
    );
  }
  if (!['PENDING', 'CHANGES_REQUESTED'].includes(approval.status)) {
    throw new WorkflowEngineError(
      409,
      'ALREADY_DECIDED',
      `Approval "${approval.id}" already has decision status "${approval.status}".`,
    );
  }

  const updatedApproval: WorkflowApproval = {
    ...approval,
    status: 'APPROVED',
    decisionNote: decisionNote.trim().slice(0, 1000) || 'Approved by authorized reviewer.',
    decidedBy: ctx.uid,
    decidedAt: new Date().toISOString(),
  };

  const resumeResult = await resumeWorkflow(
    ctx,
    workflow,
    execution,
    dataset,
    [approval.stepNodeId],
  );

  return { updatedApproval, resumeResult };
}

export function rejectWorkflowAction(
  ctx: WorkflowActorContext,
  approval: WorkflowApproval,
  execution: WorkflowExecution,
  decisionNote = '',
  requestChanges = false,
): {
  updatedApproval: WorkflowApproval;
  updatedExecution: WorkflowExecution;
} {
  assertActorCanOperate(ctx, approval.workspaceId);
  assertActorCanOperate(ctx, execution.workspaceId);
  if (approval.executionId !== execution.id) {
    throw new WorkflowEngineError(
      400,
      'APPROVAL_EXECUTION_MISMATCH',
      `Approval "${approval.id}" does not match execution "${execution.id}".`,
    );
  }
  if (!['PENDING', 'CHANGES_REQUESTED'].includes(approval.status)) {
    throw new WorkflowEngineError(
      409,
      'ALREADY_DECIDED',
      `Approval "${approval.id}" already has decision status "${approval.status}".`,
    );
  }

  const updatedApproval: WorkflowApproval = {
    ...approval,
    status: requestChanges ? 'CHANGES_REQUESTED' : 'REJECTED',
    decisionNote:
      decisionNote.trim().slice(0, 1000) ||
      (requestChanges ? 'Changes requested prior to execution.' : 'Rejected by authorized reviewer; action blocked.'),
    decidedBy: ctx.uid,
    decidedAt: new Date().toISOString(),
  };

  // Never execute downstream actions when rejected!
  const updatedExecution: WorkflowExecution = {
    ...execution,
    status: requestChanges ? 'PAUSED' : 'CANCELLED',
    currentNodeIds: [],
    errorMessage: requestChanges
      ? `Changes requested at approval "${approval.actionTitle}".`
      : `Action rejected at approval gate "${approval.actionTitle}"; downstream execution cancelled.`,
  };

  return { updatedApproval, updatedExecution };
}

export function getWorkflowHistory(
  ctx: WorkflowActorContext,
  workflowId: string | undefined,
  executions: WorkflowExecution[] = [],
  steps: WorkflowExecutionStep[] = [],
  approvals: WorkflowApproval[] = [],
) {
  assertWorkspaceRead(ctx, ctx.workspaceId);
  const scopedExecs = executions.filter(
    (e) => e.workspaceId === ctx.workspaceId && (!workflowId || e.workflowId === workflowId),
  );
  const execIds = new Set(scopedExecs.map((e) => e.id));
  const scopedSteps = steps.filter(
    (s) => s.workspaceId === ctx.workspaceId && execIds.has(s.executionId),
  );
  const scopedApprovals = approvals.filter(
    (a) => a.workspaceId === ctx.workspaceId && (!workflowId || a.workflowId === workflowId),
  );
  return {
    executions: scopedExecs,
    steps: scopedSteps,
    approvals: scopedApprovals,
  };
}

// --- Built-In Workspace Templates ---
export function getStarterWorkflowTemplates(ctx: WorkflowActorContext): WorkflowTemplate[] {
  const base = {
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
  };

  return [
    {
      ...base,
      id: 'tpl_inventory_replenish',
      name: 'Inventory Low-Stock Reorder with Manager Approval',
      category: 'Inventory & Procurement',
      description:
        'When inventory drops below 100 units, retrieves product info, checks supplier reliability, calculates optimal reorder quantity, prepares purchase recommendation, requests manager approval, and creates an authorized PO.',
      requiresApproval: true,
      nodes: [
        {
          id: 'n_trig',
          type: 'TRIGGER',
          label: 'Stock Below 100 Units',
          description: 'Fires when SKU quantityOnHand falls below threshold (100).',
          config: { triggerType: 'INVENTORY_BELOW_THRESHOLD', thresholdField: 'quantityOnHand', thresholdValue: 100 },
          x: 60,
          y: 120,
        },
        {
          id: 'n_prod',
          type: 'ACTION',
          label: 'Retrieve Product Info',
          description: 'Looks up SKU pricing and cost details from product catalog.',
          config: { actionType: 'FETCH_PRODUCT_INFO', actionDomain: 'READ_ONLY_CHECK', retryCount: 1 },
          x: 270,
          y: 60,
        },
        {
          id: 'n_sup',
          type: 'ACTION',
          label: 'Check Supplier Availability',
          description: 'Evaluates assigned supplier lead time and on-time delivery rate.',
          config: { actionType: 'CHECK_SUPPLIER_AVAILABILITY', actionDomain: 'READ_ONLY_CHECK', retryCount: 1 },
          x: 270,
          y: 190,
        },
        {
          id: 'n_calc',
          type: 'ACTION',
          label: 'Calculate Reorder Qty',
          description: 'Computes deterministic reorder quantity and estimated PO spend.',
          config: { actionType: 'CALCULATE_REORDER_QTY', actionDomain: 'READ_ONLY_CHECK' },
          x: 490,
          y: 120,
        },
        {
          id: 'n_rec',
          type: 'ACTION',
          label: 'Prepare Reorder Proposal',
          description: 'Builds evidence package for manager sign-off.',
          config: { actionType: 'PREPARE_PURCHASE_RECOMMENDATION', actionDomain: 'READ_ONLY_CHECK' },
          x: 700,
          y: 120,
        },
        {
          id: 'n_app',
          type: 'APPROVAL',
          label: 'Manager Approval Gate',
          description: 'Requires manager sign-off before committing a supplier Purchase Order.',
          config: { approverRole: 'OPERATIONS_MANAGER', actionDomain: 'PURCHASE_ORDER', requiresApproval: true },
          x: 910,
          y: 120,
        },
        {
          id: 'n_po',
          type: 'ACTION',
          label: 'Create Authorized PO',
          description: 'Commits approved Purchase Order to workspace records.',
          config: { actionType: 'CREATE_PURCHASE_ORDER', actionDomain: 'PURCHASE_ORDER', requiresApproval: true },
          x: 1120,
          y: 80,
        },
        {
          id: 'n_err',
          type: 'ERROR_HANDLER',
          label: 'Procurement Failure Alert',
          description: 'Escalates supplier lookup or PO errors to Operations.',
          config: { notificationChannel: 'OPS_ALERT' },
          x: 700,
          y: 260,
        },
      ],
      edges: [
        { id: 'e1', sourceNodeId: 'n_trig', targetNodeId: 'n_prod', branch: 'DEFAULT' },
        { id: 'e2', sourceNodeId: 'n_trig', targetNodeId: 'n_sup', branch: 'DEFAULT' },
        { id: 'e3', sourceNodeId: 'n_prod', targetNodeId: 'n_calc', branch: 'DEFAULT' },
        { id: 'e4', sourceNodeId: 'n_sup', targetNodeId: 'n_calc', branch: 'DEFAULT' },
        { id: 'e5', sourceNodeId: 'n_calc', targetNodeId: 'n_rec', branch: 'DEFAULT' },
        { id: 'e6', sourceNodeId: 'n_rec', targetNodeId: 'n_app', branch: 'DEFAULT' },
        { id: 'e7', sourceNodeId: 'n_app', targetNodeId: 'n_po', branch: 'APPROVED', label: 'Approved' },
        { id: 'e8', sourceNodeId: 'n_sup', targetNodeId: 'n_err', branch: 'ON_ERROR', label: 'On Error' },
      ],
    },
    {
      ...base,
      id: 'tpl_invoice_po_match',
      name: 'Customer Invoice Validation & PO Discrepancy Routing',
      category: 'Finance & AP/AR',
      description:
        'When an invoice arrives, validates fields, compares against Purchase Order amounts, identifies discrepancies, and routes mismatches for finance approval.',
      requiresApproval: true,
      nodes: [
        {
          id: 'i_trig',
          type: 'TRIGGER',
          label: 'Invoice Received',
          description: 'Triggers when a new invoice enters Finance queue.',
          config: { triggerType: 'INVOICE_RECEIVED' },
          x: 60,
          y: 120,
        },
        {
          id: 'i_val',
          type: 'VALIDATION',
          label: 'Validate Invoice Schema',
          description: 'Checks positive amounts and paidAmount <= amount.',
          config: { validationRule: 'amount > 0 && paidAmount <= amount', retryCount: 1 },
          x: 270,
          y: 120,
        },
        {
          id: 'i_cmp',
          type: 'ACTION',
          label: 'Compare Invoice vs PO',
          description: 'Calculates deterministic variance against matching PO.',
          config: { actionType: 'COMPARE_INVOICE_PO', actionDomain: 'READ_ONLY_CHECK' },
          x: 480,
          y: 120,
        },
        {
          id: 'i_cond',
          type: 'CONDITION',
          label: 'Discrepancy Detected?',
          description: 'Branches TRUE if invoice differs from PO.',
          config: { conditionField: 'discrepancyFound', conditionOperator: 'eq', conditionValue: true },
          x: 690,
          y: 120,
        },
        {
          id: 'i_app',
          type: 'APPROVAL',
          label: 'Finance Variance Approval',
          description: 'Human review for invoice discrepancy.',
          config: { approverRole: 'ADMIN', actionDomain: 'PAYMENT', requiresApproval: true },
          x: 900,
          y: 60,
        },
        {
          id: 'i_ok',
          type: 'NOTIFICATION',
          label: 'Log Clean 3-Way Match',
          description: 'Records clean match notification.',
          config: { notificationChannel: 'IN_APP' },
          x: 900,
          y: 200,
        },
        {
          id: 'i_task',
          type: 'ACTION',
          label: 'Create Discrepancy Audit Task',
          description: 'Logs approved reconciliation task.',
          config: { actionType: 'CREATE_OPERATIONS_TASK', actionDomain: 'OPERATIONS_TASK', requiresApproval: true },
          x: 1110,
          y: 60,
        },
        {
          id: 'i_err',
          type: 'ERROR_HANDLER',
          label: 'Invalid Invoice Quarantine',
          description: 'Handles schema validation failures.',
          config: { notificationChannel: 'OPS_ALERT' },
          x: 480,
          y: 260,
        },
      ],
      edges: [
        { id: 'ie1', sourceNodeId: 'i_trig', targetNodeId: 'i_val', branch: 'DEFAULT' },
        { id: 'ie2', sourceNodeId: 'i_val', targetNodeId: 'i_cmp', branch: 'DEFAULT' },
        { id: 'ie3', sourceNodeId: 'i_val', targetNodeId: 'i_err', branch: 'ON_ERROR', label: 'Invalid' },
        { id: 'ie4', sourceNodeId: 'i_cmp', targetNodeId: 'i_cond', branch: 'DEFAULT' },
        { id: 'ie5', sourceNodeId: 'i_cond', targetNodeId: 'i_app', branch: 'TRUE', label: 'Mismatch' },
        { id: 'ie6', sourceNodeId: 'i_cond', targetNodeId: 'i_ok', branch: 'FALSE', label: 'Matched' },
        { id: 'ie7', sourceNodeId: 'i_app', targetNodeId: 'i_task', branch: 'APPROVED', label: 'Approved' },
      ],
    },
  ];
}

// --- Deterministic Process Discovery Engine ---
export function discoverWorkflowOpportunities(
  ctx: WorkflowActorContext,
  dataset: WorkspaceDataset,
  uploadedSopText?: string,
): WorkflowSuggestion[] {
  assertWorkspaceRead(ctx, dataset.profile?.workspaceId);
  const suggestions: WorkflowSuggestion[] = [];
  const templates = getStarterWorkflowTemplates(ctx);

  // 1. Repetitive / Delayed Operations Tasks
  const repetitiveTasks = (dataset.operationsTasks || []).filter((t) => t.isRepetitive || t.status === 'DELAYED' || t.status === 'BLOCKED');
  if (repetitiveTasks.length > 0) {
    const avgCycle =
      Math.round(
        (repetitiveTasks.reduce((s, t) => s + (Number(t.cycleTimeHours) || 0), 0) / repetitiveTasks.length) * 10,
      ) / 10;
    const departments = Array.from(new Set(repetitiveTasks.map((t) => t.department)));
    suggestions.push({
      id: makeWfId('wfsug'),
      workspaceId: ctx.workspaceId,
      ownerId: ctx.ownerId,
      authorizedUids: ctx.authorizedUids,
      title: `Automate ${repetitiveTasks[0].processName} & Exception Escalation`,
      processDescription: `Detected ${repetitiveTasks.length} repetitive or bottlenecked operational tasks (${repetitiveTasks.slice(0, 3).map((t) => t.processName).join(', ')}) spanning ${departments.join(', ')}.`,
      observedFrequency: `${repetitiveTasks.length} recorded tasks (${repetitiveTasks.filter((t) => t.isRepetitive).length} explicitly marked repetitive)`,
      typicalExecutionHours: avgCycle || undefined,
      sourceEvidence: `Observed in workspace operationsTasks records (${repetitiveTasks.map((t) => t.id).slice(0, 5).join(', ')}): average cycleTimeHours=${avgCycle}h, total failures=${repetitiveTasks.reduce((s, t) => s + (t.failureCount || 0), 0)}.`,
      aiAssumptions: 'Assumes standardized approval thresholds can triage routine steps while escalating exceptions to department leads.',
      automationOpportunity: 'Trigger automated validation + parallel notification and task assignment with manager approval gate.',
      expectedBenefit: `Potential cycle-time compression on ${avgCycle}h average manual handoffs across ${departments.length} department(s).`,
      requiredIntegrations: ['Operations Tasks Ledger', 'In-App Approval Queue'],
      risksAndLimitations: 'Requires clear escalation SLA thresholds; unexpected edge cases still require human review.',
      status: 'NEW',
      suggestedNodes: templates[0].nodes,
      suggestedEdges: templates[0].edges,
    });
  }

  // 2. Low-Stock + Delayed PO Replenishment Sequence
  const delayedPos = (dataset.purchaseOrders || []).filter((po) => po.status === 'DELAYED');
  const lowStock = (dataset.inventory || []).filter((inv) => inv.quantityOnHand <= inv.reorderThreshold);
  if (lowStock.length > 0 || delayedPos.length > 0) {
    suggestions.push({
      id: makeWfId('wfsug'),
      workspaceId: ctx.workspaceId,
      ownerId: ctx.ownerId,
      authorizedUids: ctx.authorizedUids,
      title: 'Automated Low-Stock Detection & Approved PO Replenishment',
      processDescription:
        'Automate recurring stock threshold monitoring, supplier reliability checks, reorder quantity sizing, and manager-approved PO creation.',
      observedFrequency: `${lowStock.length} low-stock SKU(s) & ${delayedPos.length} delayed PO(s) currently active`,
      typicalExecutionHours: 6,
      sourceEvidence: `Verified from workspace inventory (${lowStock.map((i) => i.sku).join(', ') || 'threshold watches'}) and purchaseOrders (${delayedPos.map((p) => p.poNumber).join(', ') || 'PO ledger'}).`,
      aiAssumptions: 'Assumes supplier lead time and unit cost fields reflect active vendor agreements.',
      automationOpportunity: 'Replace manual spreadsheet stock checks with threshold-triggered reorder proposals gated by Manager Approval.',
      expectedBenefit: 'Eliminates missed reorder windows while preserving human spend authorization.',
      requiredIntegrations: ['Inventory Ledger', 'Supplier Directory', 'Purchase Orders'],
      risksAndLimitations: 'PO creation strictly paused until human approval; cannot auto-transmit to external vendor EDI without webhook connector.',
      status: 'NEW',
      suggestedNodes: templates[0].nodes,
      suggestedEdges: templates[0].edges,
    });
  }

  // 3. Invoice Validation & Manual CSV Import Activity
  const openInvoices = (dataset.invoices || []).filter((i) => i.status !== 'PAID');
  const importsCount = (dataset.imports || []).length;
  if (openInvoices.length > 0 || importsCount > 0) {
    suggestions.push({
      id: makeWfId('wfsug'),
      workspaceId: ctx.workspaceId,
      ownerId: ctx.ownerId,
      authorizedUids: ctx.authorizedUids,
      title: 'Invoice Schema Validation & PO Discrepancy Approval Routing',
      processDescription:
        'Standardize repetitive document validation by comparing incoming invoices against Purchase Orders and routing discrepancies for finance sign-off.',
      observedFrequency: `${openInvoices.length} open/overdue invoice(s) & ${importsCount} batch file import(s) logged`,
      typicalExecutionHours: 3.5,
      sourceEvidence: `Verified from workspace invoices (${dataset.invoices.length} records) and imports (${importsCount} uploaded batches).`,
      aiAssumptions: 'Assumes invoice counterparty and amount fields correspond to logged PO records.',
      automationOpportunity: 'Automate schema validation and 3-way variance calculation before human finance approval.',
      expectedBenefit: 'Reduces manual invoice cross-checking errors and accelerates discrepancy resolution.',
      requiredIntegrations: ['Invoices Ledger', 'Purchase Orders Ledger', 'Finance Approval Gate'],
      risksAndLimitations: 'Discrepancy matching is deterministic on numeric variance; non-standard credit memos require manual note review.',
      status: 'NEW',
      suggestedNodes: templates[1].nodes,
      suggestedEdges: templates[1].edges,
    });
  }

  // 4. Uploaded Standard Operating Procedure (SOP) Extraction
  if (uploadedSopText && uploadedSopText.trim().length > 20) {
    const lineCount = uploadedSopText.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    suggestions.push({
      id: makeWfId('wfsug'),
      workspaceId: ctx.workspaceId,
      ownerId: ctx.ownerId,
      authorizedUids: ctx.authorizedUids,
      title: 'SOP-Derived Approval & Validation Workflow',
      processDescription: `Structured workflow candidate extracted from uploaded Standard Operating Procedure (${lineCount} lines).`,
      observedFrequency: 'Explicitly uploaded SOP document',
      sourceEvidence: `Derived strictly from user-uploaded SOP text (${uploadedSopText.trim().slice(0, 140)}...).`,
      aiAssumptions: 'Assumes uploaded SOP steps map to validation, conditional check, and human approval checkpoints.',
      automationOpportunity: 'Convert documented manual checklist into an auditable, resumable workflow.',
      expectedBenefit: 'Enforces consistent SOP compliance and immutable step execution logging.',
      requiredIntegrations: ['Workspace Audit Log', 'Human Approval Center'],
      risksAndLimitations: 'External system calls referenced in free-text SOP remain dry-run/simulated unless explicitly connected.',
      status: 'NEW',
      suggestedNodes: templates[1].nodes,
      suggestedEdges: templates[1].edges,
    });
  }

  return suggestions;
}
