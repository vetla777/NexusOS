import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { buildDemoSeedPayload } from './demoSeed';
import type {
  AgentRun,
  AuditLog,
  BusinessProfile,
  BusinessRelationship,
  Customer,
  DataImport,
  EntityResolutionCandidate,
  Expense,
  Forecast,
  Insight,
  InventoryItem,
  InventoryMovement,
  Invoice,
  KnowledgeDocument,
  KnowledgeEntity,
  KnowledgeEvidence,
  KnowledgeFact,
  KnowledgeHistoryEntry,
  KnowledgeRelationship,
  OperationsTask,
  Product,
  PurchaseOrder,
  Recommendation,
  RiskAlert,
  RiskAssessment,
  RiskEvent,
  RiskHistoryEntry,
  RiskInvestigation,
  RiskMitigationPlan,
  RiskModel,
  RiskRule,
  Sale,
  Scenario,
  Supplier,
  UserRole,
  VoiceSessionRecord,
  WorkflowApproval,
  WorkflowDefinition,
  WorkflowExecution,
  WorkflowExecutionStep,
  WorkflowSuggestion,
  WorkflowTemplate,
  WorkflowTrigger,
  WorkflowVersion,
  Workspace,
  WorkspaceDataset,
  WorkspaceInvite,
  WorkspaceMember,
  DataConnector,
  ConnectorMappingConfig,
  ConnectorSyncRun,
  ConnectorWebhookEvent,
  BusinessDecision,
  DecisionEvidenceRecord,
  DecisionAssumption,
  DecisionAlternative,
  DecisionSnapshot,
  DecisionOutcomeMetric,
  DecisionReview,
  DecisionLesson,
  DecisionHistoryEntry,
  BusinessEvent,
  UserPreferences,
} from '../types/nexus';

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export async function ensureUserProfile(user: User): Promise<{
  activeWorkspaceId?: string;
  preferences?: UserPreferences;
}> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || user.email || 'NexusOS User',
        photoURL: user.photoURL || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {};
    }
    const data = snap.data() as { activeWorkspaceId?: string; preferences?: UserPreferences };
    return {
      activeWorkspaceId: data.activeWorkspaceId,
      preferences: data.preferences,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveUserPreferences(
  uid: string,
  preferences: UserPreferences,
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      preferences: stripUndefinedDeep(preferences),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setUserActiveWorkspace(uid: string, workspaceId: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      activeWorkspaceId: workspaceId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchUserWorkspaces(uid: string): Promise<Workspace[]> {
  const path = 'workspaces';
  try {
    const q = query(collection(db, 'workspaces'), where('authorizedUids', 'array-contains', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Workspace);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchWorkspaceMembers(workspaceId: string, uid: string): Promise<WorkspaceMember[]> {
  const path = `workspaces/${workspaceId}/members`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'members'),
      where('authorizedUids', 'array-contains', uid),
      limit(250),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WorkspaceMember);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchWorkspaceInvites(workspaceId: string, uid: string): Promise<WorkspaceInvite[]> {
  const path = `workspaces/${workspaceId}/invites`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'invites'),
      where('authorizedUids', 'array-contains', uid),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WorkspaceInvite);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createWorkspace(
  user: User,
  name: string,
  isDemo = false,
): Promise<Workspace> {
  const workspaceId = makeId(isDemo ? 'ws_demo' : 'ws');
  const wsPath = `workspaces/${workspaceId}`;
  const batch = writeBatch(db);

  const wsDoc = {
    id: workspaceId,
    name: name.trim().slice(0, 120),
    ownerId: user.uid,
    authorizedUids: [user.uid],
    isDemo,
    onboardingCompleted: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  batch.set(doc(db, 'workspaces', workspaceId), wsDoc);
  batch.set(doc(db, 'workspaces', workspaceId, 'members', user.uid), {
    uid: user.uid,
    workspaceId,
    ownerId: user.uid,
    authorizedUids: [user.uid],
    email: user.email || '',
    displayName: user.displayName || user.email || 'Owner',
    role: 'OWNER' as UserRole,
    status: 'ACTIVE',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await setUserActiveWorkspace(user.uid, workspaceId);
    await writeAuditLog(workspaceId, user, [user.uid], 'WORKSPACE_CREATED', workspaceId, `Created workspace "${name}"`);
    return {
      id: workspaceId,
      name: wsDoc.name,
      ownerId: user.uid,
      authorizedUids: [user.uid],
      isDemo,
      onboardingCompleted: false,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, wsPath);
  }
}

export async function createAndSeedDemoWorkspace(user: User): Promise<Workspace> {
  const ws = await createWorkspace(user, 'Apex Precision Components (Demo)', true);
  const seed = buildDemoSeedPayload(ws.id, user.uid);

  // Batch 1: Business profile + update workspace metadata
  const b1 = writeBatch(db);
  b1.set(doc(db, 'workspaces', ws.id, 'businessProfiles', seed.profile.id), {
    ...seed.profile,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  b1.update(doc(db, 'workspaces', ws.id), {
    onboardingCompleted: true,
    industry: seed.profile.industry,
    currency: seed.profile.currency,
    updatedAt: serverTimestamp(),
  });

  try {
    await b1.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${ws.id}/businessProfiles`);
  }

  // Batch 2: Seed operational datasets
  const b2 = writeBatch(db);
  const addRecords = <T extends { id: string }>(colName: string, items: T[]) => {
    for (const item of items) {
      b2.set(doc(db, 'workspaces', ws.id, colName, item.id), {
        ...item,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  };

  addRecords('suppliers', seed.suppliers);
  addRecords('products', seed.products);
  addRecords('customers', seed.customers);
  addRecords('sales', seed.sales);
  addRecords('expenses', seed.expenses);
  addRecords('invoices', seed.invoices);
  addRecords('inventory', seed.inventory);
  addRecords('inventoryMovements', seed.inventoryMovements);
  addRecords('purchaseOrders', seed.purchaseOrders);
  addRecords('operationsTasks', seed.operationsTasks);
  addRecords('insights', seed.insights);
  addRecords('businessRelationships', seed.businessRelationships);

  try {
    await b2.commit();
    await writeAuditLog(
      ws.id,
      user,
      [user.uid],
      'DEMO_WORKSPACE_SEEDED',
      ws.id,
      'Provisioned clearly labeled demonstration workspace with synthetic manufacturing dataset.',
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${ws.id}`);
  }

  return {
    ...ws,
    onboardingCompleted: true,
    industry: seed.profile.industry,
    currency: seed.profile.currency,
  };
}

export async function saveBusinessProfile(
  workspace: Workspace,
  user: User,
  profileInput: Omit<BusinessProfile, 'id' | 'workspaceId' | 'ownerId' | 'authorizedUids'>,
): Promise<void> {
  const path = `workspaces/${workspace.id}/businessProfiles/profile_main`;
  const batch = writeBatch(db);
  const ref = doc(db, 'workspaces', workspace.id, 'businessProfiles', 'profile_main');
  const existingSnap = await getDoc(ref);

  if (!existingSnap.exists()) {
    batch.set(ref, {
      ...profileInput,
      id: 'profile_main',
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(ref, {
      ...profileInput,
      updatedAt: serverTimestamp(),
    });
  }

  batch.update(doc(db, 'workspaces', workspace.id), {
    name: profileInput.businessName.slice(0, 120),
    onboardingCompleted: true,
    industry: profileInput.industry,
    currency: profileInput.currency,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'BUSINESS_PROFILE_UPDATED',
      'profile_main',
      `Configured ${profileInput.businessName} (${profileInput.industry}, ${profileInput.currency})`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchWorkspaceDataset(workspaceId: string, uid: string): Promise<WorkspaceDataset> {
  const readCol = async <T>(name: string, maxDocs?: number): Promise<T[]> => {
    const path = `workspaces/${workspaceId}/${name}`;
    try {
      const colRef = collection(db, 'workspaces', workspaceId, name);
      const q = maxDocs
        ? query(colRef, where('authorizedUids', 'array-contains', uid), limit(maxDocs))
        : query(colRef, where('authorizedUids', 'array-contains', uid));
      const snap = await getDocs(q);
      return snap.docs.map((d) => d.data() as T);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  };

  const toEpochMs = (val: unknown): number => {
    if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    return 0;
  };
  const sortNewestFirst = <T>(rows: T[]): T[] =>
    [...rows].sort(
      (a, b) =>
        toEpochMs((b as { createdAt?: unknown }).createdAt) -
        toEpochMs((a as { createdAt?: unknown }).createdAt),
    );

  const [
    profiles,
    products,
    customers,
    suppliers,
    sales,
    expenses,
    invoices,
    inventory,
    inventoryMovements,
    purchaseOrders,
    operationsTasks,
    imports,
    scenarios,
    forecasts,
    insights,
    agentRuns,
    recommendations,
    auditLogs,
    businessRelationships,
    workflowDefinitions,
    workflowVersions,
    workflowTriggers,
    workflowExecutions,
    workflowExecutionSteps,
    workflowApprovals,
    workflowSuggestions,
    workflowTemplates,
    riskAssessments,
    riskEvents,
    riskModels,
    riskRules,
    riskAlerts,
    riskInvestigations,
    riskMitigationPlans,
    riskHistory,
    knowledgeEntities,
    knowledgeRelationships,
    knowledgeEvidence,
    knowledgeDocuments,
    knowledgeFacts,
    knowledgeHistory,
    entityResolutionCandidates,
    voiceSessions,
    connectors,
    connectorMappings,
    connectorSyncRuns,
    connectorWebhookEvents,
    businessDecisions,
    decisionEvidence,
    decisionAssumptions,
    decisionAlternatives,
    decisionSnapshots,
    decisionOutcomeMetrics,
    decisionReviews,
    decisionLessons,
    decisionHistory,
    businessEvents,
  ] = await Promise.all([
    readCol<BusinessProfile>('businessProfiles', 10),
    readCol<Product>('products', 1000),
    readCol<Customer>('customers', 1000),
    readCol<Supplier>('suppliers', 500),
    readCol<Sale>('sales', 2500),
    readCol<Expense>('expenses', 2500),
    readCol<Invoice>('invoices', 1000),
    readCol<InventoryItem>('inventory', 1000),
    readCol<InventoryMovement>('inventoryMovements', 500),
    readCol<PurchaseOrder>('purchaseOrders', 500),
    readCol<OperationsTask>('operationsTasks', 500),
    readCol<DataImport>('imports', 200),
    readCol<Scenario>('scenarios', 200),
    readCol<Forecast>('forecasts', 200),
    readCol<Insight>('insights', 300),
    readCol<AgentRun>('agentRuns', 200),
    readCol<Recommendation>('recommendations', 300),
    readCol<AuditLog>('auditLogs', 500),
    readCol<BusinessRelationship>('businessRelationships', 500),
    readCol<WorkflowDefinition>('workflowDefinitions', 200),
    readCol<WorkflowVersion>('workflowVersions', 300),
    readCol<WorkflowTrigger>('workflowTriggers', 200),
    readCol<WorkflowExecution>('workflowExecutions', 300),
    readCol<WorkflowExecutionStep>('workflowExecutionSteps', 800),
    readCol<WorkflowApproval>('workflowApprovals', 300),
    readCol<WorkflowSuggestion>('workflowSuggestions', 200),
    readCol<WorkflowTemplate>('workflowTemplates', 100),
    readCol<RiskAssessment>('riskAssessments', 100),
    readCol<RiskEvent>('riskEvents', 400),
    readCol<RiskModel>('riskModels', 20),
    readCol<RiskRule>('riskRules', 100),
    readCol<RiskAlert>('riskAlerts', 300),
    readCol<RiskInvestigation>('riskInvestigations', 200),
    readCol<RiskMitigationPlan>('riskMitigationPlans', 200),
    readCol<RiskHistoryEntry>('riskHistory', 500),
    readCol<KnowledgeEntity>('knowledgeEntities', 1200),
    readCol<KnowledgeRelationship>('knowledgeRelationships', 2000),
    readCol<KnowledgeEvidence>('knowledgeEvidence', 1500),
    readCol<KnowledgeDocument>('knowledgeDocuments', 300),
    readCol<KnowledgeFact>('knowledgeFacts', 1500),
    readCol<KnowledgeHistoryEntry>('knowledgeHistory', 1000),
    readCol<EntityResolutionCandidate>('entityResolutionCandidates', 400),
    readCol<VoiceSessionRecord>('voiceSessions', 100),
    readCol<DataConnector>('connectors', 100),
    readCol<ConnectorMappingConfig>('connectorMappings', 200),
    readCol<ConnectorSyncRun>('connectorSyncRuns', 300),
    readCol<ConnectorWebhookEvent>('connectorWebhookEvents', 300),
    readCol<BusinessDecision>('businessDecisions', 300),
    readCol<DecisionEvidenceRecord>('decisionEvidence', 800),
    readCol<DecisionAssumption>('decisionAssumptions', 800),
    readCol<DecisionAlternative>('decisionAlternatives', 500),
    readCol<DecisionSnapshot>('decisionSnapshots', 500),
    readCol<DecisionOutcomeMetric>('decisionOutcomeMetrics', 800),
    readCol<DecisionReview>('decisionReviews', 400),
    readCol<DecisionLesson>('decisionLessons', 400),
    readCol<DecisionHistoryEntry>('decisionHistory', 1000),
    readCol<BusinessEvent>('businessEvents', 300),
  ]);

  return {
    profile: profiles[0] || null,
    products,
    customers,
    suppliers,
    sales,
    expenses,
    invoices,
    inventory,
    inventoryMovements: sortNewestFirst(inventoryMovements),
    purchaseOrders,
    operationsTasks,
    imports: sortNewestFirst(imports),
    scenarios: sortNewestFirst(scenarios),
    forecasts: sortNewestFirst(forecasts),
    insights: sortNewestFirst(insights),
    agentRuns: sortNewestFirst(agentRuns),
    recommendations: sortNewestFirst(recommendations),
    auditLogs: sortNewestFirst(auditLogs),
    businessRelationships,
    workflowDefinitions: sortNewestFirst(workflowDefinitions),
    workflowVersions: sortNewestFirst(workflowVersions),
    workflowTriggers: sortNewestFirst(workflowTriggers),
    workflowExecutions: sortNewestFirst(workflowExecutions),
    workflowExecutionSteps: sortNewestFirst(workflowExecutionSteps),
    workflowApprovals: sortNewestFirst(workflowApprovals),
    workflowSuggestions: sortNewestFirst(workflowSuggestions),
    workflowTemplates: sortNewestFirst(workflowTemplates),
    riskAssessments: sortNewestFirst(riskAssessments),
    riskEvents: sortNewestFirst(riskEvents),
    riskModels: sortNewestFirst(riskModels),
    riskRules: sortNewestFirst(riskRules),
    riskAlerts: sortNewestFirst(riskAlerts),
    riskInvestigations: sortNewestFirst(riskInvestigations),
    riskMitigationPlans: sortNewestFirst(riskMitigationPlans),
    riskHistory: sortNewestFirst(riskHistory),
    knowledgeEntities: sortNewestFirst(knowledgeEntities),
    knowledgeRelationships: sortNewestFirst(knowledgeRelationships),
    knowledgeEvidence: sortNewestFirst(knowledgeEvidence),
    knowledgeDocuments: sortNewestFirst(knowledgeDocuments),
    knowledgeFacts: sortNewestFirst(knowledgeFacts),
    knowledgeHistory: sortNewestFirst(knowledgeHistory),
    entityResolutionCandidates: sortNewestFirst(entityResolutionCandidates),
    voiceSessions: sortNewestFirst(voiceSessions),
    connectors: sortNewestFirst(connectors),
    connectorMappings: sortNewestFirst(connectorMappings),
    connectorSyncRuns: sortNewestFirst(connectorSyncRuns),
    connectorWebhookEvents: sortNewestFirst(connectorWebhookEvents),
    businessDecisions: sortNewestFirst(businessDecisions),
    decisionEvidence: sortNewestFirst(decisionEvidence),
    decisionAssumptions: sortNewestFirst(decisionAssumptions),
    decisionAlternatives: sortNewestFirst(decisionAlternatives),
    decisionSnapshots: sortNewestFirst(decisionSnapshots),
    decisionOutcomeMetrics: sortNewestFirst(decisionOutcomeMetrics),
    decisionReviews: sortNewestFirst(decisionReviews),
    decisionLessons: sortNewestFirst(decisionLessons),
    decisionHistory: sortNewestFirst(decisionHistory),
    businessEvents: sortNewestFirst(businessEvents),
  };
}

export async function writeAuditLog(
  workspaceId: string,
  user: User,
  authorizedUids: string[],
  actionType: string,
  targetEntity: string,
  summary: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  const id = makeId('audit');
  const path = `workspaces/${workspaceId}/auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'auditLogs', id), {
      id,
      workspaceId,
      ownerId: authorizedUids[0] || user.uid,
      authorizedUids,
      actorUid: user.uid,
      actorEmail: user.email || '',
      actionType: actionType.slice(0, 80),
      targetEntity: targetEntity.slice(0, 120),
      summary: summary.slice(0, 2000),
      ...(metadata ? { metadata } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function commitImportedRecords(
  workspace: Workspace,
  user: User,
  targetDataset: string,
  fileName: string,
  fileType: string,
  validRecords: Array<Record<string, unknown>>,
  duplicateCount: number,
  failedCount: number,
  validationSummary: string,
): Promise<string> {
  const importId = makeId('imp');
  const batchPath = `workspaces/${workspace.id}/imports/${importId}`;

  // Commit data batches BEFORE recording the import log as COMPLETED so failed writes never produce phantom COMPLETED entries.
  const chunkSize = 400;
  const createdDocRefs: Array<ReturnType<typeof doc>> = [];

  try {
    for (let i = 0; i < validRecords.length; i += chunkSize) {
      const slice = validRecords.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const rec of slice) {
        const docId = makeId(targetDataset.slice(0, 4));
        const ref = doc(db, 'workspaces', workspace.id, targetDataset, docId);
        createdDocRefs.push(ref);
        batch.set(ref, {
          ...rec,
          id: docId,
          workspaceId: workspace.id,
          ownerId: workspace.ownerId,
          authorizedUids: workspace.authorizedUids,
          importId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await setDoc(doc(db, 'workspaces', workspace.id, 'imports', importId), {
      id: importId,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      fileName: fileName.slice(0, 260),
      fileType: fileType.slice(0, 32),
      targetDataset,
      totalRows: validRecords.length + duplicateCount + failedCount,
      importedRows: validRecords.length,
      duplicateRows: duplicateCount,
      failedRows: failedCount,
      validationSummary: validationSummary.slice(0, 2000),
      status: 'COMPLETED',
      importedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'DATA_IMPORT_COMPLETED',
      importId,
      `Imported ${validRecords.length} ${targetDataset} rows from ${fileName} (${duplicateCount} duplicates skipped, ${failedCount} failed).`,
    );
    return importId;
  } catch (err) {
    // Best-effort cleanup of partially committed chunks + FAILED import status record
    try {
      for (let i = 0; i < createdDocRefs.length; i += chunkSize) {
        const cleanupBatch = writeBatch(db);
        for (const ref of createdDocRefs.slice(i, i + chunkSize)) {
          cleanupBatch.delete(ref);
        }
        await cleanupBatch.commit();
      }
      await setDoc(doc(db, 'workspaces', workspace.id, 'imports', importId), {
        id: importId,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        fileName: fileName.slice(0, 260),
        fileType: fileType.slice(0, 32),
        targetDataset,
        totalRows: validRecords.length + duplicateCount + failedCount,
        importedRows: 0,
        duplicateRows: duplicateCount,
        failedRows: validRecords.length + failedCount,
        validationSummary: `Import batch failed and rolled back cleanly: ${err instanceof Error ? err.message : 'Write rejected'}`.slice(0, 2000),
        status: 'FAILED',
        importedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Preserve primary batch failure
    }
    handleFirestoreError(err, OperationType.WRITE, batchPath);
  }
}

export async function rollbackImportBatch(
  workspace: Workspace,
  user: User,
  importRecord: DataImport,
): Promise<number> {
  const path = `workspaces/${workspace.id}/imports/${importRecord.id}`;
  try {
    const q = query(
      collection(db, 'workspaces', workspace.id, importRecord.targetDataset),
      where('authorizedUids', 'array-contains', user.uid),
      where('importId', '==', importRecord.id),
      limit(500),
    );
    const snap = await getDocs(q);
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(db);
      for (const d of snap.docs.slice(i, i + 400)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }

    await updateDoc(doc(db, 'workspaces', workspace.id, 'imports', importRecord.id), {
      status: 'ROLLED_BACK',
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'DATA_IMPORT_ROLLED_BACK',
      importRecord.id,
      `Rolled back import ${importRecord.fileName}; removed ${snap.docs.length} records from ${importRecord.targetDataset}.`,
    );
    return snap.docs.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveWorkspaceDocument(
  workspace: Workspace,
  collectionName: string,
  docId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const path = `workspaces/${workspace.id}/${collectionName}/${docId}`;
  try {
    await setDoc(doc(db, 'workspaces', workspace.id, collectionName, docId), {
      ...payload,
      id: docId,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateWorkspaceDocument(
  workspaceId: string,
  collectionName: string,
  docId: string,
  updates: Record<string, unknown>,
): Promise<void> {
  const path = `workspaces/${workspaceId}/${collectionName}/${docId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, collectionName, docId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function inviteWorkspaceMember(
  workspace: Workspace,
  user: User,
  email: string,
  role: UserRole,
): Promise<void> {
  const id = makeId('inv');
  const path = `workspaces/${workspace.id}/invites/${id}`;
  try {
    await setDoc(doc(db, 'workspaces', workspace.id, 'invites', id), {
      id,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      email: email.trim().toLowerCase(),
      role,
      invitedBy: user.uid,
      status: 'PENDING',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'MEMBER_INVITED',
      id,
      `Invited ${email} with role ${role}`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateMemberRole(
  workspace: Workspace,
  user: User,
  memberUid: string,
  role: UserRole,
): Promise<void> {
  const path = `workspaces/${workspace.id}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspace.id, 'members', memberUid), {
      role,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'MEMBER_ROLE_UPDATED',
      memberUid,
      `Updated member ${memberUid} role to ${role}`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function cancelInvite(
  workspaceId: string,
  inviteId: string,
): Promise<void> {
  const path = `workspaces/${workspaceId}/invites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'invites', inviteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export async function saveWorkflowBundle(
  workspace: Workspace,
  user: User,
  workflow: WorkflowDefinition,
  versionSnapshot?: WorkflowVersion,
  trigger?: WorkflowTrigger,
): Promise<void> {
  const path = `workspaces/${workspace.id}/workflowDefinitions/${workflow.id}`;
  const batch = writeBatch(db);
  const { createdAt: _c, updatedAt: _u, ...cleanWf } = stripUndefinedDeep(workflow);

  const wfRef = doc(db, 'workspaces', workspace.id, 'workflowDefinitions', workflow.id);
  const existingSnap = await getDoc(wfRef);

  if (!existingSnap.exists()) {
    batch.set(wfRef, {
      ...cleanWf,
      id: workflow.id,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(
      wfRef,
      stripUndefinedDeep({
        name: cleanWf.name,
        description: cleanWf.description,
        status: cleanWf.status,
        version: cleanWf.version,
        killSwitchActive: cleanWf.killSwitchActive,
        triggerType: cleanWf.triggerType,
        nodes: cleanWf.nodes,
        edges: cleanWf.edges,
        ...(cleanWf.aiExplanation !== undefined ? { aiExplanation: cleanWf.aiExplanation } : {}),
        updatedAt: serverTimestamp(),
      }),
    );
  }

  if (versionSnapshot) {
    const { createdAt: _vc, updatedAt: _vu, ...cleanVer } = stripUndefinedDeep(versionSnapshot);
    batch.set(doc(db, 'workspaces', workspace.id, 'workflowVersions', versionSnapshot.id), {
      ...cleanVer,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (trigger) {
    const { createdAt: _tc, updatedAt: _tu, ...cleanTrig } = stripUndefinedDeep(trigger);
    const trigRef = doc(db, 'workspaces', workspace.id, 'workflowTriggers', trigger.id);
    const existingTrig = await getDoc(trigRef);
    if (!existingTrig.exists()) {
      batch.set(trigRef, {
        ...cleanTrig,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(
        trigRef,
        stripUndefinedDeep({
          workflowName: cleanTrig.workflowName,
          triggerType: cleanTrig.triggerType,
          eventPattern: cleanTrig.eventPattern,
          ...(cleanTrig.thresholdValue !== undefined ? { thresholdValue: cleanTrig.thresholdValue } : {}),
          enabled: cleanTrig.enabled,
          ...(cleanTrig.lastTriggeredAt !== undefined ? { lastTriggeredAt: cleanTrig.lastTriggeredAt } : {}),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistWorkflowExecutionOutput(
  workspace: Workspace,
  user: User,
  execution: WorkflowExecution,
  steps: WorkflowExecutionStep[],
  createdApproval: WorkflowApproval | null,
  authorizedSideEffects: Array<{
    collection: 'purchaseOrders' | 'operationsTasks' | 'auditLogs';
    record: Record<string, unknown>;
    summary: string;
  }>,
  isExistingExecution = false,
): Promise<void> {
  const path = `workspaces/${workspace.id}/workflowExecutions/${execution.id}`;
  const batch = writeBatch(db);
  const { createdAt: _ec, updatedAt: _eu, ...cleanExec } = stripUndefinedDeep(execution);
  const execRef = doc(db, 'workspaces', workspace.id, 'workflowExecutions', execution.id);

  if (!isExistingExecution) {
    batch.set(execRef, {
      ...cleanExec,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      startedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(
      execRef,
      stripUndefinedDeep({
        status: cleanExec.status,
        currentNodeIds: cleanExec.currentNodeIds,
        completedNodeIds: cleanExec.completedNodeIds,
        skippedNodeIds: cleanExec.skippedNodeIds,
        contextData: cleanExec.contextData,
        ...(cleanExec.pendingApprovalId !== undefined ? { pendingApprovalId: cleanExec.pendingApprovalId } : {}),
        ...(cleanExec.errorMessage !== undefined ? { errorMessage: cleanExec.errorMessage } : {}),
        totalDurationMs: cleanExec.totalDurationMs,
        updatedAt: serverTimestamp(),
      }),
    );
  }

  for (const step of steps) {
    const { createdAt: _sc, updatedAt: _su, ...cleanStep } = stripUndefinedDeep(step);
    batch.set(doc(db, 'workspaces', workspace.id, 'workflowExecutionSteps', step.id), {
      ...cleanStep,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (createdApproval) {
    const { createdAt: _ac, updatedAt: _au, ...cleanApp } = stripUndefinedDeep(createdApproval);
    batch.set(doc(db, 'workspaces', workspace.id, 'workflowApprovals', createdApproval.id), {
      ...cleanApp,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      status: 'PENDING',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const eff of authorizedSideEffects) {
    const docId = makeId(eff.collection === 'purchaseOrders' ? 'po' : 'task');
    batch.set(doc(db, 'workspaces', workspace.id, eff.collection, docId), {
      ...stripUndefinedDeep(eff.record),
      id: docId,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      `WORKFLOW_${execution.status}`,
      execution.id,
      `Workflow "${execution.workflowName}" (${execution.mode}) reached status ${execution.status} across ${steps.length} step(s).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistApprovalDecision(
  workspace: Workspace,
  user: User,
  updatedApproval: WorkflowApproval,
  updatedExecution: WorkflowExecution,
  newSteps: WorkflowExecutionStep[] = [],
  authorizedSideEffects: Array<{
    collection: 'purchaseOrders' | 'operationsTasks' | 'auditLogs';
    record: Record<string, unknown>;
    summary: string;
  }> = [],
): Promise<void> {
  const path = `workspaces/${workspace.id}/workflowApprovals/${updatedApproval.id}`;
  const batch = writeBatch(db);

  batch.update(
    doc(db, 'workspaces', workspace.id, 'workflowApprovals', updatedApproval.id),
    stripUndefinedDeep({
      status: updatedApproval.status,
      decisionNote: updatedApproval.decisionNote || '',
      decidedBy: user.uid,
      decidedAt: updatedApproval.decidedAt || new Date().toISOString(),
      updatedAt: serverTimestamp(),
    }),
  );

  const cleanExec = stripUndefinedDeep(updatedExecution);
  batch.update(
    doc(db, 'workspaces', workspace.id, 'workflowExecutions', updatedExecution.id),
    stripUndefinedDeep({
      status: cleanExec.status,
      currentNodeIds: cleanExec.currentNodeIds,
      completedNodeIds: cleanExec.completedNodeIds,
      skippedNodeIds: cleanExec.skippedNodeIds,
      contextData: cleanExec.contextData,
      ...(cleanExec.pendingApprovalId !== undefined ? { pendingApprovalId: cleanExec.pendingApprovalId } : {}),
      ...(cleanExec.errorMessage !== undefined ? { errorMessage: cleanExec.errorMessage } : {}),
      totalDurationMs: cleanExec.totalDurationMs,
      updatedAt: serverTimestamp(),
    }),
  );

  for (const step of newSteps) {
    const { createdAt: _sc, updatedAt: _su, ...cleanStep } = stripUndefinedDeep(step);
    batch.set(doc(db, 'workspaces', workspace.id, 'workflowExecutionSteps', step.id), {
      ...cleanStep,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const eff of authorizedSideEffects) {
    const docId = makeId(eff.collection === 'purchaseOrders' ? 'po' : 'task');
    batch.set(doc(db, 'workspaces', workspace.id, eff.collection, docId), {
      ...stripUndefinedDeep(eff.record),
      id: docId,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      `WORKFLOW_APPROVAL_${updatedApproval.status}`,
      updatedApproval.id,
      `${updatedApproval.status} "${updatedApproval.actionTitle}" for workflow "${updatedApproval.workflowName}". ${updatedApproval.decisionNote || ''}`.trim(),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveWorkflowSuggestions(
  workspace: Workspace,
  suggestions: WorkflowSuggestion[],
): Promise<void> {
  const path = `workspaces/${workspace.id}/workflowSuggestions`;
  const batch = writeBatch(db);
  for (const s of suggestions) {
    const { createdAt: _sc, updatedAt: _su, ...cleanS } = stripUndefinedDeep(s);
    batch.set(doc(db, 'workspaces', workspace.id, 'workflowSuggestions', s.id), {
      ...cleanS,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Module 07: Predictive Risk Persistence Helpers ---

export async function persistRiskEvaluationBatch(
  workspace: Workspace,
  user: User,
  payload: {
    assessment: RiskAssessment;
    model: RiskModel;
    events: RiskEvent[];
    newAlerts: RiskAlert[];
    updatedAlerts: RiskAlert[];
    historyEntries: RiskHistoryEntry[];
    defaultRules: RiskRule[];
  },
  existingDataset: WorkspaceDataset,
): Promise<void> {
  const path = `workspaces/${workspace.id}/riskAssessments/${payload.assessment.id}`;
  const batch = writeBatch(db);

  const { createdAt: _ac, updatedAt: _au, ...cleanAssess } = stripUndefinedDeep(payload.assessment);
  batch.set(doc(db, 'workspaces', workspace.id, 'riskAssessments', payload.assessment.id), {
    ...cleanAssess,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    triggeredBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Ensure active risk model exists
  const existingModel = (existingDataset.riskModels || []).find(
    (m) => m.id === payload.model.id,
  );
  if (!existingModel) {
    const { createdAt: _mc, updatedAt: _mu, ...cleanModel } = stripUndefinedDeep(payload.model);
    batch.set(doc(db, 'workspaces', workspace.id, 'riskModels', payload.model.id), {
      ...cleanModel,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Seed default rules once if workspace has none
  if ((existingDataset.riskRules || []).length === 0) {
    for (const rule of payload.defaultRules) {
      const { createdAt: _rc, updatedAt: _ru, ...cleanRule } = stripUndefinedDeep(rule);
      batch.set(doc(db, 'workspaces', workspace.id, 'riskRules', rule.id), {
        ...cleanRule,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Cap batch writes cleanly below 450 operations
  for (const ev of payload.events.slice(0, 60)) {
    const { createdAt: _ec, updatedAt: _eu, ...cleanEv } = stripUndefinedDeep(ev);
    batch.set(doc(db, 'workspaces', workspace.id, 'riskEvents', ev.id), {
      ...cleanEv,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const al of payload.newAlerts.slice(0, 40)) {
    const { createdAt: _lc, updatedAt: _lu, ...cleanAl } = stripUndefinedDeep(al);
    batch.set(doc(db, 'workspaces', workspace.id, 'riskAlerts', al.id), {
      ...cleanAl,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const ual of payload.updatedAlerts.slice(0, 40)) {
    const cleanUal = stripUndefinedDeep(ual);
    batch.update(
      doc(db, 'workspaces', workspace.id, 'riskAlerts', ual.id),
      stripUndefinedDeep({
        status: cleanUal.status,
        severity: cleanUal.severity,
        riskScore: cleanUal.riskScore,
        occurrenceCount: cleanUal.occurrenceCount,
        timePeriod: cleanUal.timePeriod,
        description: cleanUal.description,
        supportingRecords: cleanUal.supportingRecords,
        scoreBreakdown: cleanUal.scoreBreakdown,
        updatedAt: serverTimestamp(),
      }),
    );
  }

  for (const h of payload.historyEntries.slice(0, 60)) {
    const { createdAt: _hc, updatedAt: _hu, ...cleanH } = stripUndefinedDeep(h);
    batch.set(doc(db, 'workspaces', workspace.id, 'riskHistory', h.id), {
      ...cleanH,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      actorUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'RISK_SCAN_COMPLETED',
      payload.assessment.id,
      `Predictive Risk Scan completed: score ${payload.assessment.overallScore}/100 across ${payload.assessment.evaluatedRecordsCount} records (${payload.assessment.alertCount} active alerts).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistRiskInvestigation(
  workspace: Workspace,
  user: User,
  alert: RiskAlert,
  investigationInput: Omit<
    RiskInvestigation,
    'id' | 'workspaceId' | 'ownerId' | 'authorizedUids' | 'investigatedBy' | 'createdAt' | 'updatedAt'
  >,
): Promise<RiskInvestigation> {
  const invId = makeId('rinv');
  const histId = makeId('rhist');
  const path = `workspaces/${workspace.id}/riskInvestigations/${invId}`;
  const batch = writeBatch(db);

  const invDoc = {
    ...stripUndefinedDeep(investigationInput),
    id: invId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    investigatedBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  batch.set(doc(db, 'workspaces', workspace.id, 'riskInvestigations', invId), invDoc);

  if (alert.status === 'OPEN' || alert.status === 'EMERGING') {
    batch.update(doc(db, 'workspaces', workspace.id, 'riskAlerts', alert.id), {
      status: 'UNDER_INVESTIGATION',
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'workspaces', workspace.id, 'riskHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    alertId: alert.id,
    alertTitle: alert.title.slice(0, 200),
    eventType: 'INVESTIGATED',
    actorUid: user.uid,
    actorLabel: user.displayName || user.email || 'Operator',
    previousStatus: alert.status,
    newStatus: alert.status === 'OPEN' || alert.status === 'EMERGING' ? 'UNDER_INVESTIGATION' : alert.status,
    comment: `AI Risk Investigation completed (${investigationInput.modelUsed}): ${investigationInput.summary.slice(0, 400)}`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'RISK_INVESTIGATED',
      alert.id,
      `Investigated risk alert "${alert.title}" with Gemini (${invId}).`,
    );
    return {
      ...(investigationInput as RiskInvestigation),
      id: invId,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      investigatedBy: user.uid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateRiskAlertLifecycle(
  workspace: Workspace,
  user: User,
  alert: RiskAlert,
  updates: {
    status?: RiskAlert['status'];
    assignedTo?: string;
    resolutionNote?: string;
  },
  eventType: RiskHistoryEntry['eventType'],
  comment: string,
): Promise<void> {
  const histId = makeId('rhist');
  const path = `workspaces/${workspace.id}/riskAlerts/${alert.id}`;
  const batch = writeBatch(db);

  const patchData: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.status !== undefined) patchData.status = updates.status;
  if (updates.assignedTo !== undefined) patchData.assignedTo = updates.assignedTo.slice(0, 160);
  if (updates.resolutionNote !== undefined) patchData.resolutionNote = updates.resolutionNote.slice(0, 1000);

  if (Object.keys(patchData).length > 1) {
    batch.update(doc(db, 'workspaces', workspace.id, 'riskAlerts', alert.id), stripUndefinedDeep(patchData));
  }

  batch.set(doc(db, 'workspaces', workspace.id, 'riskHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    alertId: alert.id,
    alertTitle: alert.title.slice(0, 200),
    eventType,
    actorUid: user.uid,
    actorLabel: user.displayName || user.email || 'Operator',
    ...(updates.status ? { previousStatus: alert.status, newStatus: updates.status } : {}),
    comment: comment.slice(0, 1500),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      `RISK_${eventType}`,
      alert.id,
      `${alert.title}: ${comment}`.slice(0, 1000),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createRiskMitigationAndTask(
  workspace: Workspace,
  user: User,
  alert: RiskAlert,
  input: {
    actionTitle: string;
    department: string;
    ownerName: string;
    dueDate: string;
    notes: string;
    createOperationsTask: boolean;
  },
): Promise<void> {
  const planId = makeId('rmit');
  const histId = makeId('rhist');
  const taskId = input.createOperationsTask ? makeId('ops') : undefined;
  const path = `workspaces/${workspace.id}/riskMitigationPlans/${planId}`;
  const batch = writeBatch(db);

  if (taskId) {
    batch.set(doc(db, 'workspaces', workspace.id, 'operationsTasks', taskId), {
      id: taskId,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      processName: input.actionTitle.slice(0, 160),
      department: input.department.slice(0, 80),
      assignee: input.ownerName.slice(0, 120),
      dueDate: input.dueDate.slice(0, 32),
      status: 'ON_TRACK',
      isRepetitive: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'workspaces', workspace.id, 'riskMitigationPlans', planId), {
    id: planId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    alertId: alert.id,
    alertTitle: alert.title.slice(0, 200),
    actionTitle: input.actionTitle.slice(0, 200),
    department: input.department.slice(0, 80),
    ownerName: input.ownerName.slice(0, 160),
    dueDate: input.dueDate.slice(0, 32),
    ...(taskId ? { linkedTaskId: taskId } : {}),
    status: 'PLANNED',
    notes: input.notes.slice(0, 1500),
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (alert.status !== 'RESOLVED') {
    batch.update(doc(db, 'workspaces', workspace.id, 'riskAlerts', alert.id), {
      status: 'MITIGATING',
      assignedTo: input.ownerName.slice(0, 160),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'workspaces', workspace.id, 'riskHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    alertId: alert.id,
    alertTitle: alert.title.slice(0, 200),
    eventType: 'MITIGATION_CREATED',
    actorUid: user.uid,
    actorLabel: user.displayName || user.email || 'Operator',
    previousStatus: alert.status,
    newStatus: alert.status !== 'RESOLVED' ? 'MITIGATING' : 'RESOLVED',
    comment: `Mitigation plan created: "${input.actionTitle}" assigned to ${input.ownerName} (due ${input.dueDate})${taskId ? ` + staged OperationsTask ${taskId}` : ''}.`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'RISK_MITIGATION_STAGED',
      planId,
      `Created corrective mitigation plan "${input.actionTitle}" for risk "${alert.title}".`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveWorkspaceRiskRule(
  workspace: Workspace,
  user: User,
  rule: RiskRule,
  isNew: boolean,
): Promise<void> {
  const path = `workspaces/${workspace.id}/riskRules/${rule.id}`;
  const cleanRule = stripUndefinedDeep(rule);
  try {
    if (isNew) {
      await setDoc(doc(db, 'workspaces', workspace.id, 'riskRules', rule.id), {
        ...cleanRule,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(
        doc(db, 'workspaces', workspace.id, 'riskRules', rule.id),
        stripUndefinedDeep({
          name: cleanRule.name,
          thresholdValue: cleanRule.thresholdValue,
          severity: cleanRule.severity,
          enabled: cleanRule.enabled,
          description: cleanRule.description,
          updatedAt: serverTimestamp(),
        }),
      );
    }
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      isNew ? 'RISK_RULE_CREATED' : 'RISK_RULE_UPDATED',
      rule.id,
      `${isNew ? 'Created' : 'Updated'} risk rule "${rule.name}" (${rule.metricKey} ${rule.operator} ${rule.thresholdValue}).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Module 08: Business Knowledge Graph Persistence ---

type BatchWriteOp =
  | { kind: 'set'; col: string; id: string; data: Record<string, unknown> }
  | { kind: 'update'; col: string; id: string; data: Record<string, unknown> };

async function commitWorkspaceBatchOps(
  workspaceId: string,
  ops: BatchWriteOp[],
): Promise<void> {
  const CHUNK_SIZE = 380;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, 'workspaces', workspaceId, op.col, op.id);
      if (op.kind === 'set') {
        batch.set(ref, op.data);
      } else {
        batch.update(ref, op.data);
      }
    }
    await batch.commit();
  }
}

export async function persistKnowledgeSyncBatch(
  workspace: Workspace,
  user: User,
  existingDataset: WorkspaceDataset,
  delta: {
    entitiesToWrite: KnowledgeEntity[];
    relationshipsToWrite: KnowledgeRelationship[];
    evidenceToWrite: KnowledgeEvidence[];
    factsToWrite: KnowledgeFact[];
    historyToWrite: KnowledgeHistoryEntry[];
    candidatesToWrite: EntityResolutionCandidate[];
    summary: {
      totalEntities: number;
      totalRelationships: number;
      totalFacts: number;
      pendingResolutions: number;
      activeContradictions: number;
    };
  },
): Promise<void> {
  const existingEntityIds = new Set((existingDataset.knowledgeEntities || []).map((e) => e.id));
  const existingRelIds = new Set((existingDataset.knowledgeRelationships || []).map((r) => r.id));
  const existingEvIds = new Set((existingDataset.knowledgeEvidence || []).map((ev) => ev.id));
  const existingFactIds = new Set((existingDataset.knowledgeFacts || []).map((f) => f.id));
  const existingHistIds = new Set((existingDataset.knowledgeHistory || []).map((h) => h.id));
  const existingCandIds = new Set((existingDataset.entityResolutionCandidates || []).map((c) => c.id));

  const ops: BatchWriteOp[] = [];
  const baseScope = {
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
  };

  for (const ev of delta.evidenceToWrite) {
    if (existingEvIds.has(ev.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(ev);
    ops.push({
      kind: 'set',
      col: 'knowledgeEvidence',
      id: ev.id,
      data: {
        ...clean,
        ...baseScope,
        actorUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const ent of delta.entitiesToWrite) {
    const clean = stripUndefinedDeep(ent);
    if (existingEntityIds.has(ent.id)) {
      ops.push({
        kind: 'update',
        col: 'knowledgeEntities',
        id: ent.id,
        data: stripUndefinedDeep({
          canonicalName: clean.canonicalName,
          normalizedName: clean.normalizedName,
          externalKey: clean.externalKey,
          aliases: clean.aliases,
          confidence: clean.confidence,
          status: clean.status,
          mergedIntoEntityId: clean.mergedIntoEntityId,
          attributesSummary: clean.attributesSummary,
          attributes: clean.attributes,
          lastObservedAt: clean.lastObservedAt,
          updatedAt: serverTimestamp(),
        }),
      });
    } else {
      const { createdAt: _c, updatedAt: _u, ...rest } = clean;
      ops.push({
        kind: 'set',
        col: 'knowledgeEntities',
        id: ent.id,
        data: {
          ...rest,
          ...baseScope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  for (const rel of delta.relationshipsToWrite) {
    if (existingRelIds.has(rel.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(rel);
    ops.push({
      kind: 'set',
      col: 'knowledgeRelationships',
      id: rel.id,
      data: {
        ...clean,
        ...baseScope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const fact of delta.factsToWrite) {
    const clean = stripUndefinedDeep(fact);
    if (existingFactIds.has(fact.id)) {
      ops.push({
        kind: 'update',
        col: 'knowledgeFacts',
        id: fact.id,
        data: stripUndefinedDeep({
          entityId: clean.entityId,
          entityLabel: clean.entityLabel,
          validTo: clean.validTo,
          isSuperseded: clean.isSuperseded,
          supersededByFactId: clean.supersededByFactId,
          conflictStatus: clean.conflictStatus,
          conflictingFactIds: clean.conflictingFactIds,
          conflictNote: clean.conflictNote,
          updatedAt: serverTimestamp(),
        }),
      });
    } else {
      const { createdAt: _c, updatedAt: _u, ...rest } = clean;
      ops.push({
        kind: 'set',
        col: 'knowledgeFacts',
        id: fact.id,
        data: {
          ...rest,
          ...baseScope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  for (const cand of delta.candidatesToWrite) {
    if (existingCandIds.has(cand.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(cand);
    ops.push({
      kind: 'set',
      col: 'entityResolutionCandidates',
      id: cand.id,
      data: {
        ...clean,
        ...baseScope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const hist of delta.historyToWrite) {
    if (existingHistIds.has(hist.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(hist);
    ops.push({
      kind: 'set',
      col: 'knowledgeHistory',
      id: hist.id,
      data: {
        ...clean,
        ...baseScope,
        actorUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  const path = `workspaces/${workspace.id}/knowledgeEntities`;
  try {
    if (ops.length > 0) {
      await commitWorkspaceBatchOps(workspace.id, ops);
    }
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'KNOWLEDGE_GRAPH_SYNCED',
      workspace.id,
      `Synced Knowledge Graph: ${delta.summary.totalEntities} entities, ${delta.summary.totalRelationships} relationships, ${delta.summary.totalFacts} facts, ${delta.summary.pendingResolutions} pending resolutions, ${delta.summary.activeContradictions} contradictions.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistExtractedDocumentBundle(
  workspace: Workspace,
  user: User,
  existingDataset: WorkspaceDataset,
  bundle: {
    document: KnowledgeDocument;
    documentEntity: KnowledgeEntity;
    evidence: KnowledgeEvidence;
    newEntities: KnowledgeEntity[];
    newRelationships: KnowledgeRelationship[];
    newFacts: KnowledgeFact[];
    updatedContradictionFacts: KnowledgeFact[];
    newCandidates: EntityResolutionCandidate[];
    historyEntries: KnowledgeHistoryEntry[];
  },
): Promise<void> {
  const existingEntityIds = new Set((existingDataset.knowledgeEntities || []).map((e) => e.id));
  const existingRelIds = new Set((existingDataset.knowledgeRelationships || []).map((r) => r.id));
  const existingFactIds = new Set((existingDataset.knowledgeFacts || []).map((f) => f.id));
  const existingCandIds = new Set((existingDataset.entityResolutionCandidates || []).map((c) => c.id));
  const existingHistIds = new Set((existingDataset.knowledgeHistory || []).map((h) => h.id));

  const baseScope = {
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
  };

  const ops: BatchWriteOp[] = [];

  const { createdAt: _dc, updatedAt: _du, ...cleanDoc } = stripUndefinedDeep(bundle.document);
  ops.push({
    kind: 'set',
    col: 'knowledgeDocuments',
    id: bundle.document.id,
    data: {
      ...cleanDoc,
      ...baseScope,
      uploadedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
  });

  const { createdAt: _ec, updatedAt: _eu, ...cleanEv } = stripUndefinedDeep(bundle.evidence);
  ops.push({
    kind: 'set',
    col: 'knowledgeEvidence',
    id: bundle.evidence.id,
    data: {
      ...cleanEv,
      ...baseScope,
      actorUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
  });

  for (const ent of [bundle.documentEntity, ...bundle.newEntities]) {
    if (existingEntityIds.has(ent.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(ent);
    ops.push({
      kind: 'set',
      col: 'knowledgeEntities',
      id: ent.id,
      data: {
        ...clean,
        ...baseScope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const rel of bundle.newRelationships) {
    if (existingRelIds.has(rel.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(rel);
    ops.push({
      kind: 'set',
      col: 'knowledgeRelationships',
      id: rel.id,
      data: {
        ...clean,
        ...baseScope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const fact of bundle.newFacts) {
    if (existingFactIds.has(fact.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(fact);
    ops.push({
      kind: 'set',
      col: 'knowledgeFacts',
      id: fact.id,
      data: {
        ...clean,
        ...baseScope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const uf of bundle.updatedContradictionFacts) {
    if (!existingFactIds.has(uf.id)) continue;
    const clean = stripUndefinedDeep(uf);
    ops.push({
      kind: 'update',
      col: 'knowledgeFacts',
      id: uf.id,
      data: stripUndefinedDeep({
        conflictStatus: clean.conflictStatus,
        conflictingFactIds: clean.conflictingFactIds,
        conflictNote: clean.conflictNote,
        updatedAt: serverTimestamp(),
      }),
    });
  }

  for (const cand of bundle.newCandidates) {
    if (existingCandIds.has(cand.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(cand);
    ops.push({
      kind: 'set',
      col: 'entityResolutionCandidates',
      id: cand.id,
      data: {
        ...clean,
        ...baseScope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const hist of bundle.historyEntries) {
    if (existingHistIds.has(hist.id)) continue;
    const { createdAt: _c, updatedAt: _u, ...clean } = stripUndefinedDeep(hist);
    ops.push({
      kind: 'set',
      col: 'knowledgeHistory',
      id: hist.id,
      data: {
        ...clean,
        ...baseScope,
        actorUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  const path = `workspaces/${workspace.id}/knowledgeDocuments/${bundle.document.id}`;
  try {
    await commitWorkspaceBatchOps(workspace.id, ops);
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'KNOWLEDGE_DOCUMENT_EXTRACTED',
      bundle.document.id,
      `Extracted "${bundle.document.title}" (${bundle.document.documentType}): +${bundle.newEntities.length} entities, +${bundle.newRelationships.length} relationships, +${bundle.newFacts.length} facts.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function persistEntityResolutionDecision(
  workspace: Workspace,
  user: User,
  result: {
    updatedCandidate: EntityResolutionCandidate;
    updatedPrimaryEntity?: KnowledgeEntity;
    updatedDuplicateEntity?: KnowledgeEntity;
    updatedRelationships: KnowledgeRelationship[];
    updatedFacts: KnowledgeFact[];
    historyEntry: KnowledgeHistoryEntry;
  },
): Promise<void> {
  const ops: BatchWriteOp[] = [];
  const baseScope = {
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
  };

  const candClean = stripUndefinedDeep(result.updatedCandidate);
  ops.push({
    kind: 'update',
    col: 'entityResolutionCandidates',
    id: result.updatedCandidate.id,
    data: stripUndefinedDeep({
      status: candClean.status,
      reviewedByUid: user.uid,
      reviewedByLabel: candClean.reviewedByLabel,
      resolutionNote: candClean.resolutionNote,
      updatedAt: serverTimestamp(),
    }),
  });

  if (result.updatedPrimaryEntity) {
    const p = stripUndefinedDeep(result.updatedPrimaryEntity);
    ops.push({
      kind: 'update',
      col: 'knowledgeEntities',
      id: result.updatedPrimaryEntity.id,
      data: stripUndefinedDeep({
        aliases: p.aliases,
        lastObservedAt: p.lastObservedAt,
        updatedAt: serverTimestamp(),
      }),
    });
  }

  if (result.updatedDuplicateEntity) {
    const d = stripUndefinedDeep(result.updatedDuplicateEntity);
    ops.push({
      kind: 'update',
      col: 'knowledgeEntities',
      id: result.updatedDuplicateEntity.id,
      data: stripUndefinedDeep({
        status: d.status,
        mergedIntoEntityId: d.mergedIntoEntityId,
        lastObservedAt: d.lastObservedAt,
        updatedAt: serverTimestamp(),
      }),
    });
  }

  for (const rel of result.updatedRelationships) {
    const r = stripUndefinedDeep(rel);
    ops.push({
      kind: 'update',
      col: 'knowledgeRelationships',
      id: rel.id,
      data: stripUndefinedDeep({
        sourceEntityId: r.sourceEntityId,
        sourceEntityLabel: r.sourceEntityLabel,
        targetEntityId: r.targetEntityId,
        targetEntityLabel: r.targetEntityLabel,
        updatedAt: serverTimestamp(),
      }),
    });
  }

  for (const fact of result.updatedFacts) {
    const f = stripUndefinedDeep(fact);
    ops.push({
      kind: 'update',
      col: 'knowledgeFacts',
      id: fact.id,
      data: stripUndefinedDeep({
        entityId: f.entityId,
        entityLabel: f.entityLabel,
        updatedAt: serverTimestamp(),
      }),
    });
  }

  const { createdAt: _hc, updatedAt: _hu, ...cleanHist } = stripUndefinedDeep(result.historyEntry);
  ops.push({
    kind: 'set',
    col: 'knowledgeHistory',
    id: result.historyEntry.id,
    data: {
      ...cleanHist,
      ...baseScope,
      actorUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
  });

  const path = `workspaces/${workspace.id}/entityResolutionCandidates/${result.updatedCandidate.id}`;
  try {
    await commitWorkspaceBatchOps(workspace.id, ops);
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      `ENTITY_RESOLUTION_${result.updatedCandidate.status}`,
      result.updatedCandidate.id,
      result.historyEntry.summary.slice(0, 1000),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function persistFactConflictResolution(
  workspace: Workspace,
  user: User,
  result: {
    updatedFacts: KnowledgeFact[];
    historyEntries: KnowledgeHistoryEntry[];
  },
): Promise<void> {
  const ops: BatchWriteOp[] = [];
  const baseScope = {
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
  };

  for (const fact of result.updatedFacts) {
    const clean = stripUndefinedDeep(fact);
    ops.push({
      kind: 'update',
      col: 'knowledgeFacts',
      id: fact.id,
      data: stripUndefinedDeep({
        validTo: clean.validTo,
        isSuperseded: clean.isSuperseded,
        supersededByFactId: clean.supersededByFactId,
        conflictStatus: clean.conflictStatus,
        conflictNote: clean.conflictNote,
        updatedAt: serverTimestamp(),
      }),
    });
  }

  for (const hist of result.historyEntries) {
    const { createdAt: _hc, updatedAt: _hu, ...clean } = stripUndefinedDeep(hist);
    ops.push({
      kind: 'set',
      col: 'knowledgeHistory',
      id: hist.id,
      data: {
        ...clean,
        ...baseScope,
        actorUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  const path = `workspaces/${workspace.id}/knowledgeFacts`;
  try {
    await commitWorkspaceBatchOps(workspace.id, ops);
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'KNOWLEDGE_CONTRADICTION_RESOLVED',
      result.updatedFacts[0]?.entityId || workspace.id,
      result.historyEntries[0]?.summary.slice(0, 1000) || 'Resolved conflicting temporal facts.',
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Module 09: Opt-In Voice Assistant Session Summary Persistence (Zero Raw Audio) ---

export async function saveVoiceSessionSummary(
  workspace: Workspace,
  user: User,
  input: {
    title: string;
    turnCount: number;
    summaryText: string;
    lastTopic?: string;
  },
): Promise<VoiceSessionRecord> {
  const id = makeId('vsess');
  const path = `workspaces/${workspace.id}/voiceSessions/${id}`;
  const recordedAt = new Date().toISOString();
  const payload = stripUndefinedDeep({
    id,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    actorUid: user.uid,
    actorLabel: (user.displayName || user.email || 'Operator').slice(0, 160),
    title: input.title.trim().slice(0, 200),
    turnCount: Math.max(1, Math.min(500, Math.round(input.turnCount))),
    summaryText: input.summaryText.trim().slice(0, 4000),
    ...(input.lastTopic ? { lastTopic: input.lastTopic.trim().slice(0, 200) } : {}),
    recordedAt,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'workspaces', workspace.id, 'voiceSessions', id), payload);
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'VOICE_SESSION_SAVED',
      id,
      `Saved opt-in voice assistant summary "${payload.title}" (${payload.turnCount} turns). No raw audio stored.`,
    );
    return {
      id,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      actorUid: user.uid,
      actorLabel: payload.actorLabel,
      title: payload.title,
      turnCount: payload.turnCount,
      summaryText: payload.summaryText,
      lastTopic: payload.lastTopic,
      recordedAt,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteVoiceSessionSummary(
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const path = `workspaces/${workspaceId}/voiceSessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'voiceSessions', sessionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Module 12+: Unified Business Event Bus & E2E Demo Bundle Persistence ---

export async function persistBusinessEventBundle(params: {
  workspace: Workspace;
  user: User;
  event: BusinessEvent;
  riskAlerts?: RiskAlert[];
  riskAssessments?: RiskAssessment[];
  riskHistory?: RiskHistoryEntry[];
  knowledgeEntities?: KnowledgeEntity[];
  knowledgeRelationships?: KnowledgeRelationship[];
  knowledgeEvidence?: KnowledgeEvidence[];
  workflowTriggers?: WorkflowTrigger[];
  auditSummary?: string;
}): Promise<void> {
  const { workspace, user, event } = params;
  const batch = writeBatch(db);
  let opCount = 0;

  const commitIfFull = async () => {
    if (opCount >= 420) {
      await batch.commit();
      opCount = 0;
    }
  };

  // Immutable BusinessEvent record (uses createdAt only per rules)
  batch.set(
    doc(db, 'workspaces', workspace.id, 'businessEvents', event.id),
    stripUndefinedDeep({
      ...event,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      createdAt: serverTimestamp(),
    }),
  );
  opCount++;

  for (const alert of params.riskAlerts || []) {
    await commitIfFull();
    batch.set(
      doc(db, 'workspaces', workspace.id, 'riskAlerts', alert.id),
      stripUndefinedDeep({
        ...alert,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    opCount++;
  }

  for (const assessment of params.riskAssessments || []) {
    await commitIfFull();
    batch.set(
      doc(db, 'workspaces', workspace.id, 'riskAssessments', assessment.id),
      stripUndefinedDeep({
        ...assessment,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    opCount++;
  }

  for (const h of params.riskHistory || []) {
    await commitIfFull();
    batch.set(
      doc(db, 'workspaces', workspace.id, 'riskHistory', h.id),
      stripUndefinedDeep({
        ...h,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
      }),
    );
    opCount++;
  }

  for (const ent of params.knowledgeEntities || []) {
    await commitIfFull();
    batch.set(
      doc(db, 'workspaces', workspace.id, 'knowledgeEntities', ent.id),
      stripUndefinedDeep({
        ...ent,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    opCount++;
  }

  for (const rel of params.knowledgeRelationships || []) {
    await commitIfFull();
    batch.set(
      doc(db, 'workspaces', workspace.id, 'knowledgeRelationships', rel.id),
      stripUndefinedDeep({
        ...rel,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    opCount++;
  }

  for (const ev of params.knowledgeEvidence || []) {
    await commitIfFull();
    batch.set(
      doc(db, 'workspaces', workspace.id, 'knowledgeEvidence', ev.id),
      stripUndefinedDeep({
        ...ev,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
      }),
    );
    opCount++;
  }

  for (const trig of params.workflowTriggers || []) {
    await commitIfFull();
    batch.set(
      doc(db, 'workspaces', workspace.id, 'workflowTriggers', trig.id),
      stripUndefinedDeep({
        ...trig,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    opCount++;
  }

  try {
    if (opCount > 0) {
      await batch.commit();
    }
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'BUSINESS_EVENT_DISPATCHED',
      event.id,
      params.auditSummary ||
        `Event ${event.eventType} on ${event.sourceEntity} (${event.sourceEntityId}) triggered ${event.reactionsTriggered.length} cross-module reaction(s).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspace.id}/businessEvents/${event.id}`);
  }
}

export async function persistEcosystemDemoBundle(params: {
  workspace: Workspace;
  user: User;
  bundles: Record<string, Array<Record<string, unknown>>>;
}): Promise<{ recordsWritten: number }> {
  const { workspace, user, bundles } = params;
  const immutableCollections = new Set([
    'riskHistory',
    'knowledgeEvidence',
    'knowledgeHistory',
    'decisionSnapshots',
    'decisionHistory',
    'businessEvents',
  ]);

  // Phase 1: write all collections except final APPROVED workflowApprovals update
  const pendingApprovals = bundles.workflowApprovalsPending || [];
  const finalApprovals = bundles.workflowApprovals || [];

  const entries = Object.entries(bundles).filter(
    ([col]) => col !== 'workflowApprovalsPending' && col !== 'workflowApprovals',
  );

  let written = 0;
  let batch = writeBatch(db);
  let opCount = 0;

  const flushBatch = async () => {
    if (opCount > 0) {
      await batch.commit();
      batch = writeBatch(db);
      opCount = 0;
    }
  };

  try {
    for (const [colName, docs] of entries) {
      for (const item of docs) {
        const id = typeof item.id === 'string' && item.id ? item.id : makeId('demo');
        const payload = stripUndefinedDeep({
          ...item,
          id,
          workspaceId: workspace.id,
          ownerId: workspace.ownerId,
          authorizedUids: workspace.authorizedUids,
          createdAt: serverTimestamp(),
          ...(immutableCollections.has(colName) ? {} : { updatedAt: serverTimestamp() }),
        });
        batch.set(doc(db, 'workspaces', workspace.id, colName, id), payload);
        opCount++;
        written++;
        if (opCount >= 400) {
          await flushBatch();
        }
      }
    }

    // Create workflowApprovals in PENDING status first to satisfy lifecycle create rules
    for (const approval of pendingApprovals) {
      const id = typeof approval.id === 'string' ? approval.id : makeId('wappr');
      batch.set(
        doc(db, 'workspaces', workspace.id, 'workflowApprovals', id),
        stripUndefinedDeep({
          ...approval,
          id,
          status: 'PENDING',
          workspaceId: workspace.id,
          ownerId: workspace.ownerId,
          authorizedUids: workspace.authorizedUids,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      opCount++;
      written++;
      if (opCount >= 400) {
        await flushBatch();
      }
    }

    await flushBatch();

    // Phase 2: transition PENDING approvals to APPROVED per lifecycle update rule
    if (finalApprovals.length > 0) {
      for (const finalApproval of finalApprovals) {
        const id = typeof finalApproval.id === 'string' ? finalApproval.id : '';
        if (!id) continue;
        batch.update(
          doc(db, 'workspaces', workspace.id, 'workflowApprovals', id),
          stripUndefinedDeep({
            status: finalApproval.status || 'APPROVED',
            decisionNote: finalApproval.decisionNote || 'Approved during 12-Step E2E Synthetic Demo.',
            decidedBy: user.uid,
            decidedAt: finalApproval.decidedAt || new Date().toISOString(),
            updatedAt: serverTimestamp(),
          }),
        );
        opCount++;
        if (opCount >= 400) {
          await flushBatch();
        }
      }
      await flushBatch();
    }

    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'SYNTHETIC_DEMO_E2E_EXECUTED',
      workspace.id,
      `Executed 12-Step Unified Ecosystem End-to-End [SYNTHETIC DEMO] (${written} synchronized records).`,
    );

    return { recordsWritten: written };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspace.id}/businessEvents`);
  }
}



