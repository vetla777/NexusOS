import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  GitBranch,
  History,
  Info,
  Layers,
  Loader2,
  Network,
  Plus,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import { makeId, saveWorkspaceDocument, writeAuditLog } from '../lib/workspaceService';
import { apiPost } from '../lib/apiClient';
import {
  analyzeDependencyImpact,
  buildBusinessDigitalTwin,
  queryDigitalTwinDeterministic,
  type TwinEntityType,
  type TwinNode,
} from '../lib/digitalTwinEngine';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenKnowledgeGraph?: (entityHint?: string) => void;
  onOpenDecisionMemory?: () => void;
}

interface TwinExploreApiResponse {
  answer: string;
  keyDependencyPaths: string[];
  supportingReferences: Array<{ type: string; id: string; summary: string }>;
  uncertaintyAndCaveats: string[];
  matchedNodeIds: string[];
  matchedEdgeIds: string[];
  aiUsed: boolean;
  aiError?: string;
}

type TwinTab = 'graph' | 'dependencies' | 'temporal' | 'explore';

const ALL_TYPES: TwinEntityType[] = [
  'Supplier',
  'PurchaseOrder',
  'Inventory',
  'Product',
  'Sale',
  'Customer',
  'Expense',
  'Location',
  'Process',
  'Employee',
];

const TYPE_COLORS: Record<TwinEntityType, string> = {
  Supplier: '#D97706',
  PurchaseOrder: '#EA580C',
  Inventory: '#0284C7',
  Product: '#4F46E5',
  Sale: '#0D9488',
  Customer: '#059669',
  Expense: '#DC2626',
  Location: '#475569',
  Process: '#7C3AED',
  Employee: '#9333EA',
};

const QUICK_TWIN_PROMPTS = [
  'Show products dependent on this supplier.',
  'Which customers purchase these products?',
  'What business areas may be affected by a delay in this purchase order?',
  'Show the relationship between inventory shortages and recorded lost sales.',
];

function fmtMoney(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${currency} ${n.toLocaleString()}`;
  }
}

export function BusinessDigitalTwinPage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenKnowledgeGraph,
  onOpenDecisionMemory,
}: Props) {
  const canOperate = role !== 'VIEWER';
  const currency = dataset.profile?.currency || workspace.currency || 'USD';

  const graph = useMemo(() => buildBusinessDigitalTwin(dataset), [dataset]);

  const [activeTab, setActiveTab] = useState<TwinTab>('graph');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [hiddenTypes, setHiddenTypes] = useState<TwinEntityType[]>([]);
  const [riskOnly, setRiskOnly] = useState(false);
  const [focusSubgraphOnly, setFocusSubgraphOnly] = useState(false);
  const [zoom, setZoom] = useState(1);

  // Add verified dependency drawer
  const [addingEdge, setAddingEdge] = useState(false);
  const [sourceType, setSourceType] = useState<TwinEntityType>('Supplier');
  const [sourceLabel, setSourceLabel] = useState('');
  const [targetType, setTargetType] = useState<TwinEntityType>('Inventory');
  const [targetLabel, setTargetLabel] = useState('');
  const [relationshipType, setRelationshipType] = useState('SUPPLIES');
  const [evidence, setEvidence] = useState('');
  const [savingEdge, setSavingEdge] = useState(false);

  // Temporal event filter
  const [timelineFilter, setTimelineFilter] = useState<string>('ALL');

  // AI Digital Twin Explorer
  const [exploreQuestion, setExploreQuestion] = useState(QUICK_TWIN_PROMPTS[0]);
  const [exploring, setExploring] = useState(false);
  const [exploreError, setExploreError] = useState<string | null>(null);
  const [exploreResult, setExploreResult] = useState<TwinExploreApiResponse | null>(null);

  const selectedNode: TwinNode | null = useMemo(() => {
    if (selectedNodeId) {
      const found = graph.nodes.find((n) => n.id === selectedNodeId);
      if (found) return found;
    }
    return (
      graph.nodes.find((n) => n.riskStatus === 'CRITICAL') ||
      graph.nodes[0] ||
      null
    );
  }, [graph.nodes, selectedNodeId]);

  const selectedImpact = useMemo(
    () => (selectedNode ? analyzeDependencyImpact(graph, selectedNode.id) : null),
    [graph, selectedNode],
  );

  // Compute filtered & active subgraph visibility
  const visibleNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeImpactIds = new Set<string>();
    if (focusSubgraphOnly && selectedImpact) {
      activeImpactIds.add(selectedImpact.focusNode.id);
      selectedImpact.upstreamNodes.forEach((n) => activeImpactIds.add(n.id));
      selectedImpact.downstreamNodes.forEach((n) => activeImpactIds.add(n.id));
    }

    return graph.nodes.filter((n) => {
      if (hiddenTypes.includes(n.type)) return false;
      if (riskOnly && n.riskStatus === 'HEALTHY') return false;
      if (q && !n.label.toLowerCase().includes(q) && !n.type.toLowerCase().includes(q)) return false;
      if (focusSubgraphOnly && selectedImpact && !activeImpactIds.has(n.id)) return false;
      return true;
    });
  }, [graph.nodes, hiddenTypes, riskOnly, searchQuery, focusSubgraphOnly, selectedImpact]);

  const visibleNodeIdSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);
  const visibleEdges = useMemo(
    () => graph.edges.filter((e) => visibleNodeIdSet.has(e.sourceId) && visibleNodeIdSet.has(e.targetId)),
    [graph.edges, visibleNodeIdSet],
  );

  const svgHeight = useMemo(() => {
    const maxY = visibleNodes.reduce((m, n) => Math.max(m, n.y), 320);
    return Math.max(440, maxY + 80);
  }, [visibleNodes]);

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return graph.edges.filter(
      (e) => e.sourceId === selectedNode.id || e.targetId === selectedNode.id,
    );
  }, [graph.edges, selectedNode]);

  const toggleTypeFilter = (t: TwinEntityType) => {
    setHiddenTypes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  };

  const handleAddEdge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate || !sourceLabel.trim() || !targetLabel.trim() || !evidence.trim()) return;
    setSavingEdge(true);
    try {
      const id = makeId('rel');
      await saveWorkspaceDocument(workspace, 'businessRelationships', id, {
        sourceType,
        sourceLabel: sourceLabel.trim(),
        targetType,
        targetLabel: targetLabel.trim(),
        relationshipType: relationshipType.trim().toUpperCase().replace(/\s+/g, '_'),
        evidence: evidence.trim(),
        strength: 0.78,
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'DIGITAL_TWIN_EDGE_ADDED',
        id,
        `Linked ${sourceLabel.trim()} -> ${targetLabel.trim()} (${relationshipType})`,
      );
      setSourceLabel('');
      setTargetLabel('');
      setEvidence('');
      setAddingEdge(false);
      await onRefresh();
    } finally {
      setSavingEdge(false);
    }
  };

  const handleRunExploration = async (questionOverride?: string) => {
    const q = (questionOverride ?? exploreQuestion).trim();
    if (!q) return;
    if (questionOverride) setExploreQuestion(questionOverride);
    setExploring(true);
    setExploreError(null);
    try {
      const res = await apiPost<TwinExploreApiResponse>('/api/twin/explore', {
        workspaceId: workspace.id,
        question: q,
        focusNodeId: selectedNode?.id,
        dataset,
      });
      setExploreResult(res);
      setHighlightedNodeIds(res.matchedNodeIds || []);
    } catch (err) {
      // Fall back transparently to deterministic graph query if API fails
      const local = queryDigitalTwinDeterministic(dataset, q, selectedNode?.id);
      setExploreResult({
        answer:
          local.directFacts.length > 0
            ? local.directFacts.join(' ')
            : 'No direct entity matches found for that question in the current workspace records.',
        keyDependencyPaths: local.dependencyChains,
        supportingReferences: local.supportingReferences,
        uncertaintyAndCaveats: [
          ...(local.correlationsAndCaveats || []),
          `AI exploration error fallback (${err instanceof Error ? err.message : 'unavailable'}); showing deterministic graph results only.`,
        ],
        matchedNodeIds: local.matchedNodeIds,
        matchedEdgeIds: local.matchedEdgeIds,
        aiUsed: false,
        aiError: err instanceof Error ? err.message : 'Exploration failed',
      });
      setHighlightedNodeIds(local.matchedNodeIds);
      setExploreError(err instanceof Error ? err.message : 'AI explanation fallback active.');
    } finally {
      setExploring(false);
    }
  };

  const filteredTimelineEvents = useMemo(() => {
    if (timelineFilter === 'ALL') return graph.temporal.timelineEvents;
    return graph.temporal.timelineEvents.filter((ev) => ev.category === timelineFilter);
  }, [graph.temporal.timelineEvents, timelineFilter]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Business Digital Twin
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Live multi-domain knowledge graph connecting Suppliers, Purchase Orders, Inventory, Products, Sales, Customers, Expenses, Locations, Processes, and Employees.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenDecisionMemory && (
            <button
              type="button"
              onClick={onOpenDecisionMemory}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Decision Memory ({(dataset.businessDecisions || []).length})
            </button>
          )}
          {canOperate && (
            <button
              type="button"
              onClick={() => setAddingEdge((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Verified Dependency
            </button>
          )}
        </div>
      </div>

      {/* Twin Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Twin Entities</div>
          <div className="text-xl font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
            {graph.summary.totalNodes}
          </div>
          <div className="text-[11px] text-slate-400">Across {ALL_TYPES.filter((t) => graph.entityTypeCounts[t] > 0).length} active domains</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Recorded Links</div>
          <div className="text-xl font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
            {graph.summary.totalEdges}
          </div>
          <div className="text-[11px] text-slate-400">
            {graph.summary.structuralEdges} structural · {graph.summary.correlationEdges} correlation
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Critical Nodes</div>
          <div className="text-xl font-semibold text-red-600 dark:text-red-400 mt-0.5 tabular-nums">
            {graph.summary.criticalNodesCount}
          </div>
          <div className="text-[11px] text-slate-400">{graph.summary.watchNodesCount} watch items</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Tracked Periods</div>
          <div className="text-xl font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
            {graph.temporal.periodsAvailable.length}
          </div>
          <div className="text-[11px] text-slate-400">
            {graph.temporal.periodsAvailable.length > 0
              ? `${graph.temporal.periodsAvailable[0]} → ${graph.temporal.periodsAvailable[graph.temporal.periodsAvailable.length - 1]}`
              : 'No dated months'}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 col-span-2 md:col-span-1">
          <div className="text-[11px] text-slate-500">Temporal Events</div>
          <div className="text-xl font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
            {graph.temporal.timelineEvents.length}
          </div>
          <div className="text-[11px] text-slate-400">
            {graph.temporal.newDependencies.length} new · {graph.temporal.removedDependencies.length} dormant
          </div>
        </div>
      </div>

      {/* Add Verified Dependency Form */}
      {addingEdge && (
        <form
          onSubmit={handleAddEdge}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div className="space-y-1">
            <label className="text-xs font-medium">Source Type</label>
            <select
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value as TwinEntityType)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Source Entity</label>
            <input
              type="text"
              required
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              placeholder="e.g. Nordic Alloys"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Target Type</label>
            <select
              value={targetType}
              onChange={(e) => setTargetType(e.target.value as TwinEntityType)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Target Entity</label>
            <input
              type="text"
              required
              value={targetLabel}
              onChange={(e) => setTargetLabel(e.target.value)}
              placeholder="e.g. High-Pressure Flow Valve V400"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Evidence Basis</label>
            <input
              type="text"
              required
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              placeholder="Source record reference..."
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={relationshipType}
              onChange={(e) => setRelationshipType(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              aria-label="Relationship type"
            />
            <button
              type="submit"
              disabled={savingEdge}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer shrink-0 disabled:opacity-50"
            >
              {savingEdge ? 'Saving...' : 'Link'}
            </button>
          </div>
        </form>
      )}

      {/* Navigation Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'graph' as const, label: 'Interactive Graph & Inspector', icon: Network },
          { id: 'dependencies' as const, label: 'Dependency & Impact Map', icon: GitBranch },
          { id: 'temporal' as const, label: 'Temporal Intelligence & Timeline', icon: History },
          { id: 'explore' as const, label: 'AI Twin Exploration', icon: Sparkles },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                active
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: INTERACTIVE GRAPH & INSPECTOR */}
      {activeTab === 'graph' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            {/* Controls & Filters */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter entities by name or domain..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFocusSubgraphOnly((v) => !v)}
                  className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border cursor-pointer ${
                    focusSubgraphOnly
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {focusSubgraphOnly ? 'Showing Selected Chain' : 'Isolate Selected Chain'}
                </button>
                <button
                  type="button"
                  onClick={() => setRiskOnly((v) => !v)}
                  className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg border cursor-pointer ${
                    riskOnly
                      ? 'bg-red-50 dark:bg-red-950/50 border-red-400 text-red-700 dark:text-red-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  At-Risk Only
                </button>
                {highlightedNodeIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHighlightedNodeIds([])}
                    className="px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 cursor-pointer"
                  >
                    Clear AI Highlight ({highlightedNodeIds.length})
                  </button>
                )}
                <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.15).toFixed(2)))}
                    className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1.5 text-[11px] text-slate-500 tabular-nums">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(1.4, +(z + 0.15).toFixed(2)))}
                    className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Domain Filter Strip */}
            <div className="flex flex-wrap items-center gap-1.5">
              {ALL_TYPES.map((type) => {
                const count = graph.entityTypeCounts[type] || 0;
                if (count === 0) return null;
                const hidden = hiddenTypes.includes(type);
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleTypeFilter(type)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] rounded-md border cursor-pointer transition-opacity ${
                      hidden
                        ? 'opacity-40 border-slate-200 dark:border-slate-800 text-slate-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-950/60'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: TYPE_COLORS[type] }}
                    />
                    <span>{type}</span>
                    <span className="text-[10px] text-slate-400">({count})</span>
                  </button>
                );
              })}
            </div>

            {visibleNodes.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                No matching Digital Twin entities found. Import workspace data or reset your filters.
              </div>
            ) : (
              <div className="overflow-auto border border-slate-100 dark:border-slate-800 rounded-lg bg-slate-50 dark:bg-slate-950/70 max-h-[560px]">
                <svg
                  viewBox={`0 0 1180 ${svgHeight}`}
                  style={{ width: `${Math.round(1080 * zoom)}px`, height: `${Math.round(svgHeight * zoom)}px` }}
                  className="block"
                >
                  <defs>
                    <marker
                      id="twin-arrow"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
                    </marker>
                    <marker
                      id="twin-arrow-active"
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#4F46E5" />
                    </marker>
                  </defs>

                  {/* Tier headers */}
                  {[
                    { x: 105, label: 'Suppliers · Locations · Staff' },
                    { x: 295, label: 'Purchase Orders · Processes' },
                    { x: 485, label: 'Inventory · Cost Centers' },
                    { x: 675, label: 'Products' },
                    { x: 865, label: 'Sales Streams' },
                    { x: 1055, label: 'Customers' },
                  ].map((col) => (
                    <text
                      key={col.label}
                      x={col.x}
                      y={24}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="600"
                      fill="#64748B"
                    >
                      {col.label}
                    </text>
                  ))}

                  {/* Edges */}
                  {visibleEdges.map((edge) => {
                    const src = visibleNodes.find((n) => n.id === edge.sourceId);
                    const tgt = visibleNodes.find((n) => n.id === edge.targetId);
                    if (!src || !tgt) return null;
                    const active =
                      selectedNode &&
                      (selectedNode.id === src.id || selectedNode.id === tgt.id);
                    const aiHighlighted =
                      highlightedNodeIds.includes(src.id) && highlightedNodeIds.includes(tgt.id);
                    const isCorr = edge.linkBasis === 'CORRELATION_HYPOTHESIS';
                    const x1 = src.x + 80;
                    const y1 = src.y;
                    const x2 = tgt.x - 80;
                    const y2 = tgt.y;
                    const midX = (x1 + x2) / 2;
                    return (
                      <g key={edge.id}>
                        <path
                          d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                          fill="none"
                          stroke={aiHighlighted ? '#F59E0B' : active ? '#4F46E5' : '#94A3B8'}
                          strokeWidth={aiHighlighted || active ? 2.2 : 1.2}
                          strokeOpacity={aiHighlighted || active ? 0.95 : 0.4}
                          strokeDasharray={isCorr ? '5,4' : undefined}
                          markerEnd={active ? 'url(#twin-arrow-active)' : 'url(#twin-arrow)'}
                        />
                      </g>
                    );
                  })}

                  {/* Nodes */}
                  {visibleNodes.map((node) => {
                    const isSelected = selectedNode?.id === node.id;
                    const isHighlighted = highlightedNodeIds.includes(node.id);
                    const color = TYPE_COLORS[node.type];
                    const strokeColor = isSelected
                      ? '#4F46E5'
                      : isHighlighted
                        ? '#F59E0B'
                        : node.riskStatus === 'CRITICAL'
                          ? '#EF4444'
                          : node.riskStatus === 'WATCH'
                            ? '#F59E0B'
                            : color;
                    const primaryMetric = node.metrics[0]
                      ? `${node.metrics[0].label}: ${node.metrics[0].value}`
                      : `${node.sourceRecords.length} record(s)`;

                    return (
                      <g
                        key={node.id}
                        onClick={() => setSelectedNodeId(node.id)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={node.x - 82}
                          y={node.y - 28}
                          width={164}
                          height={56}
                          rx={9}
                          fill={isSelected ? '#1E293B' : '#FFFFFF'}
                          stroke={strokeColor}
                          strokeWidth={isSelected || isHighlighted ? 2.5 : 1.5}
                        />
                        {node.riskStatus !== 'HEALTHY' && (
                          <circle
                            cx={node.x + 70}
                            cy={node.y - 16}
                            r={4}
                            fill={node.riskStatus === 'CRITICAL' ? '#EF4444' : '#F59E0B'}
                          />
                        )}
                        <text
                          x={node.x - 72}
                          y={node.y - 11}
                          fontSize="9"
                          fontWeight="700"
                          fill={isSelected ? '#A5B4FC' : color}
                        >
                          {node.type.toUpperCase()}
                        </text>
                        <text
                          x={node.x - 72}
                          y={node.y + 4}
                          fontSize="11"
                          fontWeight="600"
                          fill={isSelected ? '#FFFFFF' : '#0F172A'}
                        >
                          {node.label.length > 21 ? `${node.label.slice(0, 19)}..` : node.label}
                        </text>
                        <text
                          x={node.x - 72}
                          y={node.y + 19}
                          fontSize="9.5"
                          fill={isSelected ? '#CBD5E1' : '#64748B'}
                        >
                          {primaryMetric.length > 25 ? `${primaryMetric.slice(0, 23)}..` : primaryMetric}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}

            {/* Legend */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 border-t-2 border-indigo-500 inline-block" /> Structural record link
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-5 border-t-2 border-dashed border-slate-500 inline-block" /> Observed correlation (non-causal)
                </span>
              </div>
              <span>Click any node to explore metrics, dependencies & source history.</span>
            </div>
          </div>

          {/* Right Panel: Entity Detail & Relationship Explorer */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-indigo-600" />
                <h2 className="font-display text-base font-semibold">Entity Detail Inspector</h2>
              </div>
              {selectedNode && (
                <div className="flex items-center gap-3">
                  {onOpenKnowledgeGraph && (
                    <button
                      type="button"
                      onClick={() => onOpenKnowledgeGraph(selectedNode.label)}
                      className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 hover:underline cursor-pointer"
                    >
                      Knowledge Graph
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab('dependencies')}
                    className="text-[11px] font-medium text-indigo-600 hover:underline cursor-pointer"
                  >
                    Trace Impact →
                  </button>
                </div>
              )}
            </div>

            {selectedNode ? (
              <div className="space-y-4 max-h-[600px] overflow-y-auto pr-1">
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
                      {selectedNode.type}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                        selectedNode.riskStatus === 'CRITICAL'
                          ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                          : selectedNode.riskStatus === 'WATCH'
                            ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      }`}
                    >
                      {selectedNode.riskStatus}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {selectedNode.label}
                  </div>
                  {selectedNode.riskReason && (
                    <div className="text-xs text-red-600 dark:text-red-400">
                      {selectedNode.riskReason}
                    </div>
                  )}
                </div>

                {/* Associated Business Metrics */}
                {selectedNode.metrics.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {selectedNode.metrics.map((m) => (
                      <div
                        key={m.label}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800"
                      >
                        <div className="text-[10px] text-slate-500">{m.label}</div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white mt-0.5">
                          {m.value}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Downstream Impact Summary */}
                {selectedImpact && (
                  <div className="p-3 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/60 text-xs space-y-1">
                    <div className="font-semibold text-indigo-900 dark:text-indigo-200">
                      Multi-Hop Blast Radius
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">
                      {selectedImpact.upstreamNodes.length} upstream · {selectedImpact.downstreamNodes.length} downstream entities
                      {selectedImpact.affectedSummary.exposedMonthlyOrTotalRevenue > 0
                        ? ` · ${fmtMoney(selectedImpact.affectedSummary.exposedMonthlyOrTotalRevenue, currency)} linked revenue`
                        : ''}
                    </div>
                  </div>
                )}

                {/* Connected Edges */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Connected Relationships ({connectedEdges.length})
                  </div>
                  {connectedEdges.length === 0 ? (
                    <p className="text-xs text-slate-500">No recorded edges attached.</p>
                  ) : (
                    connectedEdges.map((edge) => {
                      const isOutgoing = edge.sourceId === selectedNode.id;
                      const otherId = isOutgoing ? edge.targetId : edge.sourceId;
                      return (
                        <div
                          key={edge.id}
                          onClick={() => setSelectedNodeId(otherId)}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-indigo-400 cursor-pointer space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-900 dark:text-white">
                              {isOutgoing ? `→ ${edge.targetLabel}` : `← ${edge.sourceLabel}`}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                edge.linkBasis === 'STRUCTURAL_RECORD'
                                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {edge.linkBasis === 'STRUCTURAL_RECORD' ? 'STRUCTURAL' : 'CORRELATION'}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                            {edge.relationshipType}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                            {edge.evidence}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Source Records */}
                {selectedNode.sourceRecords.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Source Workspace Records ({selectedNode.sourceRecords.length})
                    </div>
                    <div className="space-y-1">
                      {selectedNode.sourceRecords.slice(0, 6).map((rec) => (
                        <div
                          key={rec.recordId}
                          className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800"
                        >
                          <span className="truncate pr-2 text-slate-700 dark:text-slate-300">
                            {rec.label}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">
                            {rec.recordId}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Entity Historical Changes */}
                {selectedNode.historicalChanges.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Historical Activity ({selectedNode.historicalChanges.length})
                    </div>
                    <div className="space-y-1">
                      {selectedNode.historicalChanges
                        .slice()
                        .sort((a, b) => b.date.localeCompare(a.date))
                        .slice(0, 5)
                        .map((h, i) => (
                          <div
                            key={`${h.date}_${i}`}
                            className="text-[11px] p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800"
                          >
                            <span className="font-mono text-[10px] text-slate-400 mr-2">{h.date}</span>
                            <span className="text-slate-700 dark:text-slate-300">{h.event}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-slate-500 border-t border-slate-200 dark:border-slate-800 pt-2.5">
                  Correlation metrics or co-occurring cost spikes do not establish proven causation unless supported by explicit operational source records.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Select an entity node in the graph.</p>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DEPENDENCY & IMPACT MAP */}
      {activeTab === 'dependencies' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold">
                  End-to-End Dependency & Ripple Impact Tracer
                </h2>
                <p className="text-xs text-slate-500">
                  Trace upstream origins and downstream exposure chains (e.g. Supplier → Purchase Order → Inventory → Product → Sales → Customer).
                </p>
              </div>

              <select
                value={selectedNode?.id || ''}
                onChange={(e) => setSelectedNodeId(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 max-w-xs"
              >
                {graph.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    [{n.type}] {n.label} ({n.riskStatus})
                  </option>
                ))}
              </select>
            </div>

            {selectedImpact && (
              <>
                {/* Blast Radius Summary */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Downstream Entities</div>
                    <div className="text-lg font-semibold mt-0.5 tabular-nums">
                      {selectedImpact.affectedSummary.affectedEntitiesCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Affected Inventory</div>
                    <div className="text-lg font-semibold mt-0.5 tabular-nums">
                      {selectedImpact.affectedSummary.affectedInventoryCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Affected Products</div>
                    <div className="text-lg font-semibold mt-0.5 tabular-nums">
                      {selectedImpact.affectedSummary.affectedProductsCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Affected Customers</div>
                    <div className="text-lg font-semibold mt-0.5 tabular-nums">
                      {selectedImpact.affectedSummary.affectedCustomersCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500">Exposed Sales Value</div>
                    <div className="text-lg font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5 tabular-nums">
                      {fmtMoney(selectedImpact.affectedSummary.exposedMonthlyOrTotalRevenue, currency)}
                    </div>
                  </div>
                </div>

                {/* Upstream vs Downstream Chains */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <Layers className="w-4 h-4 text-amber-600" />
                      Upstream Supply & Process Dependencies ({selectedImpact.upstreamChains.length})
                    </div>
                    {selectedImpact.upstreamChains.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        This entity sits at the root upstream tier in current workspace records.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {selectedImpact.upstreamChains.map((chain, idx) => (
                          <div
                            key={idx}
                            className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              {chain.nodeLabels.map((lbl, i) => (
                                <span key={`${lbl}_${i}`} className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedNodeId(chain.nodeIds[i])}
                                    className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-medium hover:border-indigo-500 cursor-pointer"
                                  >
                                    <span className="text-[10px] text-slate-400 mr-1">
                                      {chain.nodeTypes[i]}
                                    </span>
                                    {lbl}
                                  </button>
                                  {i < chain.nodeLabels.length - 1 && (
                                    <ArrowRight className="w-3 h-3 text-slate-400" />
                                  )}
                                </span>
                              ))}
                            </div>
                            {chain.containsCorrelationHypothesis && (
                              <div className="text-[11px] text-amber-600 dark:text-amber-400">
                                Includes non-causal correlation/hypothesis link.
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <Activity className="w-4 h-4 text-indigo-600" />
                      Downstream Impact Cascade ({selectedImpact.downstreamChains.length})
                    </div>
                    {selectedImpact.downstreamChains.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No downstream dependent entities recorded beyond this node.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {selectedImpact.downstreamChains.map((chain, idx) => (
                          <div
                            key={idx}
                            className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              {chain.nodeLabels.map((lbl, i) => (
                                <span key={`${lbl}_${i}`} className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedNodeId(chain.nodeIds[i])}
                                    className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-medium hover:border-indigo-500 cursor-pointer"
                                  >
                                    <span className="text-[10px] text-slate-400 mr-1">
                                      {chain.nodeTypes[i]}
                                    </span>
                                    {lbl}
                                  </button>
                                  {i < chain.nodeLabels.length - 1 && (
                                    <ArrowRight className="w-3 h-3 text-slate-400" />
                                  )}
                                </span>
                              ))}
                            </div>
                            {chain.containsCorrelationHypothesis && (
                              <div className="text-[11px] text-amber-600 dark:text-amber-400">
                                Contains correlation hypothesis — verify operationally before assuming strict causation.
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: TEMPORAL INTELLIGENCE & TIMELINE */}
      {activeTab === 'temporal' && (
        <div className="space-y-6">
          {/* Previous vs Current Business State */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold">Previous Recorded State</h2>
                <span className="text-xs font-mono text-slate-500">
                  {graph.temporal.previousState?.periodLabel || 'Unavailable'}
                </span>
              </div>
              {graph.temporal.previousState ? (
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Revenue</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {fmtMoney(graph.temporal.previousState.revenue, currency)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Operating Expenses</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {fmtMoney(graph.temporal.previousState.expenses, currency)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Operating Profit</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {fmtMoney(graph.temporal.previousState.operatingProfit, currency)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Active Products / Customers</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {graph.temporal.previousState.activeProductsCount} SKUs ·{' '}
                      {graph.temporal.previousState.activeCustomersCount} Customers
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Requires at least 2 dated months of workspace records for period-over-period comparison.
                </p>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold">Current Business State</h2>
                <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                  {graph.temporal.currentState?.periodLabel || 'Current'}
                </span>
              </div>
              {graph.temporal.currentState ? (
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Revenue</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {fmtMoney(graph.temporal.currentState.revenue, currency)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Operating Expenses</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {fmtMoney(graph.temporal.currentState.expenses, currency)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Operating Profit</div>
                    <div
                      className={`font-semibold text-sm mt-0.5 ${
                        graph.temporal.currentState.operatingProfit < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {fmtMoney(graph.temporal.currentState.operatingProfit, currency)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950">
                    <div className="text-slate-500">Active Products / Customers</div>
                    <div className="font-semibold text-sm mt-0.5">
                      {graph.temporal.currentState.activeProductsCount} SKUs ·{' '}
                      {graph.temporal.currentState.activeCustomersCount} Customers
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">No dated operational transactions recorded yet.</p>
              )}
            </div>
          </div>

          {/* Major Recorded Changes & New / Removed Dependencies */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold">Major Recorded Changes</h3>
              <div className="space-y-2">
                {graph.temporal.majorChanges.map((ch, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                      {ch.direction === 'UP' ? (
                        <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                      ) : ch.direction === 'DOWN' ? (
                        <TrendingDown className="w-3.5 h-3.5 text-red-600" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                      )}
                      {ch.title}
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{ch.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold">
                New Dependencies ({graph.temporal.newDependencies.length})
              </h3>
              {graph.temporal.newDependencies.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No newly emerging dependencies detected in the latest period.
                </p>
              ) : (
                <div className="space-y-2">
                  {graph.temporal.newDependencies.map((d) => (
                    <div
                      key={d.key}
                      className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs space-y-0.5"
                    >
                      <div className="font-medium text-slate-900 dark:text-white">
                        {d.sourceLabel} → {d.targetLabel}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">{d.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold">
                Removed / Dormant Dependencies ({graph.temporal.removedDependencies.length})
              </h3>
              {graph.temporal.removedDependencies.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No prior dependencies went dormant in the latest period.
                </p>
              ) : (
                <div className="space-y-2">
                  {graph.temporal.removedDependencies.map((d) => (
                    <div
                      key={d.key}
                      className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 text-xs space-y-0.5"
                    >
                      <div className="font-medium text-slate-900 dark:text-white">
                        {d.sourceLabel} → {d.targetLabel}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">{d.detail}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Historical Business Events Timeline */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-600" />
                <h3 className="font-display text-base font-semibold">Historical Business Events Timeline</h3>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {['ALL', 'SUPPLY_CHAIN', 'INVENTORY', 'EXPENSE', 'REVENUE', 'PROCESS', 'GOVERNANCE'].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setTimelineFilter(cat)}
                    className={`px-2.5 py-1 text-[11px] rounded-md border cursor-pointer ${
                      timelineFilter === cat
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {cat.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {filteredTimelineEvents.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No timeline events recorded under this category.
              </p>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {filteredTimelineEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-slate-400">{ev.date}</span>
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                            ev.severity === 'CRITICAL'
                              ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                              : ev.severity === 'WARNING'
                                ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {ev.category}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {ev.title}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{ev.detail}</p>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">{ev.sourceRef}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: AI TWIN EXPLORATION */}
      {activeTab === 'explore' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              <h2 className="font-display text-base font-semibold">AI Digital Twin Explorer</h2>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleRunExploration();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={exploreQuestion}
                onChange={(e) => setExploreQuestion(e.target.value)}
                placeholder="Ask about supplier dependencies, PO delays, customer links, or stock shortages..."
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
              <button
                type="submit"
                disabled={exploring || !exploreQuestion.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
              >
                {exploring ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Exploring...
                  </>
                ) : (
                  'Query Twin'
                )}
              </button>
            </form>

            {/* Example Questions */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_TWIN_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleRunExploration(q)}
                  className="text-[11px] px-2.5 py-1 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-400 cursor-pointer text-left"
                >
                  {q}
                </button>
              ))}
            </div>

            {exploreError && (
              <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200">
                {exploreError}
              </div>
            )}

            {exploreResult && (
              <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
                      {exploreResult.aiUsed ? 'Grounded Gemini + Graph Synthesis' : 'Deterministic Graph Analysis'}
                    </span>
                    {exploreResult.matchedNodeIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setHighlightedNodeIds(exploreResult.matchedNodeIds);
                          setSelectedNodeId(exploreResult.matchedNodeIds[0]);
                          setActiveTab('graph');
                        }}
                        className="text-[11px] font-medium text-indigo-600 hover:underline cursor-pointer"
                      >
                        Highlight {exploreResult.matchedNodeIds.length} Nodes on Graph →
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {exploreResult.answer}
                  </p>
                </div>

                {exploreResult.keyDependencyPaths.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold">Dependency Paths Identified</div>
                    <div className="space-y-1.5">
                      {exploreResult.keyDependencyPaths.map((p, i) => (
                        <div
                          key={i}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300"
                        >
                          {p}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {exploreResult.uncertaintyAndCaveats.length > 0 && (
                  <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 space-y-1 text-xs">
                    <div className="font-semibold text-amber-800 dark:text-amber-300">
                      Uncertainty, Assumptions & Non-Causal Caveats
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 text-amber-900 dark:text-amber-200">
                      {exploreResult.uncertaintyAndCaveats.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Supporting References Panel */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">Supporting Source References</h3>
            {exploreResult && exploreResult.supportingReferences.length > 0 ? (
              <div className="space-y-2 max-h-[480px] overflow-y-auto pr-1">
                {exploreResult.supportingReferences.map((ref, idx) => (
                  <div
                    key={`${ref.id}_${idx}`}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase text-indigo-600 dark:text-indigo-400">
                        {ref.type}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">{ref.id}</span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">{ref.summary}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Run a Digital Twin exploration query to inspect exact supporting records, IDs, and evidence trails.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
