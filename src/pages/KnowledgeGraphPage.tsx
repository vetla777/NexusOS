import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  GitMerge,
  Maximize2,
  Network,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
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
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from '../lib/apiClient';
import {
  persistEntityResolutionDecision,
  persistExtractedDocumentBundle,
  persistFactConflictResolution,
  persistKnowledgeSyncBatch,
} from '../lib/workspaceService';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  initialEntityHint?: string | null;
  onClearEntityHint?: () => void;
}

type KgTab = 'explorer' | 'extract' | 'resolution' | 'assistant';

const DOMAIN_COLORS: Record<KnowledgeEntityType, string> = {
  SUPPLIER: '#4f46e5',
  PRODUCT: '#0284c7',
  INVENTORY: '#0d9488',
  PURCHASE_ORDER: '#7c3aed',
  CUSTOMER: '#059669',
  SALE: '#16a34a',
  INVOICE: '#ca8a04',
  EXPENSE: '#ea580c',
  LOCATION: '#475569',
  EMPLOYEE: '#2563eb',
  BUSINESS_PROCESS: '#9333ea',
  DOCUMENT: '#64748b',
  RISK: '#dc2626',
  AI_RECOMMENDATION: '#0891b2',
  MANAGEMENT_DECISION: '#1d4ed8',
};

const ALL_DOMAINS: KnowledgeEntityType[] = [
  'SUPPLIER',
  'PRODUCT',
  'INVENTORY',
  'PURCHASE_ORDER',
  'CUSTOMER',
  'SALE',
  'INVOICE',
  'EXPENSE',
  'BUSINESS_PROCESS',
  'EMPLOYEE',
  'LOCATION',
  'DOCUMENT',
  'RISK',
  'AI_RECOMMENDATION',
  'MANAGEMENT_DECISION',
];

interface SyncResponse {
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

interface ExtractResponse {
  document: KnowledgeDocument;
  documentEntity: KnowledgeEntity;
  evidence: KnowledgeEvidence;
  newEntities: KnowledgeEntity[];
  newRelationships: KnowledgeRelationship[];
  newFacts: KnowledgeFact[];
  updatedContradictionFacts: KnowledgeFact[];
  newCandidates: EntityResolutionCandidate[];
  historyEntries: KnowledgeHistoryEntry[];
  promptInjectionFlagged: boolean;
  injectionSignals: string[];
  modelUsed: string;
  summary: string;
}

interface AssistantResponse {
  question: string;
  answer: string;
  modelUsed: string;
  hasEvidence: boolean;
  citedEntityIds: string[];
  citedEntities: Array<{ id: string; name: string; type: KnowledgeEntityType }>;
  citedPaths: string[];
  citedEvidence: Array<{ id: string; title: string; sourceType: string; excerpt: string }>;
  conflictingFacts: Array<{
    entityLabel: string;
    attributeKey: string;
    factValue: string;
    evidenceSource: string;
  }>;
  uncertaintyOrGaps: string;
}

export function KnowledgeGraphPage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  initialEntityHint,
  onClearEntityHint,
}: Props) {
  const canOperate = role !== 'VIEWER';

  const entities = useMemo(
    () => (dataset.knowledgeEntities || []).filter((e) => e.status === 'ACTIVE'),
    [dataset.knowledgeEntities],
  );
  const relationships = useMemo(
    () => (dataset.knowledgeRelationships || []).filter((r) => r.isActive),
    [dataset.knowledgeRelationships],
  );
  const evidenceList = dataset.knowledgeEvidence || [];
  const documents = dataset.knowledgeDocuments || [];
  const facts = dataset.knowledgeFacts || [];
  const history = dataset.knowledgeHistory || [];
  const candidates = dataset.entityResolutionCandidates || [];

  const [activeTab, setActiveTab] = useState<KgTab>('explorer');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [hopDepth, setHopDepth] = useState<number>(2);
  const [basisFilter, setBasisFilter] = useState<'ALL' | KnowledgeRelationBasis>('ALL');
  const [asOfDate, setAsOfDate] = useState<string>('');
  const [includeSuperseded, setIncludeSuperseded] = useState(false);
  const [selectedDomains, setSelectedDomains] = useState<Set<KnowledgeEntityType>>(new Set());
  const [zoom, setZoom] = useState(1);
  const [similarityThreshold, setSimilarityThreshold] = useState(0.78);

  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Extraction state
  const [docTitle, setDocTitle] = useState('');
  const [docType, setDocType] = useState<KnowledgeDocument['documentType']>('CONTRACT');
  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [docContent, setDocContent] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [lastExtraction, setLastExtraction] = useState<ExtractResponse | null>(null);

  // Resolution state
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  // Assistant state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [assistantAnswer, setAssistantAnswer] = useState<AssistantResponse | null>(null);

  // Respond to cross-module focus hint
  useEffect(() => {
    if (!initialEntityHint) return;
    setActiveTab('explorer');
    const q = initialEntityHint.trim().toLowerCase();
    const match =
      entities.find((e) => e.id === initialEntityHint || e.sourceRecordId === initialEntityHint) ||
      entities.find(
        (e) =>
          e.canonicalName.toLowerCase().includes(q) ||
          e.aliases.some((a) => a.toLowerCase().includes(q)),
      );
    if (match) {
      setSelectedEntityId(match.id);
      setSearchQuery(match.canonicalName);
    } else {
      setSearchQuery(initialEntityHint);
    }
    onClearEntityHint?.();
  }, [initialEntityHint, entities, onClearEntityHint]);

  // Default select first rich entity if none selected
  useEffect(() => {
    if (!selectedEntityId && entities.length > 0) {
      const preferred =
        entities.find((e) => e.entityType === 'SUPPLIER') ||
        entities.find((e) => e.entityType === 'PRODUCT') ||
        entities[0];
      setSelectedEntityId(preferred.id);
    } else if (selectedEntityId && !entities.some((e) => e.id === selectedEntityId)) {
      setSelectedEntityId(entities[0]?.id || null);
    }
  }, [entities, selectedEntityId]);

  const domainCoverage = useMemo(() => {
    return new Set(entities.map((e) => e.entityType)).size;
  }, [entities]);

  const pendingCandidates = useMemo(
    () => candidates.filter((c) => c.status === 'PENDING'),
    [candidates],
  );
  const resolvedCandidates = useMemo(
    () => candidates.filter((c) => c.status !== 'PENDING'),
    [candidates],
  );
  const activeConflictingFacts = useMemo(
    () => facts.filter((f) => f.conflictStatus === 'CONFLICTING' && !f.isSuperseded),
    [facts],
  );

  // Group conflicting facts by (entityId, attributeKey)
  const contradictionGroups = useMemo(() => {
    const groups = new Map<string, KnowledgeFact[]>();
    for (const f of activeConflictingFacts) {
      const key = `${f.entityId}::${f.attributeKey.toLowerCase()}`;
      const list = groups.get(key) || [];
      list.push(f);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).map(([key, items]) => ({
      key,
      entityId: items[0].entityId,
      entityLabel: items[0].entityLabel,
      attributeKey: items[0].attributeKey,
      items: [...items].sort((a, b) => b.validFrom.localeCompare(a.validFrom)),
    }));
  }, [activeConflictingFacts]);

  // Subgraph calculation for Explorer canvas
  const subgraph = useMemo(() => {
    const entityMap = new Map(entities.map((e) => [e.id, e]));
    const isValidAt = (vFrom: string, vTo?: string) => {
      if (!asOfDate) return true;
      if (vFrom && vFrom > asOfDate) return false;
      if (vTo && vTo < asOfDate) return false;
      return true;
    };

    const filteredEdges = relationships.filter((r) => {
      if (!entityMap.has(r.sourceEntityId) || !entityMap.has(r.targetEntityId)) return false;
      if (basisFilter !== 'ALL' && r.knowledgeBasis !== basisFilter) return false;
      if (!isValidAt(r.validFrom, r.validTo)) return false;
      return true;
    });

    const matchesSearch = (e: KnowledgeEntity) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      return (
        e.canonicalName.toLowerCase().includes(q) ||
        e.aliases.some((a) => a.toLowerCase().includes(q)) ||
        e.categoryLabel.toLowerCase().includes(q) ||
        e.attributesSummary.toLowerCase().includes(q)
      );
    };

    let seedIds: string[] = [];
    if (selectedEntityId && entityMap.has(selectedEntityId)) {
      seedIds = [selectedEntityId];
    } else {
      seedIds = entities
        .filter((e) => matchesSearch(e) && (selectedDomains.size === 0 || selectedDomains.has(e.entityType)))
        .slice(0, 18)
        .map((e) => e.id);
    }

    const visited = new Set<string>(seedIds);
    const queue: Array<{ id: string; depth: number }> = seedIds.map((id) => ({ id, depth: 0 }));

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.depth >= hopDepth) continue;
      for (const edge of filteredEdges) {
        const nextId =
          edge.sourceEntityId === cur.id
            ? edge.targetEntityId
            : edge.targetEntityId === cur.id
              ? edge.sourceEntityId
              : null;
        if (!nextId || visited.has(nextId)) continue;
        const neighbor = entityMap.get(nextId);
        if (!neighbor) continue;
        if (selectedDomains.size > 0 && !selectedDomains.has(neighbor.entityType) && cur.depth > 0) {
          continue;
        }
        visited.add(nextId);
        queue.push({ id: nextId, depth: cur.depth + 1 });
        if (visited.size >= 42) break;
      }
      if (visited.size >= 42) break;
    }

    const visibleNodes = Array.from(visited)
      .map((id) => entityMap.get(id)!)
      .filter((n) => n && (n.id === selectedEntityId || selectedDomains.size === 0 || selectedDomains.has(n.entityType)));
    const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = filteredEdges.filter(
      (e) => visibleNodeIds.has(e.sourceEntityId) && visibleNodeIds.has(e.targetEntityId),
    );

    return { nodes: visibleNodes, edges: visibleEdges };
  }, [entities, relationships, selectedEntityId, hopDepth, basisFilter, asOfDate, searchQuery, selectedDomains]);

  // Deterministic radial/ring coordinates for SVG canvas
  const layoutPositions = useMemo(() => {
    const pos = new Map<string, { x: number; y: number }>();
    const centerX = 460;
    const centerY = 250;
    const nodes = subgraph.nodes;
    if (nodes.length === 0) return pos;

    const rootId = selectedEntityId && nodes.some((n) => n.id === selectedEntityId) ? selectedEntityId : nodes[0].id;
    pos.set(rootId, { x: centerX, y: centerY });

    const ring1Ids = new Set<string>();
    for (const e of subgraph.edges) {
      if (e.sourceEntityId === rootId && e.targetEntityId !== rootId) ring1Ids.add(e.targetEntityId);
      if (e.targetEntityId === rootId && e.sourceEntityId !== rootId) ring1Ids.add(e.sourceEntityId);
    }

    const ring1 = nodes.filter((n) => n.id !== rootId && ring1Ids.has(n.id));
    const ring2 = nodes.filter((n) => n.id !== rootId && !ring1Ids.has(n.id));

    ring1.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, ring1.length) - Math.PI / 2;
      pos.set(n.id, {
        x: centerX + Math.cos(angle) * 145,
        y: centerY + Math.sin(angle) * 120,
      });
    });

    ring2.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, ring2.length) - Math.PI / 3;
      pos.set(n.id, {
        x: centerX + Math.cos(angle) * 265,
        y: centerY + Math.sin(angle) * 205,
      });
    });

    return pos;
  }, [subgraph, selectedEntityId]);

  const selectedEntity = useMemo(
    () => entities.find((e) => e.id === selectedEntityId) || null,
    [entities, selectedEntityId],
  );

  const selectedEntityEdges = useMemo(() => {
    if (!selectedEntity) return [];
    return relationships.filter(
      (r) =>
        (r.sourceEntityId === selectedEntity.id || r.targetEntityId === selectedEntity.id) &&
        (basisFilter === 'ALL' || r.knowledgeBasis === basisFilter),
    );
  }, [relationships, selectedEntity, basisFilter]);

  const selectedEntityFacts = useMemo(() => {
    if (!selectedEntity) return [];
    return facts.filter(
      (f) => f.entityId === selectedEntity.id && (includeSuperseded || !f.isSuperseded),
    );
  }, [facts, selectedEntity, includeSuperseded]);

  const selectedEntityEvidence = useMemo(() => {
    if (!selectedEntity) return [];
    const evIds = new Set<string>([
      ...selectedEntityEdges.map((e) => e.evidenceId),
      ...selectedEntityFacts.map((f) => f.evidenceId),
    ]);
    return evidenceList.filter((ev) => evIds.has(ev.id));
  }, [evidenceList, selectedEntity, selectedEntityEdges, selectedEntityFacts]);

  const selectedEntityHistory = useMemo(() => {
    if (!selectedEntity) return [];
    return history.filter((h) => h.entityId === selectedEntity.id);
  }, [history, selectedEntity]);

  const conflictingEntityIds = useMemo(
    () => new Set(activeConflictingFacts.map((f) => f.entityId)),
    [activeConflictingFacts],
  );

  const searchFilteredEntities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entities
      .filter((e) => {
        if (selectedDomains.size > 0 && !selectedDomains.has(e.entityType)) return false;
        if (!q) return true;
        return (
          e.canonicalName.toLowerCase().includes(q) ||
          e.aliases.some((a) => a.toLowerCase().includes(q)) ||
          e.categoryLabel.toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [entities, searchQuery, selectedDomains]);

  const handleSyncGraph = async () => {
    if (!canOperate) return;
    setSyncing(true);
    setActionError(null);
    setSyncNotice(null);
    try {
      const delta = await apiPost<SyncResponse>('/api/knowledge/sync', {
        workspaceId: workspace.id,
        dataset,
        similarityThreshold,
      });
      await persistKnowledgeSyncBatch(workspace, user, dataset, delta);
      setSyncNotice(
        `Knowledge Graph synchronized: ${delta.summary.totalEntities} entities, ${delta.summary.totalRelationships} relationships, ${delta.summary.pendingResolutions} pending resolutions, ${delta.summary.activeContradictions} contradictions.`,
      );
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to sync Knowledge Graph.');
    } finally {
      setSyncing(false);
    }
  };

  const handleExtractDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;
    setExtracting(true);
    setActionError(null);
    setLastExtraction(null);
    try {
      const bundle = await apiPost<ExtractResponse>('/api/knowledge/extract', {
        workspaceId: workspace.id,
        title: docTitle,
        documentType: docType,
        content: docContent,
        documentDate: docDate,
        similarityThreshold,
        dataset,
      });
      await persistExtractedDocumentBundle(workspace, user, dataset, bundle);
      setLastExtraction(bundle);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Document extraction failed.');
    } finally {
      setExtracting(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setDocTitle((prev) => prev || file.name.replace(/\.[^.]+$/, ''));
      setDocContent(text.slice(0, 48000));
    } catch {
      setActionError('Unable to read selected file as text.');
    }
  };

  const handleResolveCandidate = async (candidateId: string, decision: 'MERGE' | 'REJECT') => {
    if (!canOperate) return;
    setResolvingId(candidateId);
    setActionError(null);
    try {
      const res = await apiPost<{
        updatedCandidate: EntityResolutionCandidate;
        updatedPrimaryEntity?: KnowledgeEntity;
        updatedDuplicateEntity?: KnowledgeEntity;
        updatedRelationships: KnowledgeRelationship[];
        updatedFacts: KnowledgeFact[];
        historyEntry: KnowledgeHistoryEntry;
      }>('/api/knowledge/resolve-entity', {
        workspaceId: workspace.id,
        candidateId,
        decision,
        dataset,
      });
      await persistEntityResolutionDecision(workspace, user, res);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Entity resolution failed.');
    } finally {
      setResolvingId(null);
    }
  };

  const handleResolveContradiction = async (winningFactId: string) => {
    if (!canOperate) return;
    setResolvingId(winningFactId);
    setActionError(null);
    try {
      const res = await apiPost<{
        updatedFacts: KnowledgeFact[];
        historyEntries: KnowledgeHistoryEntry[];
      }>('/api/knowledge/resolve-contradiction', {
        workspaceId: workspace.id,
        winningFactId,
        dataset,
      });
      await persistFactConflictResolution(workspace, user, res);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to resolve contradiction.');
    } finally {
      setResolvingId(null);
    }
  };

  const handleAskAssistant = async (overrideQ?: string) => {
    const q = (overrideQ ?? question).trim();
    if (!q) return;
    if (overrideQ) setQuestion(overrideQ);
    setAsking(true);
    setActionError(null);
    try {
      const ans = await apiPost<AssistantResponse>('/api/knowledge/ask', {
        workspaceId: workspace.id,
        question: q,
        dataset,
      });
      setAssistantAnswer(ans);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Knowledge Assistant query failed.');
    } finally {
      setAsking(false);
    }
  };

  const toggleDomain = (domain: KnowledgeEntityType) => {
    setSelectedDomains((prev) => {
      const next = new Set(prev);
      if (next.has(domain)) next.delete(domain);
      else next.add(domain);
      return next;
    });
  };

  const sampleSupplierName = dataset.suppliers[0]?.name || 'ABC Technologies';
  const sampleProductName = dataset.products[0]?.name || 'Precision Valve Assembly';
  const sampleCustomerName = dataset.customers[0]?.name || 'Apex Industrial';

  const quickQuestions = [
    `Show all products supplied by ${sampleSupplierName}`,
    `Which customers are connected to ${sampleProductName}?`,
    `Which business processes depend on ${sampleSupplierName}?`,
    `What decisions were made about ${sampleProductName}?`,
    `Find documents related to ${sampleCustomerName}`,
  ];

  const factualCount = relationships.filter((r) => r.knowledgeBasis === 'FACTUAL_RECORD').length;
  const inferredCount = relationships.filter((r) => r.knowledgeBasis === 'INFERRED_KNOWLEDGE').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Business Knowledge Graph
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Unified enterprise memory across 15 business domains with provenance evidence, entity resolution, temporal facts, and contradiction tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-1.5">
            <label htmlFor="kg-sim-threshold" className="whitespace-nowrap">
              Match threshold:
            </label>
            <input
              id="kg-sim-threshold"
              type="range"
              min={0.65}
              max={0.95}
              step={0.01}
              value={similarityThreshold}
              onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
              className="w-20 accent-indigo-600"
            />
            <span className="font-mono tabular-nums font-medium">
              {Math.round(similarityThreshold * 100)}%
            </span>
          </div>

          {canOperate && (
            <button
              type="button"
              onClick={handleSyncGraph}
              disabled={syncing}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing Graph...' : 'Sync Knowledge Graph'}
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {syncNotice && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
          <span>{syncNotice}</span>
          <button type="button" onClick={() => setSyncNotice(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Knowledge Entities</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
            {entities.length}
          </div>
          <div className="text-[11px] text-slate-500">
            {domainCoverage} / 15 domains connected · {documents.length} extracted docs
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Evidence-Backed Edges</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
            {relationships.length}
          </div>
          <div className="text-[11px] text-slate-500">
            {factualCount} factual records · {inferredCount} AI-inferred
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Entity Resolution Queue</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums ${
              pendingCandidates.length > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {pendingCandidates.length}
          </div>
          <div className="text-[11px] text-slate-500">
            Human-confirmed merges required · {resolvedCandidates.length} reviewed
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Temporal Facts & Conflicts</div>
          <div
            className={`text-2xl font-semibold font-mono tabular-nums ${
              contradictionGroups.length > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {contradictionGroups.length}
          </div>
          <div className="text-[11px] text-slate-500">
            {facts.length} temporal facts retained · {evidenceList.length} provenance sources
          </div>
        </div>
      </div>

      {/* Navigation Sub-tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1">
        {(
          [
            { id: 'explorer', label: 'Graph Explorer', icon: Network },
            { id: 'extract', label: 'Document Extraction', icon: FileText },
            {
              id: 'resolution',
              label: `Resolution & Contradictions (${pendingCandidates.length + contradictionGroups.length})`,
              icon: GitMerge,
            },
            { id: 'assistant', label: 'AI Knowledge Assistant', icon: Bot },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Empty State Prompt when Graph not yet synced */}
      {entities.length === 0 && activeTab === 'explorer' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Network className="w-10 h-10 text-indigo-500 mx-auto" />
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Knowledge Graph Not Yet Materialized
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
            Synchronize your workspace records across Suppliers, Products, Customers, Sales, Invoices, Processes, Risks, and Decisions—or extract a business document using Gemini.
          </p>
          {canOperate && (
            <div className="pt-2 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleSyncGraph}
                disabled={syncing}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer"
              >
                {syncing ? 'Syncing...' : 'Build Graph from Workspace Records'}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('extract')}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Extract Business Document
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: GRAPH EXPLORER */}
      {activeTab === 'explorer' && entities.length > 0 && (
        <div className="space-y-4">
          {/* Controls Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2 relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search entity, SKU, alias, supplier, decision..."
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="kg-depth" className="text-xs text-slate-500 whitespace-nowrap">
                  Depth:
                </label>
                <select
                  id="kg-depth"
                  value={hopDepth}
                  onChange={(e) => setHopDepth(Number(e.target.value))}
                  className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  <option value={1}>1-Hop Direct</option>
                  <option value={2}>2-Hop Network</option>
                  <option value={3}>3-Hop Deep Chain</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="kg-basis" className="text-xs text-slate-500 whitespace-nowrap">
                  Basis:
                </label>
                <select
                  id="kg-basis"
                  value={basisFilter}
                  onChange={(e) => setBasisFilter(e.target.value as 'ALL' | KnowledgeRelationBasis)}
                  className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  <option value="ALL">All Knowledge</option>
                  <option value="FACTUAL_RECORD">Factual Records Only</option>
                  <option value="INFERRED_KNOWLEDGE">AI-Inferred Only</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-wide text-slate-400 mr-1">
                  Domains:
                </span>
                {ALL_DOMAINS.map((dom) => {
                  const active = selectedDomains.has(dom);
                  const count = entities.filter((e) => e.entityType === dom).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={dom}
                      type="button"
                      onClick={() => toggleDomain(dom)}
                      className={`px-2 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                        active
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-medium'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {dom.replace(/_/g, ' ')} ({count})
                    </button>
                  );
                })}
                {selectedDomains.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedDomains(new Set())}
                    className="text-[11px] text-indigo-600 dark:text-indigo-400 underline ml-1 cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-500">
                <label className="inline-flex items-center gap-1.5">
                  <span>As of:</span>
                  <input
                    type="date"
                    value={asOfDate}
                    onChange={(e) => setAsOfDate(e.target.value)}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                </label>
                {asOfDate && (
                  <button
                    type="button"
                    onClick={() => setAsOfDate('')}
                    className="text-indigo-600 underline cursor-pointer"
                  >
                    Reset date
                  </button>
                )}
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSuperseded}
                    onChange={(e) => setIncludeSuperseded(e.target.checked)}
                    className="accent-indigo-600"
                  />
                  <span>Show superseded facts</span>
                </label>
              </div>
            </div>
          </div>

          {/* Main 3-Column Graph Workspace */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left Entity Directory */}
            <div className="xl:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col max-h-[640px]">
              <div className="text-xs font-medium text-slate-500 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span>Matching Entities</span>
                <span className="font-mono tabular-nums">{searchFilteredEntities.length}</span>
              </div>
              <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 mt-1">
                {searchFilteredEntities.map((ent) => {
                  const selected = ent.id === selectedEntityId;
                  const hasConflict = conflictingEntityIds.has(ent.id);
                  return (
                    <button
                      key={ent.id}
                      type="button"
                      onClick={() => setSelectedEntityId(ent.id)}
                      className={`w-full text-left py-2.5 px-2 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-indigo-50 dark:bg-indigo-950/50'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: DOMAIN_COLORS[ent.entityType] }}
                          />
                          <span className="text-xs font-medium text-slate-900 dark:text-white truncate">
                            {ent.canonicalName}
                          </span>
                        </div>
                        {hasConflict && (
                          <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 pl-4 truncate">
                        {ent.categoryLabel} · {ent.sourceBasis === 'FACTUAL_RECORD' ? 'Factual' : 'Inferred'}
                      </div>
                    </button>
                  );
                })}
                {searchFilteredEntities.length === 0 && (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No entities match the current filter.
                  </div>
                )}
              </div>
            </div>

            {/* Center Interactive Graph Canvas */}
            <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                <div className="text-xs text-slate-500">
                  Subgraph: <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">{subgraph.nodes.length}</span> nodes ·{' '}
                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">{subgraph.edges.length}</span> edges
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                    aria-label="Zoom out"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    aria-label="Reset zoom"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))))}
                    aria-label="Zoom in"
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="relative overflow-hidden rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 mt-2 h-[480px]">
                <svg
                  viewBox="0 0 920 500"
                  className="w-full h-full select-none"
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                >
                  <defs>
                    <marker
                      id="kg-arrow-factual"
                      viewBox="0 0 10 10"
                      refX="22"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                    </marker>
                    <marker
                      id="kg-arrow-inferred"
                      viewBox="0 0 10 10"
                      refX="22"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#0891b2" />
                    </marker>
                  </defs>

                  {/* Edges */}
                  {subgraph.edges.map((edge) => {
                    const p1 = layoutPositions.get(edge.sourceEntityId);
                    const p2 = layoutPositions.get(edge.targetEntityId);
                    if (!p1 || !p2) return null;
                    const isInferred = edge.knowledgeBasis === 'INFERRED_KNOWLEDGE';
                    const midX = (p1.x + p2.x) / 2;
                    const midY = (p1.y + p2.y) / 2;
                    return (
                      <g key={edge.id}>
                        <line
                          x1={p1.x}
                          y1={p1.y}
                          x2={p2.x}
                          y2={p2.y}
                          stroke={isInferred ? '#0891b2' : '#94a3b8'}
                          strokeWidth={edge.sourceEntityId === selectedEntityId || edge.targetEntityId === selectedEntityId ? 2 : 1.2}
                          strokeDasharray={isInferred ? '5 4' : undefined}
                          strokeOpacity={0.78}
                          markerEnd={isInferred ? 'url(#kg-arrow-inferred)' : 'url(#kg-arrow-factual)'}
                        />
                        {subgraph.edges.length <= 28 && (
                          <text
                            x={midX}
                            y={midY - 4}
                            textAnchor="middle"
                            className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
                          >
                            {edge.relationshipType}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Nodes */}
                  {subgraph.nodes.map((node) => {
                    const p = layoutPositions.get(node.id);
                    if (!p) return null;
                    const isSelected = node.id === selectedEntityId;
                    const hasConflict = conflictingEntityIds.has(node.id);
                    const color = DOMAIN_COLORS[node.entityType] || '#4f46e5';
                    const shortLabel =
                      node.canonicalName.length > 22
                        ? `${node.canonicalName.slice(0, 20)}…`
                        : node.canonicalName;
                    return (
                      <g
                        key={node.id}
                        transform={`translate(${p.x}, ${p.y})`}
                        onClick={() => setSelectedEntityId(node.id)}
                        className="cursor-pointer"
                      >
                        {isSelected && (
                          <circle
                            r={22}
                            fill="none"
                            stroke="#4f46e5"
                            strokeWidth={2.5}
                            strokeOpacity={0.5}
                          />
                        )}
                        <circle
                          r={isSelected ? 15 : 12}
                          fill={color}
                          stroke={hasConflict ? '#ef4444' : '#ffffff'}
                          strokeWidth={hasConflict ? 2.5 : 1.5}
                        />
                        <text
                          y={isSelected ? 27 : 23}
                          textAnchor="middle"
                          className="fill-slate-800 dark:fill-slate-200 text-[10px] font-medium"
                        >
                          {shortLabel}
                        </text>
                        <text
                          y={isSelected ? 37 : 33}
                          textAnchor="middle"
                          className="fill-slate-400 text-[8px] uppercase"
                        >
                          {node.categoryLabel}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-4 pt-2.5 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 border-t-2 border-slate-400 inline-block" />
                  Factual Record
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 border-t-2 border-dashed border-cyan-600 inline-block" />
                  AI-Inferred Knowledge
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full border-2 border-red-500 inline-block" />
                  Conflicting Fact Flagged
                </span>
              </div>
            </div>

            {/* Right Entity Inspector */}
            <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 max-h-[640px] overflow-y-auto">
              {selectedEntity ? (
                <>
                  <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-medium uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
                          {selectedEntity.categoryLabel} · {selectedEntity.sourceBasis === 'FACTUAL_RECORD' ? 'Factual Record' : 'AI-Inferred'}
                        </div>
                        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white mt-0.5">
                          {selectedEntity.canonicalName}
                        </h2>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        {Math.round(selectedEntity.confidence * 100)}% conf.
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-2">
                      {selectedEntity.attributesSummary}
                    </p>
                    {selectedEntity.aliases.length > 0 && (
                      <div className="text-[11px] text-slate-500 mt-1.5">
                        Aliases: {selectedEntity.aliases.join(' · ')}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400 mt-1 font-mono">
                      Observed: {selectedEntity.firstObservedAt} → {selectedEntity.lastObservedAt}
                    </div>
                  </div>

                  {/* Connected Relationships */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Connected Relationships ({selectedEntityEdges.length})
                    </div>
                    {selectedEntityEdges.length === 0 ? (
                      <p className="text-xs text-slate-500">No relationships under active filter.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {selectedEntityEdges.slice(0, 18).map((rel) => {
                          const isOutbound = rel.sourceEntityId === selectedEntity.id;
                          const otherId = isOutbound ? rel.targetEntityId : rel.sourceEntityId;
                          const otherLabel = isOutbound ? rel.targetEntityLabel : rel.sourceEntityLabel;
                          const otherType = isOutbound ? rel.targetEntityType : rel.sourceEntityType;
                          return (
                            <button
                              key={rel.id}
                              type="button"
                              onClick={() => setSelectedEntityId(otherId)}
                              className="w-full text-left p-2 rounded-lg border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-slate-900 dark:text-white truncate">
                                  {isOutbound ? '→' : '←'} {rel.relationshipType} · {otherLabel}
                                </span>
                                <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                                  {Math.round(rel.confidence * 100)}%
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                {otherType.replace(/_/g, ' ')} · {rel.knowledgeBasis === 'FACTUAL_RECORD' ? 'Factual' : 'Inferred'} · {rel.evidenceSource}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Temporal Facts */}
                  <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Temporal Facts ({selectedEntityFacts.length})
                    </div>
                    {selectedEntityFacts.length === 0 ? (
                      <p className="text-xs text-slate-500">No temporal attribute facts recorded.</p>
                    ) : (
                      <div className="space-y-2">
                        {selectedEntityFacts.map((fact) => (
                          <div
                            key={fact.id}
                            className={`p-2.5 rounded-lg border text-xs ${
                              fact.conflictStatus === 'CONFLICTING'
                                ? 'border-red-300 dark:border-red-800 bg-red-50/60 dark:bg-red-950/30'
                                : fact.isSuperseded
                                  ? 'border-slate-200 dark:border-slate-800 opacity-65'
                                  : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-medium text-slate-800 dark:text-slate-100">
                                {fact.attributeKey}
                              </span>
                              <span className="text-[11px] text-slate-500 font-mono">
                                {fact.validFrom}
                                {fact.validTo ? ` → ${fact.validTo}` : ' → present'}
                              </span>
                            </div>
                            <div className="text-slate-900 dark:text-white font-medium mt-0.5">
                              {fact.factValue}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Source: {fact.evidenceSource} · {fact.isSuperseded ? 'Superseded' : fact.conflictStatus}
                            </div>
                            {fact.conflictStatus === 'CONFLICTING' && canOperate && (
                              <button
                                type="button"
                                disabled={resolvingId === fact.id}
                                onClick={() => handleResolveContradiction(fact.id)}
                                className="mt-2 px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium cursor-pointer"
                              >
                                Accept as Authoritative
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Provenance & History */}
                  <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Evidence & History ({selectedEntityEvidence.length} sources · {selectedEntityHistory.length} events)
                    </div>
                    {selectedEntityEvidence.slice(0, 4).map((ev) => (
                      <div key={ev.id} className="p-2 rounded bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                        <div className="font-medium text-slate-800 dark:text-slate-100">
                          {ev.sourceTitle} ({ev.sourceType})
                        </div>
                        <div className="line-clamp-2 text-slate-500">{ev.excerpt}</div>
                      </div>
                    ))}
                    {selectedEntityHistory.slice(0, 5).map((h) => (
                      <div key={h.id} className="text-[11px] text-slate-500 flex items-start gap-1.5">
                        <Clock className="w-3 h-3 mt-0.5 shrink-0" />
                        <span>
                          <span className="font-mono">{h.occurredAt}</span> · {h.summary}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="py-12 text-center text-xs text-slate-500">
                  Select an entity node to inspect relationships, evidence, and temporal history.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: DOCUMENT & RECORD EXTRACTION */}
      {activeTab === 'extract' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Extract Knowledge from Business Document
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Parses invoices, contracts, meeting notes, SOPs, and reports via server-side Gemini into structured entities, relationships, and temporal facts. Untrusted document text is isolated inside prompt-injection guards.
              </p>
            </div>

            <form onSubmit={handleExtractDocument} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Document Title
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="e.g., ABC Technologies Supply Amendment 2026"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Document Type
                  </label>
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as KnowledgeDocument['documentType'])}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  >
                    <option value="CONTRACT">Contract / Amendment</option>
                    <option value="INVOICE">Invoice</option>
                    <option value="MEETING_RECORD">Meeting Record</option>
                    <option value="BUSINESS_REPORT">Business Report</option>
                    <option value="SOP">Standard Operating Procedure</option>
                    <option value="OPERATIONAL_LOG">Operational Event Log</option>
                    <option value="OTHER">Other Business Document</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Document Reference Date
                  </label>
                  <input
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
                <div className="flex items-end">
                  <label className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <Upload className="w-4 h-4 text-slate-500" />
                    <span>Load .txt / .md / .csv File</span>
                    <input
                      type="file"
                      accept=".txt,.md,.csv,.json,.log"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Document Content
                </label>
                <textarea
                  required
                  rows={8}
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  placeholder="Paste contract clauses, supplier terms, meeting decisions, invoice details, or operational reports..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-sans"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-500">
                  Ambiguous entity matches above {Math.round(similarityThreshold * 100)}% are queued for human confirmation.
                </span>
                {canOperate && (
                  <button
                    type="submit"
                    disabled={extracting}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
                  >
                    <FileText className="w-4 h-4" />
                    {extracting ? 'Extracting with Gemini...' : 'Extract & Add to Graph'}
                  </button>
                )}
              </div>
            </form>

            {lastExtraction && (
              <div className="mt-4 p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Extraction Complete · {lastExtraction.modelUsed}
                  </span>
                  {lastExtraction.promptInjectionFlagged && (
                    <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Prompt-injection pattern neutralized
                    </span>
                  )}
                </div>
                <p className="text-slate-600 dark:text-slate-300">{lastExtraction.summary}</p>
                <div className="font-mono text-[11px] text-slate-500">
                  +{lastExtraction.newEntities.length} entities · +{lastExtraction.newRelationships.length} relationships · +{lastExtraction.newFacts.length} facts · {lastExtraction.newCandidates.length} resolution candidates
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Extracted Document Archive ({documents.length})
            </h3>
            {documents.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No documents have been extracted into the Knowledge Graph yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto">
                {documents.map((d) => (
                  <div
                    key={d.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900 dark:text-white truncate">
                        {d.title}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0">
                        {d.documentDate}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {d.documentType} · {d.extractedEntityCount} entities · {d.extractedRelationshipCount} edges · {d.extractedFactCount} facts
                    </div>
                    {d.promptInjectionFlagged && (
                      <div className="text-[11px] text-amber-600 dark:text-amber-400">
                        Untrusted instruction tokens stripped during extraction
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ENTITY RESOLUTION & CONTRADICTIONS */}
      {activeTab === 'resolution' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Entity Resolution Queue */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Entity Resolution Confirmation Queue
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Similar entity names are never merged silently. Review match signals and confirm whether records refer to the same business entity.
              </p>
            </div>

            {pendingCandidates.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto mb-1.5" />
                No pending duplicate entity candidates at the {Math.round(similarityThreshold * 100)}% threshold.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingCandidates.map((cand) => (
                  <div
                    key={cand.id}
                    className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] uppercase font-medium text-amber-700 dark:text-amber-300">
                        {cand.entityType.replace(/_/g, ' ')}
                      </span>
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                        {Math.round(cand.similarityScore * 100)}% similarity
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white">
                      <span className="truncate">{cand.primaryEntityName}</span>
                      <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                      <span className="truncate">{cand.candidateEntityName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Signals: {cand.matchSignals.join(' · ')}
                    </div>
                    {canOperate && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={resolvingId === cand.id}
                          onClick={() => handleResolveCandidate(cand.id, 'MERGE')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Confirm Merge
                        </button>
                        <button
                          type="button"
                          disabled={resolvingId === cand.id}
                          onClick={() => handleResolveCandidate(cand.id, 'REJECT')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          Keep Distinct
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {resolvedCandidates.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-xs font-medium text-slate-500">
                  Reviewed Decisions ({resolvedCandidates.length})
                </div>
                {resolvedCandidates.slice(0, 6).map((c) => (
                  <div key={c.id} className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {c.primaryEntityName} ↔ {c.candidateEntityName}
                    </span>
                    <span className="font-mono shrink-0">{c.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Contradiction Ledger */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Temporal Contradiction Ledger
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Detects conflicting statements across documents and records while preserving historical facts rather than overwriting or deleting them.
              </p>
            </div>

            {contradictionGroups.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto mb-1.5" />
                No active contradictory facts detected.
              </div>
            ) : (
              <div className="space-y-3">
                {contradictionGroups.map((group) => (
                  <div
                    key={group.key}
                    className="p-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/40 dark:bg-red-950/20 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {group.entityLabel} · <span className="font-mono">{group.attributeKey}</span>
                      </span>
                      <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
                        {group.items.length} conflicting statements
                      </span>
                    </div>
                    <div className="space-y-2">
                      {group.items.map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {item.factValue}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              Source: {item.evidenceSource} · Effective {item.validFrom}
                            </div>
                          </div>
                          {canOperate && (
                            <button
                              type="button"
                              disabled={resolvingId === item.id}
                              onClick={() => handleResolveContradiction(item.id)}
                              className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-medium shrink-0 cursor-pointer"
                            >
                              Accept & Supersede Others
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: AI KNOWLEDGE ASSISTANT */}
      {activeTab === 'assistant' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                AI Knowledge Assistant
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Ask natural-language questions over connected entities, paths, documents, and decisions. Strictly grounded in verified graph evidence.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {quickQuestions.map((qq) => (
                <button
                  key={qq}
                  type="button"
                  onClick={() => handleAskAssistant(qq)}
                  className="text-left px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  {qq}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAskAssistant();
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about connected suppliers, products, customers, processes, documents, or decisions..."
                className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
              >
                {asking ? 'Querying...' : 'Query Graph'}
              </button>
            </form>

            {assistantAnswer && (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Model: {assistantAnswer.modelUsed}</span>
                  <span>
                    {assistantAnswer.hasEvidence ? 'Grounded in Knowledge Graph' : 'No matching graph facts'}
                  </span>
                </div>
                <div className="text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {assistantAnswer.answer}
                </div>

                {assistantAnswer.uncertaintyOrGaps && (
                  <div className="text-xs text-slate-500 border-t border-slate-200 dark:border-slate-800 pt-2">
                    Coverage note: {assistantAnswer.uncertaintyOrGaps}
                  </div>
                )}

                {assistantAnswer.conflictingFacts.length > 0 && (
                  <div className="p-2.5 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-200 space-y-1">
                    <div className="font-semibold">Conflicting Facts Found:</div>
                    {assistantAnswer.conflictingFacts.map((cf, i) => (
                      <div key={i}>
                        {cf.entityLabel}.{cf.attributeKey} = {cf.factValue} ({cf.evidenceSource})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Cited Paths & Evidence
            </h3>
            {!assistantAnswer ? (
              <p className="text-xs text-slate-500">
                Submit a query to inspect the traversed graph paths, cited entities, and evidence sources.
              </p>
            ) : (
              <div className="space-y-4 text-xs">
                {assistantAnswer.citedEntities.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-medium text-slate-600 dark:text-slate-300">
                      Cited Entities (click to inspect)
                    </div>
                    {assistantAnswer.citedEntities.map((ce) => (
                      <button
                        key={ce.id}
                        type="button"
                        onClick={() => {
                          setSelectedEntityId(ce.id);
                          setActiveTab('explorer');
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
                      >
                        <span className="font-medium text-slate-900 dark:text-white truncate">
                          {ce.name}
                        </span>
                        <span className="text-[11px] text-slate-500">{ce.type}</span>
                      </button>
                    ))}
                  </div>
                )}

                {assistantAnswer.citedPaths.length > 0 && (
                  <div className="space-y-1">
                    <div className="font-medium text-slate-600 dark:text-slate-300">
                      Traversed Graph Paths
                    </div>
                    {assistantAnswer.citedPaths.map((p, idx) => (
                      <div key={idx} className="p-2 rounded bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {p}
                      </div>
                    ))}
                  </div>
                )}

                {assistantAnswer.citedEvidence.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-medium text-slate-600 dark:text-slate-300">
                      Evidence Sources
                    </div>
                    {assistantAnswer.citedEvidence.map((ev) => (
                      <div key={ev.id} className="p-2 rounded border border-slate-100 dark:border-slate-800 text-[11px] space-y-0.5">
                        <div className="font-medium text-slate-800 dark:text-slate-100">
                          {ev.title} ({ev.sourceType})
                        </div>
                        <div className="text-slate-500">{ev.excerpt}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
