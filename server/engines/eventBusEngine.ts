import crypto from 'node:crypto';
import type {
  BusinessEvent,
  BusinessEventType,
  KnowledgeEntity,
  KnowledgeEvidence,
  KnowledgeRelationship,
  RiskAlert,
  UserRole,
  WorkflowTrigger,
  WorkspaceDataset,
} from '../../src/types/nexus.ts';
import { evaluateWorkspaceRisks } from './riskEngine.ts';
import { syncKnowledgeGraphFromWorkspace } from './knowledgeGraphEngine.ts';
import { buildDecisionKnowledgeGraphEntries } from './decisionMemoryEngine.ts';

export const ALL_BUSINESS_EVENT_TYPES: BusinessEventType[] = [
  'sales.record.created',
  'inventory.stock.updated',
  'supplier.delivery.delayed',
  'invoice.overdue.detected',
  'risk.alert.created',
  'scenario.completed',
  'workflow.approval.requested',
  'decision.recorded',
  'connector.sync.completed',
];

export class EventBusError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'EventBusError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface EventActorContext {
  workspaceId: string;
  uid: string;
  userRole: UserRole;
  ownerId: string;
  authorizedUids: string[];
  actorLabel: string;
}

export interface EventDispatchInput {
  eventId?: string;
  eventType: BusinessEventType;
  sourceEntity: string;
  sourceEntityId: string;
  timestamp?: string;
  payload?: Record<string, unknown>;
  version?: string;
  correlationId?: string;
  idempotencyKey?: string;
  runCrossModuleReactions?: boolean;
}

export interface EventDispatchOutput {
  duplicatePrevented: boolean;
  event: BusinessEvent;
  newRiskAlerts: RiskAlert[];
  updatedRiskAlerts: RiskAlert[];
  knowledgeEntitiesToWrite: KnowledgeEntity[];
  knowledgeRelationshipsToWrite: KnowledgeRelationship[];
  knowledgeEvidenceToWrite: KnowledgeEvidence[];
  matchedWorkflowTriggers: Array<{
    triggerId: string;
    workflowId: string;
    workflowName: string;
    eventPattern: string;
  }>;
  auditSummary: string;
}

function stableId(prefix: string, seed: string): string {
  const hash = crypto.createHash('sha1').update(seed).digest('hex').slice(0, 16);
  return `${prefix}_${hash}`;
}

function matchesPattern(pattern: string, eventType: BusinessEventType): boolean {
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  if (p === '*' || p === 'all') return true;
  const ev = eventType.toLowerCase();
  if (p === ev) return true;
  if (p.endsWith('.*')) {
    return ev.startsWith(p.slice(0, -1));
  }
  return ev.includes(p);
}

export function dispatchBusinessEvent(
  ctx: EventActorContext,
  dataset: WorkspaceDataset,
  input: EventDispatchInput,
): EventDispatchOutput {
  if (!ctx.workspaceId || !/^[a-zA-Z0-9_-]{1,128}$/.test(ctx.workspaceId)) {
    throw new EventBusError(400, 'INVALID_WORKSPACE', 'Valid workspaceId is required.');
  }
  if (!ALL_BUSINESS_EVENT_TYPES.includes(input.eventType)) {
    throw new EventBusError(
      400,
      'INVALID_EVENT_TYPE',
      `Unsupported business eventType "${String(input.eventType)}".`,
    );
  }
  const sourceEntity = String(input.sourceEntity || '').trim().slice(0, 120);
  const sourceEntityId = String(input.sourceEntityId || '').trim().slice(0, 128);
  if (!sourceEntity || !sourceEntityId) {
    throw new EventBusError(
      400,
      'INVALID_SOURCE_ENTITY',
      'sourceEntity and sourceEntityId are required on every BusinessEvent envelope.',
    );
  }

  const timestamp =
    typeof input.timestamp === 'string' && input.timestamp.trim()
      ? input.timestamp.trim().slice(0, 64)
      : new Date().toISOString();
  const correlationId =
    typeof input.correlationId === 'string' && input.correlationId.trim()
      ? input.correlationId.trim().slice(0, 128)
      : `corr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const idempotencyKey =
    typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
      ? input.idempotencyKey.trim().slice(0, 160)
      : `${ctx.workspaceId}:${input.eventType}:${sourceEntityId}:${correlationId}`.slice(0, 160);
  const eventId =
    typeof input.eventId === 'string' && input.eventId.trim()
      ? input.eventId.trim().slice(0, 128)
      : stableId('evt', idempotencyKey);

  const existingEvents = dataset.businessEvents || [];
  const duplicate = existingEvents.find(
    (e) => e.eventId === eventId || e.idempotencyKey === idempotencyKey,
  );
  if (duplicate) {
    const ignoredEvent: BusinessEvent = {
      ...duplicate,
      processingStatus: 'DUPLICATE_IGNORED',
    };
    return {
      duplicatePrevented: true,
      event: ignoredEvent,
      newRiskAlerts: [],
      updatedRiskAlerts: [],
      knowledgeEntitiesToWrite: [],
      knowledgeRelationshipsToWrite: [],
      knowledgeEvidenceToWrite: [],
      matchedWorkflowTriggers: [],
      auditSummary: `Idempotent check skipped duplicate event "${input.eventType}" (${idempotencyKey}).`,
    };
  }

  const payload =
    input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
      ? input.payload
      : {};
  const reactionsTriggered: string[] = [];
  let newRiskAlerts: RiskAlert[] = [];
  let updatedRiskAlerts: RiskAlert[] = [];
  let knowledgeEntitiesToWrite: KnowledgeEntity[] = [];
  let knowledgeRelationshipsToWrite: KnowledgeRelationship[] = [];
  let knowledgeEvidenceToWrite: KnowledgeEvidence[] = [];

  const shouldPropagate = input.runCrossModuleReactions !== false;

  // 1. Risk Engine Propagation
  if (
    shouldPropagate &&
    (input.eventType === 'sales.record.created' ||
      input.eventType === 'inventory.stock.updated' ||
      input.eventType === 'supplier.delivery.delayed' ||
      input.eventType === 'invoice.overdue.detected' ||
      input.eventType === 'connector.sync.completed')
  ) {
    try {
      const riskResult = evaluateWorkspaceRisks(
        {
          workspaceId: ctx.workspaceId,
          uid: ctx.uid,
          userRole: ctx.userRole,
          ownerId: ctx.ownerId,
          authorizedUids: ctx.authorizedUids,
        },
        dataset,
      );
      newRiskAlerts = riskResult.newAlerts.slice(0, 10);
      updatedRiskAlerts = riskResult.updatedAlerts.slice(0, 10);
      if (newRiskAlerts.length > 0 || updatedRiskAlerts.length > 0) {
        reactionsTriggered.push(
          `RISK_ENGINE:${newRiskAlerts.length}_NEW_${updatedRiskAlerts.length}_UPDATED`,
        );
      }
    } catch {
      // Non-fatal if dataset lacks certain collections for full risk run
    }
  }

  // 2. Knowledge Graph Propagation
  if (shouldPropagate) {
    try {
      if (input.eventType === 'decision.recorded') {
        const kgDec = buildDecisionKnowledgeGraphEntries({
          workspaceId: ctx.workspaceId,
          ownerId: ctx.ownerId,
          authorizedUids: ctx.authorizedUids,
          decisions: dataset.businessDecisions || [],
          existingEntities: dataset.knowledgeEntities || [],
        });
        const existingEntIds = new Set((dataset.knowledgeEntities || []).map((e) => e.id));
        const existingRelIds = new Set((dataset.knowledgeRelationships || []).map((r) => r.id));
        const existingEvIds = new Set((dataset.knowledgeEvidence || []).map((ev) => ev.id));
        knowledgeEntitiesToWrite = kgDec.entities.filter((e) => !existingEntIds.has(e.id)).slice(0, 15);
        knowledgeRelationshipsToWrite = kgDec.relationships
          .filter((r) => !existingRelIds.has(r.id))
          .slice(0, 25);
        knowledgeEvidenceToWrite = kgDec.evidence.filter((ev) => !existingEvIds.has(ev.id)).slice(0, 15);
      } else if (
        input.eventType === 'sales.record.created' ||
        input.eventType === 'inventory.stock.updated' ||
        input.eventType === 'supplier.delivery.delayed' ||
        input.eventType === 'risk.alert.created' ||
        input.eventType === 'connector.sync.completed'
      ) {
        const kgSync = syncKnowledgeGraphFromWorkspace(ctx, {
          ...dataset,
          riskAlerts:
            newRiskAlerts.length > 0
              ? [...(dataset.riskAlerts || []), ...newRiskAlerts]
              : dataset.riskAlerts,
        });
        const existingEntIds = new Set((dataset.knowledgeEntities || []).map((e) => e.id));
        const existingRelIds = new Set((dataset.knowledgeRelationships || []).map((r) => r.id));
        const existingEvIds = new Set((dataset.knowledgeEvidence || []).map((ev) => ev.id));
        knowledgeEntitiesToWrite = kgSync.entitiesToWrite
          .filter((e) => !existingEntIds.has(e.id))
          .slice(0, 20);
        knowledgeRelationshipsToWrite = kgSync.relationshipsToWrite
          .filter((r) => !existingRelIds.has(r.id))
          .slice(0, 30);
        knowledgeEvidenceToWrite = kgSync.evidenceToWrite
          .filter((ev) => !existingEvIds.has(ev.id))
          .slice(0, 20);
      }
      if (knowledgeEntitiesToWrite.length > 0 || knowledgeRelationshipsToWrite.length > 0) {
        reactionsTriggered.push(
          `KNOWLEDGE_GRAPH:+${knowledgeEntitiesToWrite.length}_ENT_+${knowledgeRelationshipsToWrite.length}_REL`,
        );
      }
    } catch {
      // Keep event bus dispatch resilient even on minimal datasets
    }
  }

  // 3. Workflow Trigger Matching
  const activeWorkflows = new Map(
    (dataset.workflowDefinitions || []).map((w) => [w.id, w]),
  );
  const matchedWorkflowTriggers: EventDispatchOutput['matchedWorkflowTriggers'] = [];
  for (const trig of (dataset.workflowTriggers || []) as WorkflowTrigger[]) {
    if (!trig.enabled) continue;
    const wf = activeWorkflows.get(trig.workflowId);
    if (!wf || wf.status !== 'PUBLISHED' || wf.killSwitchActive) continue;
    if (matchesPattern(trig.eventPattern, input.eventType)) {
      matchedWorkflowTriggers.push({
        triggerId: trig.id,
        workflowId: trig.workflowId,
        workflowName: trig.workflowName || wf.name,
        eventPattern: trig.eventPattern,
      });
    }
  }
  if (matchedWorkflowTriggers.length > 0) {
    reactionsTriggered.push(`WORKFLOW_TRIGGERS:${matchedWorkflowTriggers.length}_MATCHED`);
  }

  reactionsTriggered.push('AUDIT_LOG_RECORDED');

  const eventRecord: BusinessEvent = {
    id: eventId,
    eventId,
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
    eventType: input.eventType,
    sourceEntity,
    sourceEntityId,
    timestamp,
    payload,
    version: (input.version || '1.0').slice(0, 16),
    correlationId,
    idempotencyKey,
    processingStatus: 'PROCESSED',
    reactionsTriggered: reactionsTriggered.slice(0, 20),
    actorUid: ctx.uid,
  };

  return {
    duplicatePrevented: false,
    event: eventRecord,
    newRiskAlerts,
    updatedRiskAlerts,
    knowledgeEntitiesToWrite,
    knowledgeRelationshipsToWrite,
    knowledgeEvidenceToWrite,
    matchedWorkflowTriggers,
    auditSummary: `Dispatched event "${input.eventType}" for ${sourceEntity} (${sourceEntityId}) with ${reactionsTriggered.length} cross-module reaction(s).`,
  };
}
