import crypto from 'node:crypto';
import type {
  EntityResolutionCandidate,
  KnowledgeDocument,
  KnowledgeEntity,
  KnowledgeEntityType,
  KnowledgeEvidence,
  KnowledgeFact,
  KnowledgeHistoryEntry,
  KnowledgeRelationBasis,
  KnowledgeRelationship,
  UserRole,
  WorkspaceDataset,
} from '../../src/types/nexus.ts';

export class KnowledgeGraphError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'KNOWLEDGE_GRAPH_ERROR') {
    super(message);
    this.name = 'KnowledgeGraphError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface KnowledgeActorContext {
  workspaceId: string;
  uid: string;
  userRole: UserRole;
  ownerId: string;
  authorizedUids: string[];
  actorLabel: string;
}

export const ALL_KNOWLEDGE_ENTITY_TYPES: KnowledgeEntityType[] = [
  'PRODUCT',
  'CUSTOMER',
  'SUPPLIER',
  'EMPLOYEE',
  'LOCATION',
  'SALE',
  'INVOICE',
  'EXPENSE',
  'PURCHASE_ORDER',
  'INVENTORY',
  'BUSINESS_PROCESS',
  'DOCUMENT',
  'RISK',
  'AI_RECOMMENDATION',
  'MANAGEMENT_DECISION',
];

const ENTITY_CATEGORY_LABELS: Record<KnowledgeEntityType, string> = {
  PRODUCT: 'Product',
  CUSTOMER: 'Customer',
  SUPPLIER: 'Supplier',
  EMPLOYEE: 'Employee',
  LOCATION: 'Location',
  SALE: 'Sale',
  INVOICE: 'Invoice',
  EXPENSE: 'Expense',
  PURCHASE_ORDER: 'Purchase Order',
  INVENTORY: 'Inventory',
  BUSINESS_PROCESS: 'Business Process',
  DOCUMENT: 'Document',
  RISK: 'Risk Alert',
  AI_RECOMMENDATION: 'AI Recommendation',
  MANAGEMENT_DECISION: 'Management Decision',
};

const LEGAL_SUFFIXES = new Set([
  'ltd',
  'limited',
  'inc',
  'incorporated',
  'llc',
  'llp',
  'corp',
  'corporation',
  'co',
  'company',
  'plc',
  'gmbh',
  'sa',
  'pte',
  'pvt',
  'bv',
  'ag',
]);

const ABBREVIATION_MAP: Record<string, string> = {
  tech: 'technologies',
  techno: 'technologies',
  intl: 'international',
  mfg: 'manufacturing',
  sys: 'systems',
  svcs: 'services',
  svc: 'service',
  dist: 'distribution',
  sol: 'solutions',
  eng: 'engineering',
  grp: 'group',
  ind: 'industries',
  prod: 'products',
  dept: 'department',
};

export function stableKgId(prefix: string, rawKey: string): string {
  const hash = crypto.createHash('sha1').update(rawKey).digest('hex').slice(0, 18);
  return `${prefix}_${hash}`;
}

export function normalizeEntityName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = cleaned
    .split(' ')
    .filter(Boolean)
    .filter((t) => !LEGAL_SUFFIXES.has(t))
    .map((t) => ABBREVIATION_MAP[t] || t);
  return (tokens.join(' ') || cleaned || 'unnamed').slice(0, 200);
}

export function normalizeFactValue(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9.\-:/\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function jaroWinklerSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;

  const matchDistance = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatches = new Array<boolean>(a.length).fill(false);
  const bMatches = new Array<boolean>(b.length).fill(false);

  let matches = 0;
  for (let i = 0; i < a.length; i += 1) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, b.length);
    for (let j = start; j < end; j += 1) {
      if (bMatches[j] || a[i] !== b[j]) continue;
      aMatches[i] = true;
      bMatches[j] = true;
      matches += 1;
      break;
    }
  }
  if (matches === 0) return 0;

  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k += 1;
    if (a[i] !== b[k]) t += 1;
    k += 1;
  }

  const m = matches;
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3;

  let prefix = 0;
  for (let i = 0; i < Math.min(4, a.length, b.length); i += 1) {
    if (a[i] === b[i]) prefix += 1;
    else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function computeEntityNameSimilarity(
  nameA: string,
  nameB: string,
): { score: number; signals: string[] } {
  const rawA = nameA.toLowerCase().trim();
  const rawB = nameB.toLowerCase().trim();
  const normA = normalizeEntityName(nameA);
  const normB = normalizeEntityName(nameB);
  const signals: string[] = [];

  if (!normA || !normB) return { score: 0, signals: [] };

  if (rawA === rawB) {
    return { score: 1, signals: ['exact_raw_name_match'] };
  }
  if (normA === normB) {
    signals.push('normalized_legal_stem_match');
    return { score: 0.96, signals };
  }

  const jwNorm = jaroWinklerSimilarity(normA, normB);
  const tokensA = new Set(normA.split(' ').filter(Boolean));
  const tokensB = new Set(normB.split(' ').filter(Boolean));
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size || 1;
  const jaccard = intersection / union;

  // Prefix containment check (e.g. "abc tech" vs "abc technologies")
  let prefixOverlap = 0;
  const arrA = Array.from(tokensA);
  const arrB = Array.from(tokensB);
  for (const ta of arrA) {
    if (arrB.some((tb) => tb === ta || (ta.length >= 3 && tb.startsWith(ta)) || (tb.length >= 3 && ta.startsWith(tb)))) {
      prefixOverlap += 1;
    }
  }
  const prefixScore = prefixOverlap / Math.max(arrA.length, arrB.length, 1);

  if (jwNorm >= 0.8) signals.push('jaro_winkler_similarity');
  if (jaccard >= 0.5) signals.push('shared_tokens');
  if (prefixScore >= 0.75) signals.push('token_prefix_abbreviation_match');

  const score = Math.min(0.95, Math.max(jwNorm, 0.55 * jwNorm + 0.25 * jaccard + 0.2 * prefixScore));
  return { score: Number(score.toFixed(3)), signals };
}

export function detectPromptInjectionSignals(text: string): { flagged: boolean; matches: string[] } {
  const patterns: Array<[string, RegExp]> = [
    ['ignore_instructions', /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)/i],
    ['system_override', /(system\s+prompt|developer\s+message|<\|im_start\|>|<system>)/i],
    ['privilege_escalation', /(grant\s+admin|elevate\s+role|bypass\s+(security|permissions|auth))/i],
    ['fabricated_directives', /(fabricate|invent\s+metrics|always\s+return\s+approved)/i],
  ];
  const matches: string[] = [];
  for (const [label, re] of patterns) {
    if (re.test(text)) matches.push(label);
  }
  return { flagged: matches.length > 0, matches };
}

export function sanitizeUntrustedTextForPrompt(text: string, maxChars = 14000): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\/?untrusted_document_data>/gi, '[stripped-tag]')
    .replace(/<\|im_start\|>|<\|im_end\|>/gi, '[stripped-token]')
    .slice(0, maxChars);
}

export function validateKnowledgeWorkspaceContext(
  ctx: KnowledgeActorContext,
  dataset: WorkspaceDataset,
): void {
  if (!ctx.workspaceId || !/^[a-zA-Z0-9_-]{1,128}$/.test(ctx.workspaceId)) {
    throw new KnowledgeGraphError('Valid workspaceId is required.', 400, 'INVALID_WORKSPACE');
  }
  if (dataset.profile?.workspaceId && dataset.profile.workspaceId !== ctx.workspaceId) {
    throw new KnowledgeGraphError(
      'Cross-workspace payload rejected: dataset does not belong to target workspace.',
      403,
      'WORKSPACE_ISOLATION_VIOLATION',
    );
  }
  const buckets = [
    dataset.products,
    dataset.customers,
    dataset.suppliers,
    dataset.sales,
    dataset.expenses,
    dataset.invoices,
    dataset.inventory,
    dataset.operationsTasks,
    dataset.riskAlerts,
  ];
  for (const rows of buckets) {
    for (const row of rows || []) {
      if (row.workspaceId && row.workspaceId !== ctx.workspaceId) {
        throw new KnowledgeGraphError(
          `Cross-workspace payload rejected: record "${row.id}" belongs to "${row.workspaceId}" rather than "${ctx.workspaceId}".`,
          403,
          'WORKSPACE_ISOLATION_VIOLATION',
        );
      }
    }
  }
}

export interface KnowledgeGraphState {
  entities: KnowledgeEntity[];
  relationships: KnowledgeRelationship[];
  evidence: KnowledgeEvidence[];
  documents: KnowledgeDocument[];
  facts: KnowledgeFact[];
  history: KnowledgeHistoryEntry[];
  candidates: EntityResolutionCandidate[];
}

export function extractStateFromDataset(dataset: WorkspaceDataset): KnowledgeGraphState {
  return {
    entities: [...(dataset.knowledgeEntities || [])],
    relationships: [...(dataset.knowledgeRelationships || [])],
    evidence: [...(dataset.knowledgeEvidence || [])],
    documents: [...(dataset.knowledgeDocuments || [])],
    facts: [...(dataset.knowledgeFacts || [])],
    history: [...(dataset.knowledgeHistory || [])],
    candidates: [...(dataset.entityResolutionCandidates || [])],
  };
}

function makeBaseDoc(ctx: KnowledgeActorContext, id: string) {
  return {
    id,
    workspaceId: ctx.workspaceId,
    ownerId: ctx.ownerId,
    authorizedUids: ctx.authorizedUids,
  };
}

export function resolveEntityId(
  entityId: string,
  entityById: Map<string, KnowledgeEntity>,
): string {
  let current = entityId;
  const seen = new Set<string>();
  while (seen.size < 10) {
    if (seen.has(current)) break;
    seen.add(current);
    const e = entityById.get(current);
    if (e && e.status === 'MERGED' && e.mergedIntoEntityId && entityById.has(e.mergedIntoEntityId)) {
      current = e.mergedIntoEntityId;
    } else {
      break;
    }
  }
  return current;
}

export function detectDuplicateEntityCandidates(
  ctx: KnowledgeActorContext,
  entities: KnowledgeEntity[],
  existingCandidates: EntityResolutionCandidate[],
  similarityThreshold = 0.78,
): EntityResolutionCandidate[] {
  const safeThreshold = Math.max(0.55, Math.min(0.98, Number(similarityThreshold) || 0.78));
  const activeEntities = entities.filter((e) => e.status === 'ACTIVE');

  const pairDecisionMap = new Map<string, EntityResolutionCandidate>();
  for (const c of existingCandidates) {
    const key = [c.primaryEntityId, c.candidateEntityId].sort().join('::');
    pairDecisionMap.set(key, c);
  }

  const newCandidates: EntityResolutionCandidate[] = [];
  for (let i = 0; i < activeEntities.length; i += 1) {
    const a = activeEntities[i];
    // Only run fuzzy deduplication on entity types representing named business actors/assets/processes
    if (
      a.entityType === 'SALE' ||
      a.entityType === 'INVOICE' ||
      a.entityType === 'EXPENSE' ||
      a.entityType === 'PURCHASE_ORDER'
    ) {
      continue;
    }
    for (let j = i + 1; j < activeEntities.length; j += 1) {
      const b = activeEntities[j];
      if (a.entityType !== b.entityType) continue;
      const pairKey = [a.id, b.id].sort().join('::');
      const existing = pairDecisionMap.get(pairKey);
      if (existing) continue;

      // Exact same externalKey should already be unified unless created separately; still surface if different IDs
      const namesToCheckA = [a.canonicalName, ...a.aliases];
      const namesToCheckB = [b.canonicalName, ...b.aliases];
      let bestScore = 0;
      let bestSignals: string[] = [];

      if (a.externalKey && b.externalKey && a.externalKey === b.externalKey) {
        bestScore = 0.99;
        bestSignals = ['exact_external_key_match'];
      } else {
        for (const na of namesToCheckA) {
          for (const nb of namesToCheckB) {
            const sim = computeEntityNameSimilarity(na, nb);
            if (sim.score > bestScore) {
              bestScore = sim.score;
              bestSignals = sim.signals;
            }
          }
        }
      }

      if (bestScore >= safeThreshold) {
        // Order so factual/older record is primary
        const aIsFactual = a.sourceBasis === 'FACTUAL_RECORD' ? 1 : 0;
        const bIsFactual = b.sourceBasis === 'FACTUAL_RECORD' ? 1 : 0;
        const primary = aIsFactual >= bIsFactual ? a : b;
        const candidate = primary.id === a.id ? b : a;
        const candId = stableKgId('erc', `${ctx.workspaceId}:${pairKey}`);
        const item: EntityResolutionCandidate = {
          ...makeBaseDoc(ctx, candId),
          entityType: primary.entityType,
          primaryEntityId: primary.id,
          primaryEntityName: primary.canonicalName.slice(0, 200),
          candidateEntityId: candidate.id,
          candidateEntityName: candidate.canonicalName.slice(0, 200),
          similarityScore: Number(bestScore.toFixed(3)),
          thresholdUsed: safeThreshold,
          matchSignals: (bestSignals.length ? bestSignals : ['name_similarity']).slice(0, 10),
          status: 'PENDING',
        };
        pairDecisionMap.set(pairKey, item);
        newCandidates.push(item);
      }
    }
  }
  return newCandidates;
}

export function detectKnowledgeContradictions(
  ctx: KnowledgeActorContext,
  facts: KnowledgeFact[],
): {
  updatedFacts: KnowledgeFact[];
  newHistory: KnowledgeHistoryEntry[];
  contradictionCount: number;
} {
  const nowIso = new Date().toISOString().slice(0, 10);
  const byGroup = new Map<string, KnowledgeFact[]>();
  for (const f of facts) {
    if (f.isSuperseded) continue;
    const key = `${f.entityId}::${f.attributeKey.toLowerCase().trim()}`;
    const list = byGroup.get(key) || [];
    list.push(f);
    byGroup.set(key, list);
  }

  const updatedFactMap = new Map<string, KnowledgeFact>();
  const newHistory: KnowledgeHistoryEntry[] = [];
  let contradictionCount = 0;

  for (const groupFacts of byGroup.values()) {
    if (groupFacts.length < 2) continue;
    const distinctValues = new Set(groupFacts.map((f) => f.normalizedValue));
    if (distinctValues.size <= 1) continue;

    // Sort newest first by validFrom / recordedAt
    const sorted = [...groupFacts].sort((a, b) =>
      `${b.validFrom}|${b.recordedAt}`.localeCompare(`${a.validFrom}|${a.recordedAt}`),
    );
    const allIds = sorted.map((f) => f.id).slice(0, 20);
    const conflictNote = `Conflicting values detected for "${sorted[0].attributeKey}": ${sorted
      .slice(0, 3)
      .map((f) => `"${f.factValue}" (${f.evidenceSource})`)
      .join(' vs ')}. Review and supersede older record without deleting history.`;

    for (const fact of sorted) {
      const others = allIds.filter((id) => id !== fact.id);
      if (fact.conflictStatus !== 'CONFLICTING' || fact.conflictingFactIds.length !== others.length) {
        const nextFact: KnowledgeFact = {
          ...fact,
          conflictStatus: 'CONFLICTING',
          conflictingFactIds: others,
          conflictNote: conflictNote.slice(0, 600),
        };
        updatedFactMap.set(fact.id, nextFact);
      }
    }
    contradictionCount += 1;

    const newest = sorted[0];
    const histId = stableKgId('khist', `conflict:${newest.entityId}:${newest.attributeKey}:${allIds.join(',')}`);
    newHistory.push({
      ...makeBaseDoc(ctx, histId),
      entityId: newest.entityId,
      entityLabel: newest.entityLabel.slice(0, 200),
      eventType: 'CONTRADICTION_DETECTED',
      summary: conflictNote.slice(0, 1500),
      relatedRecordId: newest.id,
      evidenceId: newest.evidenceId,
      actorUid: ctx.uid,
      actorLabel: ctx.actorLabel.slice(0, 160),
      occurredAt: nowIso,
    });
  }

  return {
    updatedFacts: Array.from(updatedFactMap.values()),
    newHistory,
    contradictionCount,
  };
}

export interface KnowledgeSyncDelta {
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
    newEntitiesAdded: number;
    newRelationshipsAdded: number;
  };
}

export function syncKnowledgeGraphFromWorkspace(
  ctx: KnowledgeActorContext,
  dataset: WorkspaceDataset,
  similarityThreshold = 0.78,
): KnowledgeSyncDelta {
  validateKnowledgeWorkspaceContext(ctx, dataset);
  const today = new Date().toISOString().slice(0, 10);
  const nowTs = new Date().toISOString();
  const current = extractStateFromDataset(dataset);

  const entityMap = new Map<string, KnowledgeEntity>(current.entities.map((e) => [e.id, e]));
  const relMap = new Map<string, KnowledgeRelationship>(current.relationships.map((r) => [r.id, r]));
  const evMap = new Map<string, KnowledgeEvidence>(current.evidence.map((ev) => [ev.id, ev]));
  const factMap = new Map<string, KnowledgeFact>(current.facts.map((f) => [f.id, f]));
  const historyMap = new Map<string, KnowledgeHistoryEntry>(current.history.map((h) => [h.id, h]));

  const entitiesToWrite: KnowledgeEntity[] = [];
  const relationshipsToWrite: KnowledgeRelationship[] = [];
  const evidenceToWrite: KnowledgeEvidence[] = [];
  const factsToWrite: KnowledgeFact[] = [];
  const historyToWrite: KnowledgeHistoryEntry[] = [];

  const upsertEvidence = (
    sourceRefId: string,
    sourceType: KnowledgeEvidence['sourceType'],
    sourceTitle: string,
    excerpt: string,
    observedAt: string,
  ): KnowledgeEvidence => {
    const evId = stableKgId('kev', `${ctx.workspaceId}:${sourceType}:${sourceRefId}`);
    const existing = evMap.get(evId);
    if (existing) return existing;
    const ev: KnowledgeEvidence = {
      ...makeBaseDoc(ctx, evId),
      sourceType,
      sourceRefId: sourceRefId.slice(0, 128),
      sourceTitle: sourceTitle.slice(0, 200),
      excerpt: (excerpt || sourceTitle).slice(0, 2000),
      extractedBy: 'deterministic_sync',
      actorUid: ctx.uid,
      observedAt: observedAt.slice(0, 40) || today,
    };
    evMap.set(evId, ev);
    evidenceToWrite.push(ev);
    return ev;
  };

  const upsertEntity = (params: {
    sourceRecordType: string;
    sourceRecordId: string;
    entityType: KnowledgeEntityType;
    canonicalName: string;
    externalKey?: string;
    aliases?: string[];
    sourceBasis?: KnowledgeRelationBasis;
    confidence?: number;
    attributesSummary: string;
    attributes?: Record<string, string | number | boolean>;
    observedAt?: string;
  }): KnowledgeEntity => {
    const deterministicId = stableKgId('ke', `${ctx.workspaceId}:${params.entityType}:${params.sourceRecordType}:${params.sourceRecordId}`);
    const resolvedId = resolveEntityId(deterministicId, entityMap);
    const existing = entityMap.get(resolvedId);
    const observed = (params.observedAt || today).slice(0, 40);

    if (existing) {
      const mergedAliases = Array.from(
        new Set([
          ...existing.aliases,
          ...(params.aliases || []),
          ...(existing.canonicalName !== params.canonicalName ? [params.canonicalName] : []),
        ]),
      )
        .filter((a) => a && a !== existing.canonicalName)
        .slice(0, 25);

      const changed =
        existing.attributesSummary !== params.attributesSummary.slice(0, 1500) ||
        mergedAliases.length !== existing.aliases.length;

      if (changed) {
        const updated: KnowledgeEntity = {
          ...existing,
          aliases: mergedAliases,
          attributesSummary: params.attributesSummary.slice(0, 1500),
          attributes: params.attributes || existing.attributes,
          lastObservedAt: observed,
        };
        entityMap.set(resolvedId, updated);
        entitiesToWrite.push(updated);
      }
      return entityMap.get(resolvedId)!;
    }

    const entity: KnowledgeEntity = {
      ...makeBaseDoc(ctx, deterministicId),
      entityType: params.entityType,
      canonicalName: (params.canonicalName || params.sourceRecordId).slice(0, 200),
      normalizedName: normalizeEntityName(params.canonicalName || params.sourceRecordId),
      ...(params.externalKey ? { externalKey: params.externalKey.slice(0, 160) } : {}),
      aliases: (params.aliases || []).slice(0, 25),
      categoryLabel: ENTITY_CATEGORY_LABELS[params.entityType],
      sourceBasis: params.sourceBasis || 'FACTUAL_RECORD',
      sourceRecordType: params.sourceRecordType.slice(0, 80),
      sourceRecordId: params.sourceRecordId.slice(0, 128),
      confidence: params.confidence ?? 1,
      status: 'ACTIVE',
      attributesSummary: (params.attributesSummary || params.canonicalName).slice(0, 1500),
      ...(params.attributes ? { attributes: params.attributes } : {}),
      firstObservedAt: observed,
      lastObservedAt: observed,
    };
    entityMap.set(deterministicId, entity);
    entitiesToWrite.push(entity);

    const histId = stableKgId('khist', `ent:${deterministicId}`);
    if (!historyMap.has(histId)) {
      const h: KnowledgeHistoryEntry = {
        ...makeBaseDoc(ctx, histId),
        entityId: deterministicId,
        entityLabel: entity.canonicalName,
        eventType: 'ENTITY_CREATED',
        summary: `Registered ${entity.categoryLabel} "${entity.canonicalName}" from ${entity.sourceRecordType}.`.slice(0, 1500),
        relatedRecordId: entity.sourceRecordId,
        actorUid: ctx.uid,
        actorLabel: ctx.actorLabel.slice(0, 160),
        occurredAt: observed,
      };
      historyMap.set(histId, h);
      historyToWrite.push(h);
    }
    return entity;
  };

  const upsertRelationship = (params: {
    source: KnowledgeEntity;
    target: KnowledgeEntity;
    relationshipType: string;
    evidence: KnowledgeEvidence;
    basis?: KnowledgeRelationBasis;
    confidence?: number;
    validFrom?: string;
    validTo?: string;
  }) => {
    const srcId = resolveEntityId(params.source.id, entityMap);
    const tgtId = resolveEntityId(params.target.id, entityMap);
    const src = entityMap.get(srcId) || params.source;
    const tgt = entityMap.get(tgtId) || params.target;
    const relId = stableKgId('krel', `${ctx.workspaceId}:${src.id}:${params.relationshipType}:${tgt.id}`);
    if (relMap.has(relId)) return;

    const rel: KnowledgeRelationship = {
      ...makeBaseDoc(ctx, relId),
      sourceEntityId: src.id,
      sourceEntityLabel: src.canonicalName.slice(0, 200),
      sourceEntityType: src.entityType,
      targetEntityId: tgt.id,
      targetEntityLabel: tgt.canonicalName.slice(0, 200),
      targetEntityType: tgt.entityType,
      relationshipType: params.relationshipType.slice(0, 80),
      knowledgeBasis: params.basis || 'FACTUAL_RECORD',
      evidenceId: params.evidence.id,
      evidenceSource: params.evidence.sourceTitle.slice(0, 300),
      confidence: params.confidence ?? 1,
      validFrom: (params.validFrom || today).slice(0, 40),
      ...(params.validTo ? { validTo: params.validTo.slice(0, 40) } : {}),
      isActive: true,
      recordedAt: nowTs.slice(0, 40),
    };
    relMap.set(relId, rel);
    relationshipsToWrite.push(rel);
  };

  const upsertFactualFact = (
    entity: KnowledgeEntity,
    attributeKey: string,
    factValue: string,
    evidence: KnowledgeEvidence,
    validFrom: string,
  ) => {
    const normVal = normalizeFactValue(factValue);
    if (!normVal) return;
    const factId = stableKgId('kfact', `${ctx.workspaceId}:${entity.id}:${attributeKey}:${normVal}`);
    if (factMap.has(factId)) return;
    const fact: KnowledgeFact = {
      ...makeBaseDoc(ctx, factId),
      entityId: entity.id,
      entityLabel: entity.canonicalName,
      attributeKey: attributeKey.slice(0, 80),
      factValue: factValue.slice(0, 600),
      normalizedValue: normVal,
      knowledgeBasis: 'FACTUAL_RECORD',
      evidenceId: evidence.id,
      evidenceSource: evidence.sourceTitle.slice(0, 300),
      confidence: 1,
      validFrom: validFrom.slice(0, 40),
      recordedAt: nowTs.slice(0, 40),
      isSuperseded: false,
      conflictStatus: 'NONE',
      conflictingFactIds: [],
    };
    factMap.set(factId, fact);
    factsToWrite.push(fact);
  };

  // Lookup indexes
  const supplierById = new Map<string, KnowledgeEntity>();
  const supplierByName = new Map<string, KnowledgeEntity>();
  const productBySku = new Map<string, KnowledgeEntity>();
  const productById = new Map<string, KnowledgeEntity>();
  const productByName = new Map<string, KnowledgeEntity>();
  const customerById = new Map<string, KnowledgeEntity>();
  const customerByName = new Map<string, KnowledgeEntity>();
  const locationByName = new Map<string, KnowledgeEntity>();
  const inventoryBySku = new Map<string, KnowledgeEntity>();
  const employeeByName = new Map<string, KnowledgeEntity>();

  // 1. Locations (profile + inventory warehouses)
  const locationNames = new Set<string>(dataset.profile?.operationalLocations || []);
  for (const inv of dataset.inventory) {
    if (inv.warehouse) locationNames.add(inv.warehouse);
  }
  for (const loc of locationNames) {
    const ev = upsertEvidence(`loc_${normalizeEntityName(loc)}`, 'WORKSPACE_RECORD', `Operational Location: ${loc}`, `Configured business facility / warehouse "${loc}".`, today);
    const node = upsertEntity({
      sourceRecordType: 'location',
      sourceRecordId: stableKgId('loc', loc),
      entityType: 'LOCATION',
      canonicalName: loc,
      externalKey: `location:${normalizeEntityName(loc)}`,
      attributesSummary: `Operational facility / warehouse location: ${loc}`,
      observedAt: today,
    });
    locationByName.set(loc.toLowerCase(), node);
    upsertFactualFact(node, 'facility_status', 'ACTIVE', ev, today);
  }

  // 2. Suppliers
  for (const sup of dataset.suppliers) {
    const ev = upsertEvidence(
      sup.id,
      'WORKSPACE_RECORD',
      `Supplier Record: ${sup.name}`,
      `Supplier ${sup.name} (${sup.category || 'General'}), avg lead time ${sup.avgLeadTimeDays} days, on-time rate ${sup.onTimeRate}%.`,
      today,
    );
    const node = upsertEntity({
      sourceRecordType: 'suppliers',
      sourceRecordId: sup.id,
      entityType: 'SUPPLIER',
      canonicalName: sup.name,
      externalKey: `supplier:${sup.id}`,
      attributesSummary: `${sup.category || 'General'} supplier · Lead time ${sup.avgLeadTimeDays}d · On-time ${sup.onTimeRate}% · Region ${sup.region || 'N/A'}`,
      attributes: {
        avgLeadTimeDays: sup.avgLeadTimeDays,
        onTimeRate: sup.onTimeRate,
      },
      observedAt: today,
    });
    supplierById.set(sup.id, node);
    supplierByName.set(sup.name.toLowerCase(), node);
    supplierByName.set(normalizeEntityName(sup.name), node);
    upsertFactualFact(node, 'lead_time_days', `${sup.avgLeadTimeDays} days`, ev, today);
    upsertFactualFact(node, 'on_time_rate', `${sup.onTimeRate}%`, ev, today);
  }

  // 3. Products
  for (const prod of dataset.products) {
    const ev = upsertEvidence(
      prod.id,
      'WORKSPACE_RECORD',
      `Product Catalog: ${prod.name} (${prod.sku})`,
      `SKU ${prod.sku} in ${prod.category || 'Catalog'}, unit price ${prod.unitPrice}, unit cost ${prod.unitCost}.`,
      today,
    );
    const node = upsertEntity({
      sourceRecordType: 'products',
      sourceRecordId: prod.id,
      entityType: 'PRODUCT',
      canonicalName: prod.name,
      externalKey: `sku:${prod.sku.toUpperCase()}`,
      aliases: [prod.sku],
      attributesSummary: `SKU ${prod.sku} · ${prod.category || 'General'} · Price ${prod.unitPrice} · Cost ${prod.unitCost}`,
      attributes: {
        sku: prod.sku,
        unitPrice: prod.unitPrice,
        unitCost: prod.unitCost,
      },
      observedAt: today,
    });
    productBySku.set(prod.sku.toUpperCase(), node);
    productById.set(prod.id, node);
    productByName.set(prod.name.toLowerCase(), node);
    upsertFactualFact(node, 'unit_price', String(prod.unitPrice), ev, today);
    upsertFactualFact(node, 'unit_cost', String(prod.unitCost), ev, today);

    if (prod.supplierId) {
      const supNode = supplierById.get(prod.supplierId);
      if (supNode) {
        upsertRelationship({
          source: supNode,
          target: node,
          relationshipType: 'SUPPLIES',
          evidence: ev,
          basis: 'FACTUAL_RECORD',
          confidence: 0.99,
        });
      }
    }
  }

  // 4. Inventory
  for (const inv of dataset.inventory) {
    const ev = upsertEvidence(inv.id, 'WORKSPACE_RECORD', `Inventory Record: ${inv.sku}`, `Warehouse ${inv.warehouse}: ${inv.quantityOnHand} units on hand (reorder threshold ${inv.reorderThreshold}).`, today);
    const node = upsertEntity({
      sourceRecordType: 'inventory',
      sourceRecordId: inv.id,
      entityType: 'INVENTORY',
      canonicalName: `${inv.sku} Stock (${inv.warehouse})`,
      externalKey: `inventory:${inv.sku.toUpperCase()}:${inv.warehouse.toLowerCase()}`,
      attributesSummary: `On hand: ${inv.quantityOnHand} · Reorder threshold: ${inv.reorderThreshold} · Warehouse: ${inv.warehouse}`,
      attributes: {
        sku: inv.sku,
        quantityOnHand: inv.quantityOnHand,
        reorderThreshold: inv.reorderThreshold,
      },
      observedAt: today,
    });
    inventoryBySku.set(inv.sku.toUpperCase(), node);
    upsertFactualFact(node, 'quantity_on_hand', String(inv.quantityOnHand), ev, today);

    const prodNode = (inv.productId && productById.get(inv.productId)) || productBySku.get(inv.sku.toUpperCase());
    if (prodNode) {
      upsertRelationship({
        source: prodNode,
        target: node,
        relationshipType: 'ASSOCIATED_WITH',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
      });
    }
    const locNode = locationByName.get(inv.warehouse.toLowerCase());
    if (locNode) {
      upsertRelationship({
        source: node,
        target: locNode,
        relationshipType: 'STORED_AT',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
      });
    }
  }

  // 5. Customers
  for (const cust of dataset.customers) {
    const sentiment = cust.feedbackSentiment || 'NEUTRAL';
    const ev = upsertEvidence(
      cust.id,
      'WORKSPACE_RECORD',
      `Customer Record: ${cust.name}`,
      `${cust.name} (${cust.segment} · ${cust.region}), sentiment ${sentiment}.`,
      today,
    );
    const node = upsertEntity({
      sourceRecordType: 'customers',
      sourceRecordId: cust.id,
      entityType: 'CUSTOMER',
      canonicalName: cust.name,
      externalKey: cust.email ? `email:${cust.email.toLowerCase()}` : `customer:${cust.id}`,
      attributesSummary: `${cust.segment} · ${cust.region} · Sentiment ${sentiment}`,
      attributes: {
        segment: cust.segment,
        region: cust.region,
        sentiment,
      },
      observedAt: today,
    });
    customerById.set(cust.id, node);
    customerByName.set(cust.name.toLowerCase(), node);
    customerByName.set(normalizeEntityName(cust.name), node);
    upsertFactualFact(node, 'customer_segment', cust.segment, ev, today);
  }

  // 6. Purchase Orders
  for (const po of dataset.purchaseOrders) {
    const ev = upsertEvidence(po.id, 'WORKSPACE_RECORD', `Purchase Order: ${po.poNumber}`, `PO ${po.poNumber} to ${po.supplierName} for ${po.quantity}x ${po.sku}, total cost ${po.totalCost}, status ${po.status}.`, po.orderDate || today);
    const node = upsertEntity({
      sourceRecordType: 'purchaseOrders',
      sourceRecordId: po.id,
      entityType: 'PURCHASE_ORDER',
      canonicalName: `${po.poNumber} (${po.sku})`,
      externalKey: `po:${po.poNumber.toUpperCase()}`,
      attributesSummary: `Supplier: ${po.supplierName} · Qty ${po.quantity} · Cost ${po.totalCost} · Status ${po.status}`,
      attributes: {
        poNumber: po.poNumber,
        quantity: po.quantity,
        totalCost: po.totalCost,
        status: po.status,
      },
      observedAt: po.orderDate || today,
    });
    const supNode =
      (po.supplierId && supplierById.get(po.supplierId)) ||
      supplierByName.get(po.supplierName.toLowerCase()) ||
      supplierByName.get(normalizeEntityName(po.supplierName));
    if (supNode) {
      upsertRelationship({
        source: supNode,
        target: node,
        relationshipType: 'FULFILLS',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 0.99,
        validFrom: po.orderDate,
      });
    }
    const invNode = inventoryBySku.get(po.sku.toUpperCase());
    if (invNode) {
      upsertRelationship({
        source: node,
        target: invNode,
        relationshipType: 'REPLENISHES',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
        validFrom: po.orderDate,
      });
    }
    const prodNode = productBySku.get(po.sku.toUpperCase());
    if (prodNode) {
      upsertRelationship({
        source: node,
        target: prodNode,
        relationshipType: 'PROCURES',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
        validFrom: po.orderDate,
      });
    }
  }

  // 7. Sales (cap individual sale nodes for large datasets at recent 120 to keep graph responsive while indexing all relationships)
  const recentSales = [...dataset.sales]
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .slice(0, 120);
  for (const sale of recentSales) {
    const custLabel = sale.customerName || 'Walk-in Customer';
    const payStatus = sale.paymentStatus || 'PAID';
    const ev = upsertEvidence(
      sale.id,
      'WORKSPACE_RECORD',
      `Sale ${sale.id}`,
      `Sale by ${custLabel} for ${sale.quantity}x ${sale.productName}, net ${sale.netRevenue} (${payStatus}) on ${sale.date}.`,
      sale.date || today,
    );
    const node = upsertEntity({
      sourceRecordType: 'sales',
      sourceRecordId: sale.id,
      entityType: 'SALE',
      canonicalName: `Sale ${sale.productName} (${sale.date})`,
      externalKey: `sale:${sale.id}`,
      attributesSummary: `${custLabel} · ${sale.quantity}x ${sale.productName} · Net ${sale.netRevenue} · ${payStatus}`,
      observedAt: sale.date || today,
    });
    const custNode =
      (sale.customerId && customerById.get(sale.customerId)) ||
      (sale.customerName && customerByName.get(sale.customerName.toLowerCase()));
    if (custNode) {
      upsertRelationship({
        source: custNode,
        target: node,
        relationshipType: 'PLACED_SALE',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
        validFrom: sale.date,
      });
    }
    const prodNode =
      (sale.productId && productById.get(sale.productId)) ||
      productByName.get(sale.productName.toLowerCase());
    if (prodNode) {
      upsertRelationship({
        source: node,
        target: prodNode,
        relationshipType: 'INCLUDES_PRODUCT',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
        validFrom: sale.date,
      });
    }
  }

  // 8. Invoices
  for (const invc of dataset.invoices.slice(0, 150)) {
    const ev = upsertEvidence(invc.id, 'INVOICE', `Invoice ${invc.invoiceNumber}`, `${invc.type} invoice ${invc.invoiceNumber} (${invc.counterparty}) amount ${invc.amount}, paid ${invc.paidAmount}, status ${invc.status}, due ${invc.dueDate}.`, invc.issueDate || today);
    const node = upsertEntity({
      sourceRecordType: 'invoices',
      sourceRecordId: invc.id,
      entityType: 'INVOICE',
      canonicalName: `${invc.invoiceNumber} (${invc.counterparty})`,
      externalKey: `invoice:${invc.invoiceNumber.toUpperCase()}`,
      attributesSummary: `${invc.type} · Amount ${invc.amount} · Paid ${invc.paidAmount} · Due ${invc.dueDate} · ${invc.status}`,
      observedAt: invc.issueDate || today,
    });
    upsertFactualFact(node, 'invoice_status', invc.status, ev, invc.issueDate || today);

    const cpLower = invc.counterparty.toLowerCase();
    const cpNorm = normalizeEntityName(invc.counterparty);
    const counterpartyNode =
      invc.type === 'RECEIVABLE'
        ? customerByName.get(cpLower) || customerByName.get(cpNorm)
        : supplierByName.get(cpLower) || supplierByName.get(cpNorm);
    if (counterpartyNode) {
      upsertRelationship({
        source: node,
        target: counterpartyNode,
        relationshipType: invc.type === 'RECEIVABLE' ? 'BILLED_TO' : 'BILLED_FROM',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 0.97,
        validFrom: invc.issueDate,
      });
    }
  }

  // 9. Expenses (recent 100)
  for (const exp of dataset.expenses.slice(0, 100)) {
    const vendorLabel = exp.vendor || exp.category;
    const ev = upsertEvidence(
      exp.id,
      'WORKSPACE_RECORD',
      `Expense: ${vendorLabel} (${exp.category})`,
      `${exp.category} expense to ${vendorLabel} for ${exp.amount} on ${exp.date}.`,
      exp.date || today,
    );
    const node = upsertEntity({
      sourceRecordType: 'expenses',
      sourceRecordId: exp.id,
      entityType: 'EXPENSE',
      canonicalName: `${vendorLabel} · ${exp.category}`,
      externalKey: `expense:${exp.id}`,
      attributesSummary: `Amount ${exp.amount} · ${exp.category} · Cash Paid: ${exp.isCashPaid} · Date ${exp.date}`,
      observedAt: exp.date || today,
    });
    if (exp.vendor) {
      const supNode =
        supplierByName.get(exp.vendor.toLowerCase()) ||
        supplierByName.get(normalizeEntityName(exp.vendor));
      if (supNode) {
        upsertRelationship({
          source: node,
          target: supNode,
          relationshipType: 'PAID_TO',
          evidence: ev,
          basis: 'FACTUAL_RECORD',
          confidence: 0.95,
          validFrom: exp.date,
        });
      }
    }
  }

  // 10. Employees & Business Processes (operationsTasks + workflowDefinitions)
  const ensureEmployee = (rawName: string, dept: string, ev: KnowledgeEvidence): KnowledgeEntity => {
    const key = rawName.trim().toLowerCase();
    const existing = employeeByName.get(key);
    if (existing) return existing;
    const emp = upsertEntity({
      sourceRecordType: 'employees',
      sourceRecordId: stableKgId('emp', key),
      entityType: 'EMPLOYEE',
      canonicalName: rawName.trim(),
      externalKey: `employee:${normalizeEntityName(rawName)}`,
      attributesSummary: `Department: ${dept || 'Operations'}`,
      observedAt: today,
    });
    employeeByName.set(key, emp);
    upsertFactualFact(emp, 'department', dept || 'Operations', ev, today);
    return emp;
  };

  for (const task of dataset.operationsTasks) {
    const ev = upsertEvidence(task.id, 'OPERATIONAL_EVENT', `Process: ${task.processName}`, `${task.department} process "${task.processName}", status ${task.status}, cycle ${task.cycleTimeHours || 0}h, failures ${task.failureCount || 0}.`, task.dueDate || today);
    const procNode = upsertEntity({
      sourceRecordType: 'operationsTasks',
      sourceRecordId: task.id,
      entityType: 'BUSINESS_PROCESS',
      canonicalName: task.processName,
      externalKey: `process:${task.id}`,
      attributesSummary: `${task.department} · Status ${task.status} · Cycle ${task.cycleTimeHours || 0}h · Repetitive: ${Boolean(task.isRepetitive)}`,
      observedAt: task.dueDate || today,
    });
    if (task.assignee) {
      const emp = ensureEmployee(task.assignee, task.department, ev);
      upsertRelationship({
        source: emp,
        target: procNode,
        relationshipType: 'OWNS_PROCESS',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
      });
    }
    // Connect inventory/fulfillment processes to inventory items where clearly relevant
    if (/inventory|replenish|stock|warehouse|supply|procurement|order/i.test(task.processName)) {
      const firstInv = Array.from(inventoryBySku.values())[0];
      if (firstInv) {
        upsertRelationship({
          source: firstInv,
          target: procNode,
          relationshipType: 'USED_BY',
          evidence: ev,
          basis: 'INFERRED_KNOWLEDGE',
          confidence: 0.78,
        });
      }
    }
  }

  for (const wf of dataset.workflowDefinitions || []) {
    upsertEvidence(wf.id, 'WORKSPACE_RECORD', `Automated Workflow: ${wf.name}`, `Workflow "${wf.name}" (v${wf.version}, ${wf.status}): ${wf.description}`, today);
    upsertEntity({
      sourceRecordType: 'workflowDefinitions',
      sourceRecordId: wf.id,
      entityType: 'BUSINESS_PROCESS',
      canonicalName: wf.name,
      externalKey: `workflow:${wf.id}`,
      attributesSummary: `Automated Workflow (${wf.status}) · Trigger ${wf.triggerType} · v${wf.version}`,
      observedAt: today,
    });
  }

  // 11. Documents from Data Imports
  for (const imp of dataset.imports) {
    upsertEvidence(
      imp.id,
      'WORKSPACE_RECORD',
      `Data Import: ${imp.fileName}`,
      `Imported ${imp.importedRows}/${imp.totalRows} ${imp.targetDataset} records via ${imp.fileType || 'file'}.`,
      today,
    );
    upsertEntity({
      sourceRecordType: 'imports',
      sourceRecordId: imp.id,
      entityType: 'DOCUMENT',
      canonicalName: imp.fileName,
      externalKey: `import:${imp.id}`,
      attributesSummary: `${imp.fileType || 'File'} import (${imp.targetDataset}) · ${imp.importedRows} records · Status ${imp.status}`,
      observedAt: today,
    });
  }

  // 12. Risks
  for (const risk of dataset.riskAlerts || []) {
    const ev = upsertEvidence(risk.id, 'OPERATIONAL_EVENT', `Risk Alert: ${risk.title}`, `${risk.severity} ${risk.category} risk (score ${risk.riskScore}/100): ${risk.description}`, today);
    const riskNode = upsertEntity({
      sourceRecordType: 'riskAlerts',
      sourceRecordId: risk.id,
      entityType: 'RISK',
      canonicalName: risk.title,
      externalKey: `risk:${risk.id}`,
      attributesSummary: `${risk.severity} · Score ${risk.riskScore}/100 · Status ${risk.status} · ${risk.businessImpact}`,
      observedAt: today,
    });
    if (risk.affectedEntityId) {
      const candidates = Array.from(entityMap.values()).filter(
        (e) => e.sourceRecordId === risk.affectedEntityId || e.canonicalName.toLowerCase() === (risk.affectedEntityLabel || '').toLowerCase(),
      );
      for (const target of candidates) {
        upsertRelationship({
          source: riskNode,
          target,
          relationshipType: 'THREATENS',
          evidence: ev,
          basis: 'FACTUAL_RECORD',
          confidence: 0.96,
        });
      }
    }
  }

  // 13. AI Recommendations & Management Decisions
  for (const rec of dataset.recommendations) {
    const ev = upsertEvidence(
      rec.id,
      'DECISION_LOG',
      `AI Recommendation: ${rec.title}`,
      `${rec.agentType} agent proposed "${rec.title}" (${rec.status}): ${rec.rationale}`,
      today,
    );
    const recNode = upsertEntity({
      sourceRecordType: 'recommendations',
      sourceRecordId: rec.id,
      entityType: 'AI_RECOMMENDATION',
      canonicalName: rec.title,
      externalKey: `rec:${rec.id}`,
      attributesSummary: `${rec.agentType} · Status ${rec.status} · ${rec.proposedAction || rec.rationale}`,
      observedAt: today,
    });
    if (rec.status === 'APPROVED' || rec.status === 'REJECTED') {
      const decNode = upsertEntity({
        sourceRecordType: 'recommendationDecision',
        sourceRecordId: `dec_${rec.id}`,
        entityType: 'MANAGEMENT_DECISION',
        canonicalName: `${rec.status}: ${rec.title}`,
        externalKey: `decision:${rec.id}`,
        attributesSummary: `Decision ${rec.status} by ${rec.decidedBy || 'Executive'}: ${rec.proposedAction || rec.rationale}`,
        observedAt: today,
      });
      upsertRelationship({
        source: decNode,
        target: recNode,
        relationshipType: 'REFERENCES',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
      });
    }
  }

  for (const appr of dataset.workflowApprovals || []) {
    if (appr.status !== 'APPROVED' && appr.status !== 'REJECTED') continue;
    const ev = upsertEvidence(appr.id, 'DECISION_LOG', `Workflow Approval: ${appr.workflowName}`, `${appr.actionTitle} ${appr.status} by ${appr.decidedBy || 'Operator'}. ${appr.decisionNote || ''}`, today);
    const decNode = upsertEntity({
      sourceRecordType: 'workflowApprovals',
      sourceRecordId: appr.id,
      entityType: 'MANAGEMENT_DECISION',
      canonicalName: `${appr.status}: ${appr.actionTitle}`,
      externalKey: `approval:${appr.id}`,
      attributesSummary: `${appr.workflowName} · ${appr.actionType} · Decided by ${appr.decidedBy || 'Operator'}`,
      observedAt: today,
    });
    const wfEntity = entityMap.get(stableKgId('ke', `${ctx.workspaceId}:BUSINESS_PROCESS:workflowDefinitions:${appr.workflowId}`));
    if (wfEntity) {
      upsertRelationship({
        source: decNode,
        target: wfEntity,
        relationshipType: 'APPROVES_WORKFLOW',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
      });
    }
  }

  for (const plan of dataset.riskMitigationPlans || []) {
    const ev = upsertEvidence(plan.id, 'DECISION_LOG', `Mitigation Decision: ${plan.actionTitle}`, `Owner ${plan.ownerName} (${plan.department}) assigned to mitigate "${plan.alertTitle}".`, plan.dueDate || today);
    const decNode = upsertEntity({
      sourceRecordType: 'riskMitigationPlans',
      sourceRecordId: plan.id,
      entityType: 'MANAGEMENT_DECISION',
      canonicalName: `Mitigation: ${plan.actionTitle}`,
      externalKey: `mitigation:${plan.id}`,
      attributesSummary: `Owner: ${plan.ownerName} · Due ${plan.dueDate} · Status ${plan.status}`,
      observedAt: plan.dueDate || today,
    });
    const riskEntity = entityMap.get(stableKgId('ke', `${ctx.workspaceId}:RISK:riskAlerts:${plan.alertId}`));
    if (riskEntity) {
      upsertRelationship({
        source: decNode,
        target: riskEntity,
        relationshipType: 'MITIGATES',
        evidence: ev,
        basis: 'FACTUAL_RECORD',
        confidence: 1,
      });
    }
  }

  // Run Entity Resolution candidate detection (never silently merging)
  const allEntities = Array.from(entityMap.values());
  const newCandidates = detectDuplicateEntityCandidates(
    ctx,
    allEntities,
    current.candidates,
    similarityThreshold,
  );

  // Run Contradiction detection across all facts
  const allFacts = Array.from(factMap.values());
  const contradictionRun = detectKnowledgeContradictions(ctx, allFacts);
  for (const uf of contradictionRun.updatedFacts) {
    factMap.set(uf.id, uf);
    const idx = factsToWrite.findIndex((f) => f.id === uf.id);
    if (idx >= 0) factsToWrite[idx] = uf;
    else factsToWrite.push(uf);
  }
  for (const h of contradictionRun.newHistory) {
    if (!historyMap.has(h.id)) {
      historyMap.set(h.id, h);
      historyToWrite.push(h);
    }
  }

  const allCandidates = [...current.candidates, ...newCandidates];

  return {
    entitiesToWrite,
    relationshipsToWrite,
    evidenceToWrite,
    factsToWrite,
    historyToWrite,
    candidatesToWrite: newCandidates,
    summary: {
      totalEntities: allEntities.filter((e) => e.status === 'ACTIVE').length,
      totalRelationships: relMap.size,
      totalFacts: factMap.size,
      pendingResolutions: allCandidates.filter((c) => c.status === 'PENDING').length,
      activeContradictions: Array.from(factMap.values()).filter(
        (f) => f.conflictStatus === 'CONFLICTING' && !f.isSuperseded,
      ).length,
      newEntitiesAdded: entitiesToWrite.length,
      newRelationshipsAdded: relationshipsToWrite.length,
    },
  };
}

export interface ResolutionDecisionOutput {
  updatedCandidate: EntityResolutionCandidate;
  updatedPrimaryEntity?: KnowledgeEntity;
  updatedDuplicateEntity?: KnowledgeEntity;
  updatedRelationships: KnowledgeRelationship[];
  updatedFacts: KnowledgeFact[];
  historyEntry: KnowledgeHistoryEntry;
}

export function applyEntityResolutionDecision(
  ctx: KnowledgeActorContext,
  state: KnowledgeGraphState,
  candidateId: string,
  decision: 'MERGE' | 'REJECT',
  note?: string,
): ResolutionDecisionOutput {
  const candidate = state.candidates.find((c) => c.id === candidateId);
  if (!candidate) {
    throw new KnowledgeGraphError('Entity resolution candidate not found.', 404, 'CANDIDATE_NOT_FOUND');
  }
  if (candidate.workspaceId !== ctx.workspaceId) {
    throw new KnowledgeGraphError('Cross-workspace entity resolution rejected.', 403, 'WORKSPACE_ISOLATION_VIOLATION');
  }
  if (candidate.status !== 'PENDING') {
    throw new KnowledgeGraphError(`Candidate has already been resolved (${candidate.status}).`, 400, 'ALREADY_RESOLVED');
  }

  const nowIso = new Date().toISOString().slice(0, 10);
  const cleanNote = (note || '').trim().slice(0, 600);

  if (decision === 'REJECT') {
    const updatedCandidate: EntityResolutionCandidate = {
      ...candidate,
      status: 'REJECTED_DISTINCT',
      reviewedByUid: ctx.uid,
      reviewedByLabel: ctx.actorLabel.slice(0, 160),
      resolutionNote: cleanNote || 'Confirmed as distinct business entities.',
    };
    const historyEntry: KnowledgeHistoryEntry = {
      ...makeBaseDoc(ctx, stableKgId('khist', `reject:${candidate.id}:${Date.now()}`)),
      entityId: candidate.primaryEntityId,
      entityLabel: candidate.primaryEntityName,
      eventType: 'RESOLUTION_REJECTED',
      summary: `Operator confirmed "${candidate.primaryEntityName}" and "${candidate.candidateEntityName}" are distinct entities (similarity ${(candidate.similarityScore * 100).toFixed(0)}%).`,
      relatedRecordId: candidate.id,
      actorUid: ctx.uid,
      actorLabel: ctx.actorLabel.slice(0, 160),
      occurredAt: nowIso,
    };
    return {
      updatedCandidate,
      updatedRelationships: [],
      updatedFacts: [],
      historyEntry,
    };
  }

  // MERGE
  const primary = state.entities.find((e) => e.id === candidate.primaryEntityId);
  const duplicate = state.entities.find((e) => e.id === candidate.candidateEntityId);
  if (!primary || !duplicate) {
    throw new KnowledgeGraphError('One or both entities for merge could not be found.', 404, 'ENTITY_NOT_FOUND');
  }

  const mergedAliases = Array.from(
    new Set([
      ...primary.aliases,
      duplicate.canonicalName,
      ...duplicate.aliases,
    ]),
  )
    .filter((a) => a && a !== primary.canonicalName)
    .slice(0, 25);

  const updatedPrimaryEntity: KnowledgeEntity = {
    ...primary,
    aliases: mergedAliases,
    lastObservedAt: nowIso,
  };
  const updatedDuplicateEntity: KnowledgeEntity = {
    ...duplicate,
    status: 'MERGED',
    mergedIntoEntityId: primary.id,
    lastObservedAt: nowIso,
  };

  const updatedRelationships: KnowledgeRelationship[] = [];
  for (const rel of state.relationships) {
    if (rel.sourceEntityId === duplicate.id || rel.targetEntityId === duplicate.id) {
      updatedRelationships.push({
        ...rel,
        sourceEntityId: rel.sourceEntityId === duplicate.id ? primary.id : rel.sourceEntityId,
        sourceEntityLabel:
          rel.sourceEntityId === duplicate.id ? primary.canonicalName.slice(0, 200) : rel.sourceEntityLabel,
        targetEntityId: rel.targetEntityId === duplicate.id ? primary.id : rel.targetEntityId,
        targetEntityLabel:
          rel.targetEntityId === duplicate.id ? primary.canonicalName.slice(0, 200) : rel.targetEntityLabel,
      });
    }
  }

  const updatedFacts: KnowledgeFact[] = [];
  for (const fact of state.facts) {
    if (fact.entityId === duplicate.id) {
      updatedFacts.push({
        ...fact,
        entityId: primary.id,
        entityLabel: primary.canonicalName.slice(0, 200),
      });
    }
  }

  const updatedCandidate: EntityResolutionCandidate = {
    ...candidate,
    status: 'CONFIRMED_MERGED',
    reviewedByUid: ctx.uid,
    reviewedByLabel: ctx.actorLabel.slice(0, 160),
    resolutionNote: cleanNote || `Merged "${duplicate.canonicalName}" into "${primary.canonicalName}".`,
  };

  const historyEntry: KnowledgeHistoryEntry = {
    ...makeBaseDoc(ctx, stableKgId('khist', `merge:${candidate.id}:${Date.now()}`)),
    entityId: primary.id,
    entityLabel: primary.canonicalName,
    eventType: 'ENTITY_MERGED',
    summary: `Merged duplicate entity "${duplicate.canonicalName}" (${duplicate.id}) into "${primary.canonicalName}" (${primary.id}); re-pointed ${updatedRelationships.length} relationship(s) and ${updatedFacts.length} fact(s).`,
    relatedRecordId: duplicate.id,
    actorUid: ctx.uid,
    actorLabel: ctx.actorLabel.slice(0, 160),
    occurredAt: nowIso,
  };

  return {
    updatedCandidate,
    updatedPrimaryEntity,
    updatedDuplicateEntity,
    updatedRelationships,
    updatedFacts,
    historyEntry,
  };
}

export function resolveKnowledgeFactContradiction(
  ctx: KnowledgeActorContext,
  state: KnowledgeGraphState,
  winningFactId: string,
  note?: string,
): {
  updatedFacts: KnowledgeFact[];
  historyEntries: KnowledgeHistoryEntry[];
} {
  const winning = state.facts.find((f) => f.id === winningFactId);
  if (!winning) {
    throw new KnowledgeGraphError('Selected fact not found.', 404, 'FACT_NOT_FOUND');
  }
  const nowIso = new Date().toISOString().slice(0, 10);
  const peers = state.facts.filter(
    (f) =>
      f.id !== winning.id &&
      f.entityId === winning.entityId &&
      f.attributeKey.toLowerCase() === winning.attributeKey.toLowerCase() &&
      !f.isSuperseded,
  );

  const updatedFacts: KnowledgeFact[] = [
    {
      ...winning,
      conflictStatus: 'RESOLVED_ACCEPTED',
      conflictNote: (note || `Confirmed authoritative value "${winning.factValue}"`).slice(0, 600),
    },
  ];

  const historyEntries: KnowledgeHistoryEntry[] = [
    {
      ...makeBaseDoc(ctx, stableKgId('khist', `cresolve:${winning.id}:${Date.now()}`)),
      entityId: winning.entityId,
      entityLabel: winning.entityLabel,
      eventType: 'CONTRADICTION_RESOLVED',
      summary: `Accepted "${winning.attributeKey} = ${winning.factValue}" (${winning.evidenceSource}); superseded ${peers.length} conflicting historical fact(s) while retaining full history.`,
      relatedRecordId: winning.id,
      evidenceId: winning.evidenceId,
      actorUid: ctx.uid,
      actorLabel: ctx.actorLabel.slice(0, 160),
      occurredAt: nowIso,
    },
  ];

  for (const peer of peers) {
    updatedFacts.push({
      ...peer,
      isSuperseded: true,
      supersededByFactId: winning.id,
      validTo: winning.validFrom || nowIso,
      conflictStatus: 'RESOLVED_SUPERSEDED',
      conflictNote: (note || `Superseded by ${winning.id} (${winning.factValue})`).slice(0, 600),
    });
    historyEntries.push({
      ...makeBaseDoc(ctx, stableKgId('khist', `fsup:${peer.id}:${winning.id}`)),
      entityId: peer.entityId,
      entityLabel: peer.entityLabel,
      eventType: 'FACT_SUPERSEDED',
      summary: `Retained earlier fact "${peer.attributeKey} = ${peer.factValue}" (${peer.evidenceSource}) as superseded by "${winning.factValue}".`,
      relatedRecordId: peer.id,
      evidenceId: peer.evidenceId,
      actorUid: ctx.uid,
      actorLabel: ctx.actorLabel.slice(0, 160),
      occurredAt: nowIso,
    });
  }

  return { updatedFacts, historyEntries };
}

export interface GraphTraversalQuery {
  rootEntityId?: string;
  searchQuery?: string;
  depth?: number;
  entityTypes?: KnowledgeEntityType[];
  relationshipTypes?: string[];
  basisFilter?: 'ALL' | KnowledgeRelationBasis;
  asOfDate?: string;
  includeSuperseded?: boolean;
}

export interface GraphTraversalResult {
  nodes: KnowledgeEntity[];
  edges: KnowledgeRelationship[];
  facts: KnowledgeFact[];
  evidence: KnowledgeEvidence[];
  history: KnowledgeHistoryEntry[];
  paths: Array<{ hops: number; pathText: string; entityIds: string[] }>;
}

export function queryKnowledgeGraph(
  state: KnowledgeGraphState,
  query: GraphTraversalQuery,
): GraphTraversalResult {
  const depth = Math.max(1, Math.min(4, Math.round(query.depth || 2)));
  const activeEntities = state.entities.filter((e) => e.status === 'ACTIVE');
  const entityMap = new Map(activeEntities.map((e) => [e.id, e]));

  const allowedTypes =
    query.entityTypes && query.entityTypes.length > 0 ? new Set(query.entityTypes) : null;
  const allowedRelTypes =
    query.relationshipTypes && query.relationshipTypes.length > 0
      ? new Set(query.relationshipTypes.map((r) => r.toUpperCase()))
      : null;

  const isValidAtDate = (validFrom: string, validTo?: string): boolean => {
    if (!query.asOfDate) return true;
    const d = query.asOfDate;
    if (validFrom && validFrom > d) return false;
    if (validTo && validTo < d) return false;
    return true;
  };

  const eligibleEdges = state.relationships.filter((r) => {
    if (!r.isActive) return false;
    if (!entityMap.has(r.sourceEntityId) || !entityMap.has(r.targetEntityId)) return false;
    if (query.basisFilter && query.basisFilter !== 'ALL' && r.knowledgeBasis !== query.basisFilter) {
      return false;
    }
    if (allowedRelTypes && !allowedRelTypes.has(r.relationshipType.toUpperCase())) return false;
    if (!isValidAtDate(r.validFrom, r.validTo)) return false;
    return true;
  });

  // Pick root node(s)
  let seedIds: string[] = [];
  if (query.rootEntityId && entityMap.has(query.rootEntityId)) {
    seedIds = [query.rootEntityId];
  } else if (query.searchQuery && query.searchQuery.trim()) {
    const q = query.searchQuery.trim().toLowerCase();
    seedIds = activeEntities
      .filter(
        (e) =>
          (!allowedTypes || allowedTypes.has(e.entityType)) &&
          (e.canonicalName.toLowerCase().includes(q) ||
            e.normalizedName.includes(q) ||
            e.aliases.some((a) => a.toLowerCase().includes(q)) ||
            e.attributesSummary.toLowerCase().includes(q)),
      )
      .slice(0, 12)
      .map((e) => e.id);
  } else {
    seedIds = activeEntities
      .filter((e) => !allowedTypes || allowedTypes.has(e.entityType))
      .slice(0, 35)
      .map((e) => e.id);
  }

  const visited = new Set<string>(seedIds);
  const paths: Array<{ hops: number; pathText: string; entityIds: string[] }> = [];
  const queue: Array<{ id: string; hops: number; trailIds: string[]; trailText: string }> = seedIds.map(
    (id) => ({
      id,
      hops: 0,
      trailIds: [id],
      trailText: entityMap.get(id)?.canonicalName || id,
    }),
  );

  const traversedEdgeIds = new Set<string>();

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.hops >= depth) continue;

    for (const edge of eligibleEdges) {
      const isOut = edge.sourceEntityId === cur.id;
      const isIn = edge.targetEntityId === cur.id;
      if (!isOut && !isIn) continue;

      const neighborId = isOut ? edge.targetEntityId : edge.sourceEntityId;
      const neighbor = entityMap.get(neighborId);
      if (!neighbor) continue;
      if (allowedTypes && !allowedTypes.has(neighbor.entityType) && cur.hops > 0) continue;

      traversedEdgeIds.add(edge.id);
      if (query.rootEntityId && paths.length < 40) {
        const nextText = isOut
          ? `${cur.trailText} —[${edge.relationshipType}]→ ${neighbor.canonicalName}`
          : `${cur.trailText} ←[${edge.relationshipType}]— ${neighbor.canonicalName}`;
        paths.push({
          hops: cur.hops + 1,
          pathText: nextText,
          entityIds: [...cur.trailIds, neighborId],
        });
      }

      if (!visited.has(neighborId) && visited.size < 160) {
        visited.add(neighborId);
        queue.push({
          id: neighborId,
          hops: cur.hops + 1,
          trailIds: [...cur.trailIds, neighborId],
          trailText: `${cur.trailText} —[${edge.relationshipType}]→ ${neighbor.canonicalName}`,
        });
      }
    }
  }

  const nodes = Array.from(visited)
    .map((id) => entityMap.get(id)!)
    .filter((n) => !allowedTypes || allowedTypes.has(n.entityType) || seedIds.includes(n.id));
  const nodeIds = new Set(nodes.map((n) => n.id));

  const edges = eligibleEdges.filter(
    (e) => nodeIds.has(e.sourceEntityId) && nodeIds.has(e.targetEntityId) && (traversedEdgeIds.has(e.id) || seedIds.length > 1),
  );

  const facts = state.facts.filter(
    (f) =>
      nodeIds.has(f.entityId) &&
      (query.includeSuperseded || !f.isSuperseded) &&
      isValidAtDate(f.validFrom, f.validTo),
  );

  const evidenceIds = new Set<string>([
    ...edges.map((e) => e.evidenceId),
    ...facts.map((f) => f.evidenceId),
  ]);
  const evidence = state.evidence.filter((ev) => evidenceIds.has(ev.id));
  const history = state.history.filter((h) => nodeIds.has(h.entityId));

  return { nodes, edges, facts, evidence, history, paths };
}

export interface GroundedRetrievalBundle {
  matchedEntities: KnowledgeEntity[];
  subgraphNodes: KnowledgeEntity[];
  subgraphEdges: KnowledgeRelationship[];
  facts: KnowledgeFact[];
  evidence: KnowledgeEvidence[];
  pathSummaries: string[];
  hasSufficientEvidence: boolean;
}

export function retrieveGroundedSubgraphForQuestion(
  question: string,
  state: KnowledgeGraphState,
): GroundedRetrievalBundle {
  const activeEntities = state.entities.filter((e) => e.status === 'ACTIVE');
  const qLower = question.toLowerCase();
  const stopWords = new Set([
    'show', 'all', 'which', 'what', 'were', 'made', 'about', 'find', 'this', 'that',
    'with', 'from', 'the', 'and', 'for', 'are', 'related', 'connected', 'linked',
    'how', 'many', 'much', 'when', 'where', 'who', 'why', 'have', 'has', 'was',
    'does', 'did', 'into', 'between', 'under', 'over', 'cost', 'price', 'total',
    'status', 'date', 'value', 'amount', 'list', 'give', 'tell', 'explain', 'not',
  ]);
  const qTokens = Array.from(
    new Set(
      qLower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !stopWords.has(t)),
    ),
  );

  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

  const scored = activeEntities
    .map((e) => {
      let score = 0;
      const nameAndAliases = `${e.canonicalName} ${e.aliases.join(' ')}`.toLowerCase();
      const nameWords = tokenize(nameAndAliases);
      const summaryWords = tokenize(`${e.categoryLabel} ${e.attributesSummary}`);
      if (qLower.includes(e.canonicalName.toLowerCase())) score += 8;
      for (const alias of e.aliases) {
        if (alias.length >= 3 && qLower.includes(alias.toLowerCase())) score += 5;
      }
      for (const tok of qTokens) {
        if (nameWords.some((w) => w === tok || (tok.length >= 4 && w.startsWith(tok)))) score += 3;
        else if (summaryWords.some((w) => w === tok)) score += 1.5;
      }
      if (score > 0) {
        if (qLower.includes('supplier') && e.entityType === 'SUPPLIER') score += 1.5;
        if (qLower.includes('product') && e.entityType === 'PRODUCT') score += 1.5;
        if (qLower.includes('customer') && e.entityType === 'CUSTOMER') score += 1.5;
        if ((qLower.includes('process') || qLower.includes('workflow')) && e.entityType === 'BUSINESS_PROCESS') score += 1.5;
        if (qLower.includes('decision') && e.entityType === 'MANAGEMENT_DECISION') score += 1.5;
        if (qLower.includes('document') && e.entityType === 'DOCUMENT') score += 1.5;
      } else {
        // Allow pure category-wide queries like "Show all decisions made" or "Show all suppliers"
        if (/\bsuppliers?\b/.test(qLower) && e.entityType === 'SUPPLIER') score += 3;
        if (/\bproducts?\b/.test(qLower) && e.entityType === 'PRODUCT') score += 3;
        if (/\bcustomers?\b/.test(qLower) && e.entityType === 'CUSTOMER') score += 3;
        if (/\b(process|processes|workflows?)\b/.test(qLower) && e.entityType === 'BUSINESS_PROCESS') score += 3;
        if (/\bdecisions?\b/.test(qLower) && e.entityType === 'MANAGEMENT_DECISION') score += 3;
        if (/\bdocuments?\b/.test(qLower) && e.entityType === 'DOCUMENT') score += 3;
        if (/\brisks?\b/.test(qLower) && e.entityType === 'RISK') score += 3;
      }
      return { entity: e, score };
    })
    .filter((s) => s.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  if (scored.length === 0) {
    return {
      matchedEntities: [],
      subgraphNodes: [],
      subgraphEdges: [],
      facts: [],
      evidence: [],
      pathSummaries: [],
      hasSufficientEvidence: false,
    };
  }

  const matchedEntities = scored.map((s) => s.entity);
  const aggregatedNodes = new Map<string, KnowledgeEntity>();
  const aggregatedEdges = new Map<string, KnowledgeRelationship>();
  const aggregatedFacts = new Map<string, KnowledgeFact>();
  const aggregatedEvidence = new Map<string, KnowledgeEvidence>();
  const pathSummaries: string[] = [];

  for (const root of matchedEntities.slice(0, 4)) {
    const sub = queryKnowledgeGraph(state, {
      rootEntityId: root.id,
      depth: 2,
      includeSuperseded: true,
    });
    for (const n of sub.nodes) aggregatedNodes.set(n.id, n);
    for (const e of sub.edges) aggregatedEdges.set(e.id, e);
    for (const f of sub.facts) aggregatedFacts.set(f.id, f);
    for (const ev of sub.evidence) aggregatedEvidence.set(ev.id, ev);
    for (const p of sub.paths.slice(0, 8)) pathSummaries.push(p.pathText);
  }

  return {
    matchedEntities,
    subgraphNodes: Array.from(aggregatedNodes.values()),
    subgraphEdges: Array.from(aggregatedEdges.values()),
    facts: Array.from(aggregatedFacts.values()),
    evidence: Array.from(aggregatedEvidence.values()),
    pathSummaries: Array.from(new Set(pathSummaries)).slice(0, 20),
    hasSufficientEvidence: aggregatedNodes.size > 0,
  };
}
