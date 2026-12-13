import type { User } from 'firebase/auth';
import type {
  BusinessEvent,
  BusinessEventType,
  KnowledgeEntity,
  KnowledgeEvidence,
  KnowledgeRelationship,
  RiskAlert,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from './apiClient';
import { persistBusinessEventBundle } from './workspaceService';

interface EventDispatchResponse {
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

export async function emitWorkspaceEvent(params: {
  workspace: Workspace;
  user: User;
  dataset: WorkspaceDataset;
  eventType: BusinessEventType;
  sourceEntity: string;
  sourceEntityId: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
  runCrossModuleReactions?: boolean;
}): Promise<{
  emitted: boolean;
  duplicatePrevented?: boolean;
  reactionsCount?: number;
  error?: string;
}> {
  const { workspace, user, dataset, eventType, sourceEntity, sourceEntityId } = params;
  try {
    const res = await apiPost<EventDispatchResponse>('/api/events/dispatch', {
      workspaceId: workspace.id,
      eventType,
      sourceEntity,
      sourceEntityId,
      payload: params.payload || {},
      idempotencyKey: params.idempotencyKey,
      runCrossModuleReactions: params.runCrossModuleReactions ?? true,
      dataset,
    });

    if (res.duplicatePrevented) {
      return { emitted: false, duplicatePrevented: true, reactionsCount: 0 };
    }

    await persistBusinessEventBundle({
      workspace,
      user,
      event: res.event,
      riskAlerts: [...(res.newRiskAlerts || []), ...(res.updatedRiskAlerts || [])],
      knowledgeEntities: res.knowledgeEntitiesToWrite || [],
      knowledgeRelationships: res.knowledgeRelationshipsToWrite || [],
      knowledgeEvidence: res.knowledgeEvidenceToWrite || [],
      auditSummary: res.auditSummary,
    });

    return {
      emitted: true,
      duplicatePrevented: false,
      reactionsCount: res.event.reactionsTriggered.length,
    };
  } catch (err) {
    return {
      emitted: false,
      error: err instanceof Error ? err.message : 'Event propagation skipped',
    };
  }
}
