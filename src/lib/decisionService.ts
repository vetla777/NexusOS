import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { apiPost } from './apiClient';
import { db, handleFirestoreError, OperationType } from './firebase';
import { makeId, persistKnowledgeSyncBatch, writeAuditLog } from './workspaceService';
import type {
  BusinessDecision,
  DecisionAlternative,
  DecisionAssumption,
  DecisionEvidenceRecord,
  DecisionHistoryEntry,
  DecisionLesson,
  DecisionOutcomeMetric,
  DecisionReview,
  DecisionSnapshot,
  DecisionVerdict,
  KnowledgeEntity,
  KnowledgeEvidence,
  KnowledgeRelationship,
  Workspace,
  WorkspaceDataset,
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

export async function createDecisionWithSnapshot(params: {
  workspace: Workspace;
  user: User;
  dataset: WorkspaceDataset;
  decisionInput: {
    title: string;
    category: BusinessDecision['category'];
    description: string;
    problemStatement: string;
    expectedOutcomeSummary: string;
    decisionDate: string;
    businessUnit: string;
    followUpDate: string;
    retentionPolicyDays: number;
    linkedEntityRefs: BusinessDecision['linkedEntityRefs'];
    linkedRiskAlertIds: string[];
    linkedScenarioIds: string[];
    linkedRecommendationIds: string[];
    linkedPreviousDecisionIds: string[];
  };
  assumptions: Array<{ statement: string; category: DecisionAssumption['category']; confidenceLevel: DecisionAssumption['confidenceLevel'] }>;
  alternatives: Array<{ title: string; description: string; estimatedUpside: string; estimatedRisk: string; rejectionReason: string }>;
  evidence: Array<{
    evidenceType: DecisionEvidenceRecord['evidenceType'];
    title: string;
    sourceRefId: string;
    summary: string;
    metricValue?: number;
    metricUnit?: string;
  }>;
  expectedMetrics: Array<{
    metricKey: DecisionOutcomeMetric['metricKey'];
    metricLabel: string;
    unit: DecisionOutcomeMetric['unit'];
    expectedValue: number;
    baselineValue: number;
    sourceNote: string;
  }>;
}): Promise<{ decision: BusinessDecision; snapshot: DecisionSnapshot }> {
  const { workspace, user, dataset, decisionInput, assumptions, alternatives, evidence, expectedMetrics } = params;
  const decisionId = makeId('dec');
  const nowIso = new Date().toISOString();

  // Capture immutable baseline business snapshot via server engine
  const { snapshot } = await apiPost<{ snapshot: DecisionSnapshot }>('/api/decisions/snapshot', {
    workspaceId: workspace.id,
    decisionId,
    snapshotVersion: 1,
    dataset,
  });

  const cleanSnapshot: DecisionSnapshot = {
    ...snapshot,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    capturedBy: user.uid,
  };

  const decisionDoc: BusinessDecision = stripUndefinedDeep({
    id: decisionId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    title: decisionInput.title.trim().slice(0, 200),
    category: decisionInput.category,
    description: decisionInput.description.trim().slice(0, 3000),
    problemStatement: decisionInput.problemStatement.trim().slice(0, 2000),
    expectedOutcomeSummary: decisionInput.expectedOutcomeSummary.trim().slice(0, 2000),
    decisionDate: decisionInput.decisionDate,
    decisionOwnerUid: user.uid,
    decisionOwnerLabel: (user.displayName || user.email || 'Decision Owner').slice(0, 160),
    businessUnit: decisionInput.businessUnit.trim().slice(0, 120) || 'Executive',
    status: 'APPROVED',
    verdict: 'PENDING',
    followUpDate: decisionInput.followUpDate,
    nextReviewDate: decisionInput.followUpDate,
    retentionPolicyDays: Math.max(30, decisionInput.retentionPolicyDays || 1825),
    version: 1,
    linkedEntityRefs: decisionInput.linkedEntityRefs.slice(0, 40),
    linkedRiskAlertIds: decisionInput.linkedRiskAlertIds.slice(0, 30),
    linkedScenarioIds: decisionInput.linkedScenarioIds.slice(0, 30),
    linkedRecommendationIds: decisionInput.linkedRecommendationIds.slice(0, 30),
    linkedPreviousDecisionIds: decisionInput.linkedPreviousDecisionIds.slice(0, 30),
    latestSnapshotId: cleanSnapshot.id,
    createdBy: user.uid,
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'workspaces', workspace.id, 'businessDecisions', decisionId), {
    ...decisionDoc,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'workspaces', workspace.id, 'decisionSnapshots', cleanSnapshot.id), {
    ...stripUndefinedDeep(cleanSnapshot),
    createdAt: serverTimestamp(),
  });

  for (const a of assumptions) {
    if (!a.statement.trim()) continue;
    const aid = makeId('dass');
    batch.set(doc(db, 'workspaces', workspace.id, 'decisionAssumptions', aid), {
      id: aid,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      decisionId,
      statement: a.statement.trim().slice(0, 1000),
      category: a.category,
      confidenceLevel: a.confidenceLevel,
      validationStatus: 'UNVERIFIED',
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const alt of alternatives) {
    if (!alt.title.trim()) continue;
    const altid = makeId('dalt');
    batch.set(doc(db, 'workspaces', workspace.id, 'decisionAlternatives', altid), {
      id: altid,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      decisionId,
      title: alt.title.trim().slice(0, 200),
      description: alt.description.trim().slice(0, 1500),
      estimatedUpside: alt.estimatedUpside.trim().slice(0, 600),
      estimatedRisk: alt.estimatedRisk.trim().slice(0, 600),
      rejectionReason: alt.rejectionReason.trim().slice(0, 1000),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  for (const ev of evidence) {
    if (!ev.title.trim()) continue;
    const evid = makeId('deved');
    batch.set(
      doc(db, 'workspaces', workspace.id, 'decisionEvidence', evid),
      stripUndefinedDeep({
        id: evid,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        decisionId,
        evidenceType: ev.evidenceType,
        title: ev.title.trim().slice(0, 200),
        sourceRefId: ev.sourceRefId.trim().slice(0, 160),
        summary: ev.summary.trim().slice(0, 2000),
        metricValue: ev.metricValue,
        metricUnit: ev.metricUnit,
        recordedAt: nowIso,
        addedBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  }

  for (const met of expectedMetrics) {
    const mid = makeId('dout');
    batch.set(doc(db, 'workspaces', workspace.id, 'decisionOutcomeMetrics', mid), {
      id: mid,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      decisionId,
      metricKey: met.metricKey,
      metricLabel: met.metricLabel.trim().slice(0, 160),
      unit: met.unit,
      expectedValue: Number(met.expectedValue),
      baselineValue: Number(met.baselineValue),
      status: 'AWAITING_ACTUAL',
      sourceNote: met.sourceNote.trim().slice(0, 500) || 'Baseline target recorded at decision creation.',
      recordedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Initial follow-up schedule record
  const revId = makeId('drev');
  batch.set(doc(db, 'workspaces', workspace.id, 'decisionReviews', revId), {
    id: revId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisionId,
    decisionTitle: decisionDoc.title,
    reviewerUid: user.uid,
    reviewerLabel: decisionDoc.decisionOwnerLabel,
    scheduledDate: decisionDoc.followUpDate,
    status: 'SCHEDULED',
    verdict: 'PENDING',
    assessmentNotes: '',
    confoundingFactorsNote: '',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Immutable initial version history entry
  const histId = makeId('dhist');
  batch.set(doc(db, 'workspaces', workspace.id, 'decisionHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisionId,
    version: 1,
    eventType: 'CREATED',
    actorUid: user.uid,
    actorLabel: decisionDoc.decisionOwnerLabel,
    summary: `Created decision "${decisionDoc.title}" (${decisionDoc.category}) with immutable context snapshot ${cleanSnapshot.id}, ${assumptions.length} assumption(s), ${evidence.length} evidence link(s), and follow-up due ${decisionDoc.followUpDate}.`,
    recordedAt: nowIso,
    createdAt: serverTimestamp(),
  });

  const path = `workspaces/${workspace.id}/businessDecisions/${decisionId}`;
  try {
    await batch.commit();
    await writeAuditLog(
      workspace.id,
      user,
      workspace.authorizedUids,
      'DECISION_MEMORY_CREATED',
      decisionId,
      `Recorded institutional decision "${decisionDoc.title}" (${decisionDoc.category}) with immutable snapshot ${cleanSnapshot.id}.`,
    );
    return { decision: decisionDoc, snapshot: cleanSnapshot };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function addDecisionEvidence(
  workspace: Workspace,
  user: User,
  decision: BusinessDecision,
  evidence: {
    evidenceType: DecisionEvidenceRecord['evidenceType'];
    title: string;
    sourceRefId: string;
    summary: string;
    metricValue?: number;
    metricUnit?: string;
  },
): Promise<void> {
  const evid = makeId('deved');
  const histId = makeId('dhist');
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);

  batch.set(
    doc(db, 'workspaces', workspace.id, 'decisionEvidence', evid),
    stripUndefinedDeep({
      id: evid,
      workspaceId: workspace.id,
      ownerId: workspace.ownerId,
      authorizedUids: workspace.authorizedUids,
      decisionId: decision.id,
      evidenceType: evidence.evidenceType,
      title: evidence.title.trim().slice(0, 200),
      sourceRefId: evidence.sourceRefId.trim().slice(0, 160),
      summary: evidence.summary.trim().slice(0, 2000),
      metricValue: evidence.metricValue,
      metricUnit: evidence.metricUnit,
      recordedAt: nowIso,
      addedBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  batch.set(doc(db, 'workspaces', workspace.id, 'decisionHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisionId: decision.id,
    version: decision.version,
    eventType: 'EVIDENCE_ADDED',
    actorUid: user.uid,
    actorLabel: (user.displayName || user.email || 'Operator').slice(0, 160),
    summary: `Linked ${evidence.evidenceType} evidence "${evidence.title}" (${evidence.sourceRefId}).`,
    recordedAt: nowIso,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function recordDecisionOutcomeResult(params: {
  workspace: Workspace;
  user: User;
  decision: BusinessDecision;
  metric: DecisionOutcomeMetric;
  actualValueInput: number | null;
  dataset?: WorkspaceDataset;
  sourceNote?: string;
}): Promise<DecisionOutcomeMetric> {
  const { workspace, user, decision, metric, actualValueInput, dataset, sourceNote } = params;
  const { outcomeMetric } = await apiPost<{ outcomeMetric: DecisionOutcomeMetric }>(
    '/api/decisions/evaluate-outcome',
    {
      workspaceId: workspace.id,
      metric,
      actualValueInput,
      dataset,
      measurementDate: new Date().toISOString().slice(0, 10),
      sourceNote,
    },
  );

  const histId = makeId('dhist');
  const batch = writeBatch(db);
  batch.update(
    doc(db, 'workspaces', workspace.id, 'decisionOutcomeMetrics', metric.id),
    stripUndefinedDeep({
      actualValue: outcomeMetric.actualValue,
      varianceAbsolute: outcomeMetric.varianceAbsolute,
      variancePct: outcomeMetric.variancePct,
      measurementDate: outcomeMetric.measurementDate,
      status: outcomeMetric.status,
      sourceNote: outcomeMetric.sourceNote,
      updatedAt: serverTimestamp(),
    }),
  );

  batch.set(doc(db, 'workspaces', workspace.id, 'decisionHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisionId: decision.id,
    version: decision.version,
    eventType: 'OUTCOME_RECORDED',
    actorUid: user.uid,
    actorLabel: (user.displayName || user.email || 'Reviewer').slice(0, 160),
    summary: `Recorded outcome for "${outcomeMetric.metricLabel}": expected ${outcomeMetric.expectedValue}, actual ${outcomeMetric.actualValue ?? 'pending'} (${outcomeMetric.status}).`,
    recordedAt: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  return outcomeMetric;
}

export async function updateAssumptionValidation(params: {
  workspace: Workspace;
  user: User;
  decision: BusinessDecision;
  assumption: DecisionAssumption;
  validationStatus: DecisionAssumption['validationStatus'];
  validationNotes: string;
}): Promise<void> {
  const { workspace, user, decision, assumption, validationStatus, validationNotes } = params;
  const histId = makeId('dhist');
  const batch = writeBatch(db);

  batch.update(doc(db, 'workspaces', workspace.id, 'decisionAssumptions', assumption.id), {
    validationStatus,
    validationNotes: validationNotes.trim().slice(0, 1000),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'workspaces', workspace.id, 'decisionHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisionId: decision.id,
    version: decision.version,
    eventType: 'ASSUMPTION_UPDATED',
    actorUid: user.uid,
    actorLabel: (user.displayName || user.email || 'Reviewer').slice(0, 160),
    summary: `Marked assumption "${assumption.statement.slice(0, 80)}" as ${validationStatus}.`,
    recordedAt: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });

  await batch.commit();
}

export async function completeDecisionReview(params: {
  workspace: Workspace;
  user: User;
  decision: BusinessDecision;
  existingReview?: DecisionReview;
  verdict: DecisionVerdict;
  assessmentNotes: string;
  unexpectedConsequences?: string;
  confoundingFactorsNote: string;
}): Promise<void> {
  const { workspace, user, decision, existingReview, verdict, assessmentNotes, unexpectedConsequences, confoundingFactorsNote } = params;
  const nowDate = new Date().toISOString().slice(0, 10);
  const nextVersion = decision.version + 1;
  const histId = makeId('dhist');
  const batch = writeBatch(db);

  if (existingReview) {
    batch.update(
      doc(db, 'workspaces', workspace.id, 'decisionReviews', existingReview.id),
      stripUndefinedDeep({
        status: 'COMPLETED',
        completedDate: nowDate,
        verdict,
        assessmentNotes: assessmentNotes.trim().slice(0, 3000),
        unexpectedConsequences: unexpectedConsequences?.trim().slice(0, 1500),
        confoundingFactorsNote: confoundingFactorsNote.trim().slice(0, 1500),
        updatedAt: serverTimestamp(),
      }),
    );
  } else {
    const revId = makeId('drev');
    batch.set(
      doc(db, 'workspaces', workspace.id, 'decisionReviews', revId),
      stripUndefinedDeep({
        id: revId,
        workspaceId: workspace.id,
        ownerId: workspace.ownerId,
        authorizedUids: workspace.authorizedUids,
        decisionId: decision.id,
        decisionTitle: decision.title,
        reviewerUid: user.uid,
        reviewerLabel: (user.displayName || user.email || 'Reviewer').slice(0, 160),
        scheduledDate: decision.followUpDate,
        completedDate: nowDate,
        status: 'COMPLETED',
        verdict,
        assessmentNotes: assessmentNotes.trim().slice(0, 3000),
        unexpectedConsequences: unexpectedConsequences?.trim().slice(0, 1500),
        confoundingFactorsNote: confoundingFactorsNote.trim().slice(0, 1500),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  }

  batch.update(doc(db, 'workspaces', workspace.id, 'businessDecisions', decision.id), {
    status: 'REVIEWED',
    verdict,
    version: nextVersion,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'workspaces', workspace.id, 'decisionHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisionId: decision.id,
    version: nextVersion,
    eventType: 'REVIEWED',
    actorUid: user.uid,
    actorLabel: (user.displayName || user.email || 'Reviewer').slice(0, 160),
    previousStateSummary: `status=${decision.status}, verdict=${decision.verdict}`,
    summary: `Completed follow-up review with verdict ${verdict}: ${assessmentNotes.slice(0, 300)}`,
    recordedAt: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  await writeAuditLog(
    workspace.id,
    user,
    workspace.authorizedUids,
    'DECISION_REVIEW_COMPLETED',
    decision.id,
    `Completed review for decision "${decision.title}" -> verdict ${verdict}.`,
  );
}

export async function archiveDecisionRecord(
  workspace: Workspace,
  user: User,
  decision: BusinessDecision,
): Promise<void> {
  const nextVersion = decision.version + 1;
  const histId = makeId('dhist');
  const batch = writeBatch(db);

  batch.update(doc(db, 'workspaces', workspace.id, 'businessDecisions', decision.id), {
    status: 'ARCHIVED',
    version: nextVersion,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'workspaces', workspace.id, 'decisionHistory', histId), {
    id: histId,
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisionId: decision.id,
    version: nextVersion,
    eventType: 'ARCHIVED',
    actorUid: user.uid,
    actorLabel: (user.displayName || user.email || 'Admin').slice(0, 160),
    previousStateSummary: `status=${decision.status}`,
    summary: `Archived decision "${decision.title}" (history and context snapshot preserved under ${decision.retentionPolicyDays}-day retention policy).`,
    recordedAt: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  await writeAuditLog(
    workspace.id,
    user,
    workspace.authorizedUids,
    'DECISION_ARCHIVED',
    decision.id,
    `Archived decision "${decision.title}".`,
  );
}

export async function runDecisionLearningAndPersist(
  workspace: Workspace,
  user: User,
  dataset: WorkspaceDataset,
): Promise<{
  newLessonsCount: number;
  reminders: Array<{
    decisionId: string;
    decisionTitle: string;
    category: string;
    ownerLabel: string;
    followUpDate: string;
    daysUntilDue: number;
    urgency: 'OVERDUE' | 'DUE_SOON' | 'SCHEDULED';
    pendingOutcomeCount: number;
  }>;
}> {
  const res = await apiPost<{
    newLessons: DecisionLesson[];
    reminders: Array<{
      decisionId: string;
      decisionTitle: string;
      category: string;
      ownerLabel: string;
      followUpDate: string;
      daysUntilDue: number;
      urgency: 'OVERDUE' | 'DUE_SOON' | 'SCHEDULED';
      pendingOutcomeCount: number;
    }>;
  }>('/api/decisions/learn', {
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisions: dataset.businessDecisions || [],
    assumptions: dataset.decisionAssumptions || [],
    outcomes: dataset.decisionOutcomeMetrics || [],
    reviews: dataset.decisionReviews || [],
    existingLessons: dataset.decisionLessons || [],
  });

  if (res.newLessons.length > 0) {
    const batch = writeBatch(db);
    for (const lesson of res.newLessons.slice(0, 50)) {
      batch.set(
        doc(db, 'workspaces', workspace.id, 'decisionLessons', lesson.id),
        {
          ...stripUndefinedDeep(lesson),
          workspaceId: workspace.id,
          ownerId: workspace.ownerId,
          authorizedUids: workspace.authorizedUids,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );
    }
    await batch.commit();
  }

  return { newLessonsCount: res.newLessons.length, reminders: res.reminders };
}

export async function syncDecisionsToKnowledgeGraph(
  workspace: Workspace,
  user: User,
  dataset: WorkspaceDataset,
): Promise<{ entitiesSynced: number; relationshipsSynced: number }> {
  const res = await apiPost<{
    entities: KnowledgeEntity[];
    relationships: KnowledgeRelationship[];
    evidence: KnowledgeEvidence[];
  }>('/api/decisions/sync-knowledge', {
    workspaceId: workspace.id,
    ownerId: workspace.ownerId,
    authorizedUids: workspace.authorizedUids,
    decisions: dataset.businessDecisions || [],
    existingEntities: dataset.knowledgeEntities || [],
  });

  if (res.entities.length > 0 || res.relationships.length > 0) {
    await persistKnowledgeSyncBatch(workspace, user, dataset, {
      entitiesToWrite: res.entities,
      relationshipsToWrite: res.relationships,
      evidenceToWrite: res.evidence,
      factsToWrite: [],
      historyToWrite: [],
      candidatesToWrite: [],
      summary: {
        totalEntities: res.entities.length,
        totalRelationships: res.relationships.length,
        totalFacts: 0,
        pendingResolutions: 0,
        activeContradictions: 0,
      },
    });
  }

  return {
    entitiesSynced: res.entities.length,
    relationshipsSynced: res.relationships.length,
  };
}

export async function generateDecisionAiSummary(params: {
  workspace: Workspace;
  decision: BusinessDecision;
  evidence: DecisionEvidenceRecord[];
  assumptions: DecisionAssumption[];
  outcomes: DecisionOutcomeMetric[];
  snapshot?: DecisionSnapshot;
  reviews: DecisionReview[];
}): Promise<{ summary: string; modelUsed: string }> {
  const out = await apiPost<{ summary: string; modelUsed: string }>('/api/decisions/advisor', {
    workspaceId: params.workspace.id,
    mode: 'SUMMARY',
    decision: params.decision,
    evidence: params.evidence,
    assumptions: params.assumptions,
    outcomes: params.outcomes,
    snapshot: params.snapshot,
    reviews: params.reviews,
  });

  await updateDoc(
    doc(db, 'workspaces', params.workspace.id, 'businessDecisions', params.decision.id),
    {
      aiSummary: out.summary.slice(0, 4000),
      updatedAt: serverTimestamp(),
    },
  );
  return out;
}

export async function askDecisionMemoryAdvisor(params: {
  workspaceId: string;
  question: string;
  dataset: WorkspaceDataset;
}): Promise<{
  answer: string;
  modelUsed: string;
  citedDecisionIds: string[];
  keyLessons: string[];
  caveat: string;
}> {
  return apiPost('/api/decisions/advisor', {
    workspaceId: params.workspaceId,
    mode: 'ADVISOR',
    question: params.question,
    decisions: params.dataset.businessDecisions || [],
    assumptions: params.dataset.decisionAssumptions || [],
    outcomes: params.dataset.decisionOutcomeMetrics || [],
    lessons: params.dataset.decisionLessons || [],
  });
}

export type { DecisionAlternative };
