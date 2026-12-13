import {
  collection,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { apiGet, apiPost } from './apiClient';
import { db, handleFirestoreError, OperationType } from './firebase';
import { makeId, writeAuditLog } from './workspaceService';
import type {
  ConnectorCatalogEntry,
  ConnectorMappingConfig,
  ConnectorMappingRule,
  ConnectorPreviewResult,
  ConnectorSyncErrorItem,
  ConnectorSyncRun,
  ConnectorTargetEntity,
  DataConnector,
  Workspace,
} from '../types/nexus';

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefinedDeep(v);
    }
    return out as T;
  }
  return value;
}

export async function fetchConnectorCatalog(): Promise<{
  catalog: ConnectorCatalogEntry[];
  targetFields: Record<ConnectorTargetEntity, Array<{ field: string; label: string; type: string; required: boolean; aliases: string[] }>>;
}> {
  return apiGet('/api/connectors/catalog');
}

export async function storeConnectorVaultCredentials(params: {
  workspaceId: string;
  connectorId: string;
  secret: {
    apiKey?: string;
    apiKeyHeader?: string;
    bearerToken?: string;
    username?: string;
    password?: string;
    oauthAccessToken?: string;
    oauthRefreshToken?: string;
    oauthExpiresAt?: string;
    webhookSecret?: string;
  };
}): Promise<{ credentialRefId: string; hasStoredSecret: boolean; maskedPreview: string }> {
  return apiPost('/api/connectors/credentials', params);
}

export async function testConnectorConnectionApi(params: {
  workspaceId: string;
  connector: DataConnector;
  rawFileText?: string;
  rawFileBase64?: string;
}): Promise<{
  ok: boolean;
  status: 'CONNECTED' | 'AUTH_ERROR' | 'ERROR' | 'COMING_SOON' | 'RATE_LIMITED';
  latencyMs: number;
  sampleCount: number;
  detectedHeaders: string[];
  message: string;
}> {
  return apiPost('/api/connectors/test', params);
}

export async function previewConnectorMappingApi(params: {
  workspaceId: string;
  connector: DataConnector;
  mappingRules?: ConnectorMappingRule[];
  existingRecords: Array<Record<string, unknown>>;
  rawFileText?: string;
  rawFileBase64?: string;
}): Promise<ConnectorPreviewResult & { suggestedRules: ConnectorMappingRule[] }> {
  return apiPost('/api/connectors/preview', params);
}

export async function runConnectorSyncApi(params: {
  workspaceId: string;
  connector: DataConnector;
  mode?: 'INITIAL' | 'INCREMENTAL';
  mappingRules?: ConnectorMappingRule[];
  existingRecords: Array<Record<string, unknown>>;
  rawFileText?: string;
  rawFileBase64?: string;
  sinceCursor?: string;
}): Promise<{
  syncResult: {
    status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'AUTH_ERROR' | 'RATE_LIMITED';
    fetchedCount: number;
    addedRecords: Array<Record<string, unknown>>;
    updatedRecords: Array<{ existingDocId: string; patch: Record<string, unknown>; fullRecord: Record<string, unknown> }>;
    skippedCount: number;
    failedCount: number;
    conflictCount: number;
    errorsSample: ConnectorSyncErrorItem[];
    nextCursor?: string;
    errorSummary?: string;
  };
  startedAt: string;
  completedAt: string;
  effectiveMode: 'INITIAL' | 'INCREMENTAL';
}> {
  return apiPost('/api/connectors/sync', params);
}

export async function askConnectorAiAssist(params: {
  workspaceId: string;
  task: 'SUGGEST_MAPPINGS' | 'CLASSIFY_SCHEMA' | 'EXPLAIN_ERRORS' | 'MATCH_RECORDS';
  targetEntity: ConnectorTargetEntity;
  headers: string[];
  sampleRows?: Array<Record<string, unknown>>;
  errors?: ConnectorSyncErrorItem[];
  existingEntityNames?: string[];
}): Promise<{
  task: string;
  modelUsed: string;
  recommendedEntity?: ConnectorTargetEntity;
  suggestedRules?: ConnectorMappingRule[];
  explanation: string;
  recommendations: string[];
  caveat: string;
}> {
  return apiPost('/api/connectors/ai-assist', params);
}

export async function createWorkspaceConnector(
  workspace: Workspace,
  user: User,
  input: Omit<
    DataConnector,
    'id' | 'workspaceId' | 'ownerId' | 'authorizedUids' | 'createdBy' | 'totalImportedCount' | 'lastAddedCount' | 'lastUpdatedCount' | 'lastSkippedCount' | 'createdAt' | 'updatedAt'
  >,
): Promise<DataConnector> {
  const id = makeId('conn');
  const path = `workspaces/${workspace.id}/connectors/${id}`;
  const docPayload: DataConnector = stripUndefinedDeep({
    ...input,
    id,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    totalImportedCount: 0,
    lastAddedCount: 0,
    lastUpdatedCount: 0,
    lastSkippedCount: 0,
    createdBy: user.uid,
  });

  try {
    await setDoc(doc(db, 'workspaces', workspace.id, 'connectors', id), {
      ...docPayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'CONNECTOR_CREATED',
      id,
      `Created connector "${docPayload.name}" (${docPayload.providerId} -> ${docPayload.targetEntity}).`,
    );
    return docPayload;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateWorkspaceConnector(
  workspace: Workspace,
  user: User,
  connectorId: string,
  updates: Partial<DataConnector>,
  auditSummary?: string,
): Promise<void> {
  const path = `workspaces/${workspace.id}/connectors/${connectorId}`;
  const clean = stripUndefinedDeep(updates);
  try {
    await updateDoc(doc(db, 'workspaces', workspace.id, 'connectors', connectorId), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
    if (auditSummary) {
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'CONNECTOR_UPDATED',
        connectorId,
        auditSummary,
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function disconnectWorkspaceConnector(
  workspace: Workspace,
  user: User,
  connector: DataConnector,
): Promise<{ revokedSecret: boolean; message: string }> {
  const res = await apiPost<{ disconnected: boolean; revokedSecret: boolean; message: string }>(
    '/api/connectors/disconnect',
    {
      workspaceId: workspace.id,
      connectorId: connector.id,
      providerId: connector.providerId,
    },
  );
  await updateWorkspaceConnector(
    workspace,
    user,
    connector.id,
    {
      status: 'DISCONNECTED',
      hasStoredSecret: false,
      lastError: '',
    },
    `Disconnected connector "${connector.name}" and revoked vault credentials.`,
  );
  return { revokedSecret: res.revokedSecret, message: res.message };
}

export async function saveConnectorMappingConfig(
  workspace: Workspace,
  user: User,
  connector: DataConnector,
  rules: ConnectorMappingRule[],
  existingMapping?: ConnectorMappingConfig,
): Promise<ConnectorMappingConfig> {
  const id = existingMapping?.id || makeId('cmap');
  const nextVersion = existingMapping ? existingMapping.version + 1 : 1;
  const path = `workspaces/${workspace.id}/connectorMappings/${id}`;
  const cleanRules = stripUndefinedDeep(rules);

  try {
    if (!existingMapping) {
      await setDoc(doc(db, 'workspaces', workspace.id, 'connectorMappings', id), {
        id,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        connectorId: connector.id,
        targetEntity: connector.targetEntity,
        version: nextVersion,
        sourceIdField: connector.sourceIdField,
        rules: cleanRules,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'workspaces', workspace.id, 'connectorMappings', id), {
        targetEntity: connector.targetEntity,
        version: nextVersion,
        sourceIdField: connector.sourceIdField,
        rules: cleanRules,
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      connectorId: connector.id,
      targetEntity: connector.targetEntity,
      version: nextVersion,
      sourceIdField: connector.sourceIdField,
      rules: cleanRules,
      createdBy: existingMapping?.createdBy || user.uid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function commitConnectorSynchronization(params: {
  workspace: Workspace;
  user: User;
  connector: DataConnector;
  mode: 'INITIAL' | 'INCREMENTAL';
  startedAt: string;
  completedAt: string;
  syncResult: {
    status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'AUTH_ERROR' | 'RATE_LIMITED';
    fetchedCount: number;
    addedRecords: Array<Record<string, unknown>>;
    updatedRecords: Array<{ existingDocId: string; patch: Record<string, unknown> }>;
    skippedCount: number;
    failedCount: number;
    conflictCount: number;
    errorsSample: ConnectorSyncErrorItem[];
    nextCursor?: string;
    errorSummary?: string;
  };
}): Promise<ConnectorSyncRun> {
  const { workspace, user, connector, mode, startedAt, completedAt, syncResult } = params;
  const runId = makeId('crun');
  const colName = connector.targetEntity;

  // Chunked idempotent Firestore commits (adds + upserts <= 350 ops per batch)
  type Op =
    | { kind: 'set'; col: string; id: string; data: Record<string, unknown> }
    | { kind: 'update'; col: string; id: string; data: Record<string, unknown> };

  const ops: Op[] = [];

  for (const rec of syncResult.addedRecords) {
    const newId = makeId(colName.slice(0, 4));
    ops.push({
      kind: 'set',
      col: colName,
      id: newId,
      data: stripUndefinedDeep({
        ...rec,
        id: newId,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        sourceConnectorId: connector.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    });
  }

  for (const upd of syncResult.updatedRecords) {
    ops.push({
      kind: 'update',
      col: colName,
      id: upd.existingDocId,
      data: stripUndefinedDeep({
        ...upd.patch,
        updatedAt: serverTimestamp(),
      }),
    });
  }

  for (let i = 0; i < ops.length; i += 350) {
    const chunk = ops.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(collection(db, 'workspaces', workspace.id, op.col), op.id);
      if (op.kind === 'set') batch.set(ref, op.data);
      else batch.update(ref, op.data);
    }
    await batch.commit();
  }

  const nextSyncAt =
    connector.syncMode === 'SCHEDULED' && connector.syncIntervalMinutes > 0
      ? new Date(Date.now() + connector.syncIntervalMinutes * 60_000).toISOString()
      : connector.nextSyncAt;

  const newStatus =
    syncResult.status === 'AUTH_ERROR'
      ? 'AUTH_ERROR'
      : syncResult.status === 'FAILED' || syncResult.status === 'RATE_LIMITED'
      ? 'ERROR'
      : 'CONNECTED';

  await updateDoc(
    doc(db, 'workspaces', workspace.id, 'connectors', connector.id),
    stripUndefinedDeep({
      status: newStatus,
      lastSyncAt: completedAt,
      nextSyncAt,
      lastIncrementalCursor: syncResult.nextCursor ?? connector.lastIncrementalCursor,
      lastError: syncResult.errorSummary || '',
      totalImportedCount: connector.totalImportedCount + syncResult.addedRecords.length,
      lastAddedCount: syncResult.addedRecords.length,
      lastUpdatedCount: syncResult.updatedRecords.length,
      lastSkippedCount: syncResult.skippedCount,
      updatedAt: serverTimestamp(),
    }),
  );

  const runDoc: ConnectorSyncRun = stripUndefinedDeep({
    id: runId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    connectorId: connector.id,
    connectorName: connector.name,
    providerId: connector.providerId,
    targetEntity: connector.targetEntity,
    mode,
    status: syncResult.status,
    startedAt,
    completedAt,
    fetchedCount: syncResult.fetchedCount,
    addedCount: syncResult.addedRecords.length,
    updatedCount: syncResult.updatedRecords.length,
    skippedCount: syncResult.skippedCount,
    failedCount: syncResult.failedCount,
    conflictCount: syncResult.conflictCount,
    cursorBefore: connector.lastIncrementalCursor,
    cursorAfter: syncResult.nextCursor,
    errorSummary: syncResult.errorSummary,
    errorsSample: syncResult.errorsSample.slice(0, 35),
    triggeredBy: user.uid,
  });

  await setDoc(doc(db, 'workspaces', workspace.id, 'connectorSyncRuns', runId), {
    ...runDoc,
    createdAt: serverTimestamp(),
  });

  await writeAuditLog(
    workspace.id,
    user,
    workspace.authorizedUids,
    `CONNECTOR_SYNC_${syncResult.status}`,
    connector.id,
    `Synchronized "${connector.name}" (${connector.targetEntity}): +${syncResult.addedRecords.length} added, ${syncResult.updatedRecords.length} updated, ${syncResult.skippedCount} skipped, ${syncResult.failedCount} failed.`,
  );

  return runDoc;
}
