import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  KeyRound,
  Layers,
  Loader2,
  Pause,
  Play,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Webhook,
} from 'lucide-react';
import type {
  ConnectorAuthType,
  ConnectorCatalogEntry,
  ConnectorCategory,
  ConnectorMappingRule,
  ConnectorPreviewResult,
  ConnectorProviderId,
  ConnectorTargetEntity,
  DataConnector,
  MappingTransformType,
  UserRole,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import {
  askConnectorAiAssist,
  commitConnectorSynchronization,
  createWorkspaceConnector,
  disconnectWorkspaceConnector,
  fetchConnectorCatalog,
  previewConnectorMappingApi,
  runConnectorSyncApi,
  saveConnectorMappingConfig,
  storeConnectorVaultCredentials,
  testConnectorConnectionApi,
  updateWorkspaceConnector,
} from '../lib/connectorService';
import { emitWorkspaceEvent } from '../lib/eventBusService';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

type ConnectorTab = 'connectors' | 'catalog' | 'studio' | 'logs';

const TARGET_ENTITY_OPTIONS: Array<{ value: ConnectorTargetEntity; label: string }> = [
  { value: 'sales', label: 'Sales Transactions' },
  { value: 'expenses', label: 'Operating Expenses' },
  { value: 'products', label: 'Product Catalog' },
  { value: 'customers', label: 'Customers' },
  { value: 'suppliers', label: 'Suppliers' },
  { value: 'inventory', label: 'Inventory Balances' },
  { value: 'invoices', label: 'Invoices (AR/AP)' },
  { value: 'operationsTasks', label: 'Operational Tasks' },
];

const TRANSFORMS: MappingTransformType[] = [
  'DIRECT',
  'STRING',
  'NUMBER',
  'BOOLEAN',
  'DATE_ISO',
  'CURRENCY_UPPER',
  'UNIT_STANDARD',
  'TX_TYPE',
];

function statusTextClass(status: DataConnector['status']): string {
  if (status === 'CONNECTED') return 'text-emerald-600 dark:text-emerald-400';
  if (status === 'AUTH_ERROR' || status === 'ERROR') return 'text-red-600 dark:text-red-400';
  if (status === 'PAUSED') return 'text-amber-600 dark:text-amber-400';
  if (status === 'COMING_SOON') return 'text-slate-500 dark:text-slate-400';
  return 'text-indigo-600 dark:text-indigo-400';
}

function getExistingEntityRecords(
  dataset: WorkspaceDataset,
  targetEntity: ConnectorTargetEntity,
): Array<Record<string, unknown>> {
  const map: Record<ConnectorTargetEntity, Array<Record<string, unknown>>> = {
    sales: dataset.sales as unknown as Array<Record<string, unknown>>,
    expenses: dataset.expenses as unknown as Array<Record<string, unknown>>,
    products: dataset.products as unknown as Array<Record<string, unknown>>,
    customers: dataset.customers as unknown as Array<Record<string, unknown>>,
    suppliers: dataset.suppliers as unknown as Array<Record<string, unknown>>,
    inventory: dataset.inventory as unknown as Array<Record<string, unknown>>,
    invoices: dataset.invoices as unknown as Array<Record<string, unknown>>,
    operationsTasks: dataset.operationsTasks as unknown as Array<Record<string, unknown>>,
  };
  return map[targetEntity] || [];
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function DataConnectorPage({ workspace, user, role, dataset, onRefresh }: Props) {
  const canWrite = role !== 'VIEWER';
  const isAdmin = role === 'ADMIN' || role === 'OWNER';

  const connectors = useMemo(() => dataset.connectors || [], [dataset.connectors]);
  const mappingConfigs = useMemo(() => dataset.connectorMappings || [], [dataset.connectorMappings]);
  const syncRuns = useMemo(() => dataset.connectorSyncRuns || [], [dataset.connectorSyncRuns]);
  const webhookEvents = useMemo(
    () => dataset.connectorWebhookEvents || [],
    [dataset.connectorWebhookEvents],
  );

  const [activeTab, setActiveTab] = useState<ConnectorTab>('connectors');
  const [catalog, setCatalog] = useState<ConnectorCatalogEntry[]>([]);
  const [targetFields, setTargetFields] = useState<
    Record<string, Array<{ field: string; label: string; type: string; required: boolean }>>
  >({});
  const [catalogCategory, setCatalogCategory] = useState<'ALL' | ConnectorCategory>('ALL');

  const [selectedConnectorId, setSelectedConnectorId] = useState<string>('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Add Connector Modal / Drawer
  const [showAddForm, setShowAddForm] = useState(false);
  const [newProviderId, setNewProviderId] = useState<ConnectorProviderId>('csv');
  const [newName, setNewName] = useState('');
  const [newAuthType, setNewAuthType] = useState<ConnectorAuthType>('NONE');
  const [newTargetEntity, setNewTargetEntity] = useState<ConnectorTargetEntity>('sales');
  const [newEndpointUrl, setNewEndpointUrl] = useState('');
  const [newSheetId, setNewSheetId] = useState('');
  const [newSheetRange, setNewSheetRange] = useState('A1:Z1000');
  const [newSourceIdField, setNewSourceIdField] = useState('id');
  const [newSyncMode, setNewSyncMode] = useState<'MANUAL' | 'SCHEDULED' | 'WEBHOOK'>('MANUAL');
  const [newSyncInterval, setNewSyncInterval] = useState<number>(60);
  const [newCursorField, setNewCursorField] = useState('');

  // Vault Credential Form (never stores back to browser or Firestore)
  const [vaultConnectorId, setVaultConnectorId] = useState<string | null>(null);
  const [vaultApiKey, setVaultApiKey] = useState('');
  const [vaultApiKeyHeader, setVaultApiKeyHeader] = useState('x-api-key');
  const [vaultBearer, setVaultBearer] = useState('');
  const [vaultUsername, setVaultUsername] = useState('');
  const [vaultPassword, setVaultPassword] = useState('');
  const [vaultOAuthToken, setVaultOAuthToken] = useState('');
  const [vaultWebhookSecret, setVaultWebhookSecret] = useState('');
  const [maskedVaultMap, setMaskedVaultMap] = useState<Record<string, string>>({});

  // Mapping & Preview Studio
  const [rawFileText, setRawFileText] = useState<string>('');
  const [rawFileBase64, setRawFileBase64] = useState<string>('');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [editingRules, setEditingRules] = useState<ConnectorMappingRule[]>([]);
  const [previewResult, setPreviewResult] = useState<ConnectorPreviewResult | null>(null);
  const [aiAdvice, setAiAdvice] = useState<{
    explanation: string;
    recommendations: string[];
    caveat: string;
    recommendedEntity?: ConnectorTargetEntity;
  } | null>(null);

  useEffect(() => {
    void fetchConnectorCatalog()
      .then((res) => {
        setCatalog(res.catalog);
        setTargetFields(res.targetFields);
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load connector catalog.');
      });
  }, []);

  useEffect(() => {
    if (!selectedConnectorId && connectors.length > 0) {
      setSelectedConnectorId(connectors[0].id);
    } else if (selectedConnectorId && !connectors.some((c) => c.id === selectedConnectorId)) {
      setSelectedConnectorId(connectors[0]?.id || '');
    }
  }, [connectors, selectedConnectorId]);

  const selectedConnector = useMemo(
    () => connectors.find((c) => c.id === selectedConnectorId) || connectors[0] || null,
    [connectors, selectedConnectorId],
  );

  const selectedMappingConfig = useMemo(
    () =>
      selectedConnector
        ? mappingConfigs.find((m) => m.connectorId === selectedConnector.id)
        : undefined,
    [mappingConfigs, selectedConnector],
  );

  useEffect(() => {
    if (selectedMappingConfig) {
      setEditingRules(selectedMappingConfig.rules);
    } else {
      setEditingRules([]);
    }
    setPreviewResult(null);
    setAiAdvice(null);
  }, [selectedConnector?.id, selectedMappingConfig]);

  const metricsSummary = useMemo(() => {
    const activeCount = connectors.filter((c) => c.status === 'CONNECTED').length;
    const errorCount = connectors.filter(
      (c) => c.status === 'ERROR' || c.status === 'AUTH_ERROR',
    ).length;
    const totalSynced = connectors.reduce((s, c) => s + Number(c.totalImportedCount || 0), 0);
    return {
      totalConfigured: connectors.length,
      activeCount,
      errorCount,
      totalSynced,
    };
  }, [connectors]);

  const openNewConnectorFromCatalog = (entry: ConnectorCatalogEntry) => {
    setNewProviderId(entry.providerId);
    setNewName(entry.displayName);
    setNewAuthType(entry.authTypes[0] || 'NONE');
    setNewTargetEntity(entry.supportedEntities[0] || 'sales');
    setNewSyncMode(entry.providerId === 'webhook_ingestion' ? 'WEBHOOK' : 'MANUAL');
    setShowAddForm(true);
    setActiveTab('connectors');
  };

  const handleCreateConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite || !newName.trim()) return;
    const catalogItem = catalog.find((c) => c.providerId === newProviderId);
    const category: ConnectorCategory = catalogItem?.category || 'TABULAR';
    const initialStatus: DataConnector['status'] =
      catalogItem?.availability === 'COMING_SOON' ? 'COMING_SOON' : 'DRAFT';

    setBusyAction('create');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const created = await createWorkspaceConnector(workspace, user, {
        name: newName.trim(),
        providerId: newProviderId,
        category,
        authType: newAuthType,
        targetEntity: newTargetEntity,
        endpointUrl: newEndpointUrl.trim() || undefined,
        sheetId: newSheetId.trim() || undefined,
        sheetRange: newSheetRange.trim() || undefined,
        sourceIdField: newSourceIdField.trim() || 'id',
        syncMode: newSyncMode,
        syncIntervalMinutes: Math.max(0, Number(newSyncInterval || 0)),
        incrementalCursorField: newCursorField.trim() || undefined,
        defaultCurrency: dataset.profile?.currency || workspace.currency || 'USD',
        status: initialStatus,
        hasStoredSecret: false,
      });
      setSelectedConnectorId(created.id);
      setShowAddForm(false);
      setNewName('');
      setNewEndpointUrl('');
      setNewSheetId('');
      await onRefresh();
      setStatusMsg(
        initialStatus === 'COMING_SOON'
          ? `Added "${created.name}" as Coming Soon placeholder. Use Generic REST API or Webhook Ingestion to sync live records today.`
          : `Connector "${created.name}" created. Configure credentials or open Mapping & Sync Studio.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create connector.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveVaultSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultConnectorId || !isAdmin) return;
    setBusyAction('vault');
    setErrorMsg(null);
    try {
      const targetConn = connectors.find((c) => c.id === vaultConnectorId);
      if (!targetConn) return;
      const res = await storeConnectorVaultCredentials({
        workspaceId: workspace.id,
        connectorId: vaultConnectorId,
        secret: {
          apiKey: vaultApiKey.trim() || undefined,
          apiKeyHeader: vaultApiKeyHeader.trim() || undefined,
          bearerToken: vaultBearer.trim() || undefined,
          username: vaultUsername.trim() || undefined,
          password: vaultPassword || undefined,
          oauthAccessToken: vaultOAuthToken.trim() || undefined,
          webhookSecret: vaultWebhookSecret.trim() || undefined,
        },
      });
      await updateWorkspaceConnector(
        workspace,
        user,
        vaultConnectorId,
        {
          hasStoredSecret: res.hasStoredSecret,
          credentialRefId: res.credentialRefId,
        },
        `Stored encrypted credential reference (${res.credentialRefId}) for "${targetConn.name}".`,
      );
      setMaskedVaultMap((prev) => ({ ...prev, [vaultConnectorId]: res.maskedPreview }));
      setVaultApiKey('');
      setVaultBearer('');
      setVaultPassword('');
      setVaultOAuthToken('');
      setVaultWebhookSecret('');
      setVaultConnectorId(null);
      await onRefresh();
      setStatusMsg(`Credentials encrypted in server vault (${res.maskedPreview}). Plaintext secrets are never saved to Firestore.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to store encrypted credentials.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestConnection = async (conn: DataConnector) => {
    setBusyAction(`test_${conn.id}`);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await testConnectorConnectionApi({
        workspaceId: workspace.id,
        connector: conn,
        rawFileText: conn.id === selectedConnector?.id ? rawFileText || undefined : undefined,
        rawFileBase64: conn.id === selectedConnector?.id ? rawFileBase64 || undefined : undefined,
      });
      if (canWrite && conn.status !== 'COMING_SOON') {
        const nextStatus: DataConnector['status'] = res.ok
          ? 'CONNECTED'
          : res.status === 'AUTH_ERROR'
            ? 'AUTH_ERROR'
            : res.status === 'COMING_SOON'
              ? 'COMING_SOON'
              : 'ERROR';
        await updateWorkspaceConnector(workspace, user, conn.id, {
          status: nextStatus,
          lastError: res.ok ? '' : res.message,
        });
        await onRefresh();
      }
      if (res.ok) {
        setStatusMsg(`Connection verified (${res.latencyMs}ms): ${res.message}`);
      } else {
        setErrorMsg(`Connection check (${res.status}): ${res.message}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async (conn: DataConnector) => {
    if (!isAdmin) return;
    setBusyAction(`disc_${conn.id}`);
    setErrorMsg(null);
    try {
      const res = await disconnectWorkspaceConnector(workspace, user, conn);
      await onRefresh();
      setStatusMsg(res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Disconnect failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePause = async (conn: DataConnector) => {
    if (!canWrite) return;
    setBusyAction(`pause_${conn.id}`);
    setErrorMsg(null);
    try {
      const next = conn.status === 'PAUSED' ? 'CONNECTED' : 'PAUSED';
      await updateWorkspaceConnector(
        workspace,
        user,
        conn.id,
        { status: next },
        `${next === 'PAUSED' ? 'Paused' : 'Resumed'} connector "${conn.name}".`,
      );
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update connector state.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setUploadedFileName(file.name);
    setErrorMsg(null);
    if (file.name.toLowerCase().endsWith('.xlsx')) {
      const buf = await file.arrayBuffer();
      setRawFileBase64(arrayBufferToBase64(buf));
      setRawFileText('');
    } else {
      const txt = await file.text();
      setRawFileText(txt);
      setRawFileBase64('');
    }
  };

  const handlePreviewMapping = async () => {
    if (!selectedConnector) return;
    setBusyAction('preview');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const existingRecords = getExistingEntityRecords(dataset, selectedConnector.targetEntity);
      const res = await previewConnectorMappingApi({
        workspaceId: workspace.id,
        connector: selectedConnector,
        mappingRules: editingRules.length > 0 ? editingRules : undefined,
        existingRecords,
        rawFileText: rawFileText || undefined,
        rawFileBase64: rawFileBase64 || undefined,
      });
      setPreviewResult(res);
      if (editingRules.length === 0 && res.suggestedRules.length > 0) {
        setEditingRules(res.suggestedRules);
      }
      setStatusMsg(
        `Preview complete: ${res.summary.totalRows} row(s) inspected (${res.summary.toAdd} add, ${res.summary.toUpdate} update, ${res.summary.toSkipDuplicate} unchanged, ${res.summary.failedRows} validation error(s)).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveMappingRules = async () => {
    if (!selectedConnector || !canWrite || editingRules.length === 0) return;
    setBusyAction('save_map');
    setErrorMsg(null);
    try {
      await saveConnectorMappingConfig(
        workspace,
        user,
        selectedConnector,
        editingRules,
        selectedMappingConfig,
      );
      await onRefresh();
      setStatusMsg(`Saved v${(selectedMappingConfig?.version || 0) + 1} field mapping rules.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save mapping rules.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunSynchronization = async (
    conn: DataConnector,
    mode: 'INITIAL' | 'INCREMENTAL',
  ) => {
    if (!canWrite) return;
    setBusyAction(`sync_${conn.id}`);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const existingRecords = getExistingEntityRecords(dataset, conn.targetEntity);
      const activeRules =
        conn.id === selectedConnector?.id && editingRules.length > 0
          ? editingRules
          : mappingConfigs.find((m) => m.connectorId === conn.id)?.rules;

      const out = await runConnectorSyncApi({
        workspaceId: workspace.id,
        connector: conn,
        mode,
        mappingRules: activeRules,
        existingRecords,
        rawFileText: conn.id === selectedConnector?.id ? rawFileText || undefined : undefined,
        rawFileBase64: conn.id === selectedConnector?.id ? rawFileBase64 || undefined : undefined,
        sinceCursor: mode === 'INCREMENTAL' ? conn.lastIncrementalCursor : undefined,
      });

      const run = await commitConnectorSynchronization({
        workspace,
        user,
        connector: conn,
        mode: out.effectiveMode,
        startedAt: out.startedAt,
        completedAt: out.completedAt,
        syncResult: out.syncResult,
      });

      void emitWorkspaceEvent({
        workspace,
        user,
        dataset,
        eventType: 'connector.sync.completed',
        sourceEntity: 'DataConnector',
        sourceEntityId: conn.id,
        idempotencyKey: `${workspace.id}:sync:${run.id}`,
        payload: {
          connectorId: conn.id,
          providerId: conn.providerId,
          targetEntity: conn.targetEntity,
          addedCount: run.addedCount,
          updatedCount: run.updatedCount,
          failedCount: run.failedCount,
        },
      });

      await onRefresh();
      setStatusMsg(
        `Sync ${run.status}: +${run.addedCount} added, ${run.updatedCount} updated, ${run.skippedCount} skipped, ${run.failedCount} failed.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Connector synchronization failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAiAssist = async (
    task: 'SUGGEST_MAPPINGS' | 'CLASSIFY_SCHEMA' | 'EXPLAIN_ERRORS' | 'MATCH_RECORDS',
  ) => {
    if (!selectedConnector) return;
    const headers = previewResult?.detectedHeaders || editingRules.map((r) => r.sourceField);
    if (headers.length === 0) {
      setErrorMsg('Load a file or run Preview first so source headers are available for AI analysis.');
      return;
    }
    setBusyAction(`ai_${task}`);
    setErrorMsg(null);
    try {
      const existing = getExistingEntityRecords(dataset, selectedConnector.targetEntity)
        .map((r) => String(r.name || r.productName || r.sku || r.invoiceNumber || r.processName || ''))
        .filter(Boolean)
        .slice(0, 25);

      const res = await askConnectorAiAssist({
        workspaceId: workspace.id,
        task,
        targetEntity: selectedConnector.targetEntity,
        headers,
        sampleRows: previewResult?.normalizedRecords.slice(0, 5),
        errors: previewResult?.errors.slice(0, 10),
        existingEntityNames: existing,
      });
      setAiAdvice(res);
      if (res.suggestedRules && res.suggestedRules.length > 0 && task === 'SUGGEST_MAPPINGS') {
        setEditingRules(res.suggestedRules);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI connector assist failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredCatalog = useMemo(() => {
    if (catalogCategory === 'ALL') return catalog;
    return catalog.filter((c) => c.category === catalogCategory);
  }, [catalog, catalogCategory]);

  const webhookEndpointUrl = selectedConnector
    ? `${window.location.origin}/api/connectors/webhook/${workspace.id}/${selectedConnector.id}`
    : '';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Plug className="w-6 h-6 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              Intelligent Data Connector Platform
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Connect accounting, CRM, ERP, inventory, e-commerce, payment, tabular, custom REST API, and HMAC-signed webhook feeds with idempotent normalization and encrypted server-side credentials.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => !v);
                setActiveTab('connectors');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Connector
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            Browse Catalog ({catalog.length})
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Configured Connectors</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
            {metricsSummary.totalConfigured}
          </div>
          <div className="text-[11px] text-slate-500">Workspace isolated pipelines</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Active Connected</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
            {metricsSummary.activeCount}
          </div>
          <div className="text-[11px] text-slate-500">Verified & ready for sync</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Synced Records Total</div>
          <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
            {metricsSummary.totalSynced.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-500">{syncRuns.length} sync runs logged</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">Sync Errors / Auth Alerts</div>
          <div
            className={`text-2xl font-mono tabular-nums font-semibold ${
              metricsSummary.errorCount > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {metricsSummary.errorCount}
          </div>
          <div className="text-[11px] text-slate-500">AES-256-GCM vault enforced</div>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-3"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
        {(
          [
            ['connectors', 'Connectors & Health', Plug],
            ['catalog', 'Integration Catalog', Layers],
            ['studio', 'Mapping & Preview Studio', FileSpreadsheet],
            ['logs', 'Sync Runs & Webhooks', Webhook],
          ] as Array<[ConnectorTab, string, React.ComponentType<{ className?: string }>]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              activeTab === id
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Add Connector Drawer */}
      {showAddForm && canWrite && (
        <form
          onSubmit={handleCreateConnector}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Configure New Data Connector
            </h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Adapter / Provider</span>
              <select
                value={newProviderId}
                onChange={(e) => {
                  const p = e.target.value as ConnectorProviderId;
                  setNewProviderId(p);
                  const found = catalog.find((c) => c.providerId === p);
                  if (found) {
                    setNewAuthType(found.authTypes[0] || 'NONE');
                    if (!newName.trim()) setNewName(found.displayName);
                  }
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {catalog.map((c) => (
                  <option key={c.providerId} value={c.providerId}>
                    {c.displayName} ({c.availability.replace('_', ' ')})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Connection Name</span>
              <input
                type="text"
                required
                maxLength={120}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Shopify Orders Feed"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Target Entity</span>
              <select
                value={newTargetEntity}
                onChange={(e) => setNewTargetEntity(e.target.value as ConnectorTargetEntity)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {TARGET_ENTITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Authentication Mode</span>
              <select
                value={newAuthType}
                onChange={(e) => setNewAuthType(e.target.value as ConnectorAuthType)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="NONE">No Auth (Tabular File)</option>
                <option value="API_KEY">API Key Header</option>
                <option value="BEARER_TOKEN">Bearer Token</option>
                <option value="BASIC_AUTH">Basic Auth</option>
                <option value="OAUTH2">OAuth 2.0 Bearer</option>
                <option value="HMAC_WEBHOOK">HMAC-SHA256 Webhook</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Source Primary ID Field</span>
              <input
                type="text"
                required
                value={newSourceIdField}
                onChange={(e) => setNewSourceIdField(e.target.value)}
                placeholder="id / sku / invoice_no"
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Sync Schedule Mode</span>
              <div className="flex gap-2">
                <select
                  value={newSyncMode}
                  onChange={(e) => setNewSyncMode(e.target.value as 'MANUAL' | 'SCHEDULED' | 'WEBHOOK')}
                  className="flex-1 px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="MANUAL">Manual</option>
                  <option value="SCHEDULED">Scheduled</option>
                  <option value="WEBHOOK">Webhook Push</option>
                </select>
                {newSyncMode === 'SCHEDULED' && (
                  <input
                    type="number"
                    min={5}
                    max={10080}
                    value={newSyncInterval}
                    onChange={(e) => setNewSyncInterval(Number(e.target.value))}
                    aria-label="Interval minutes"
                    className="w-24 px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
                  />
                )}
              </div>
            </label>

            {newProviderId === 'generic_rest_api' && (
              <>
                <label className="space-y-1 md:col-span-2">
                  <span className="font-medium text-slate-700 dark:text-slate-300">HTTPS REST API Endpoint</span>
                  <input
                    type="url"
                    required
                    value={newEndpointUrl}
                    onChange={(e) => setNewEndpointUrl(e.target.value)}
                    placeholder="https://api.example.com/v1/orders"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Incremental Cursor Field</span>
                  <input
                    type="text"
                    value={newCursorField}
                    onChange={(e) => setNewCursorField(e.target.value)}
                    placeholder="updated_at (optional)"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
                  />
                </label>
              </>
            )}

            {newProviderId === 'google_sheets' && (
              <>
                <label className="space-y-1 md:col-span-2">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Google Spreadsheet ID</span>
                  <input
                    type="text"
                    required
                    value={newSheetId}
                    onChange={(e) => setNewSheetId(e.target.value)}
                    placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Sheet Range</span>
                  <input
                    type="text"
                    value={newSheetRange}
                    onChange={(e) => setNewSheetRange(e.target.value)}
                    placeholder="Sheet1!A1:Z1000"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
                  />
                </label>
              </>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busyAction === 'create'}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {busyAction === 'create' ? 'Creating...' : 'Create Connector'}
            </button>
          </div>
        </form>
      )}

      {/* Vault Credential Drawer */}
      {vaultConnectorId && isAdmin && (
        <form
          onSubmit={handleSaveVaultSecret}
          className="bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Encrypted Server Vault Credentials
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setVaultConnectorId(null)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Secrets are encrypted server-side with AES-256-GCM and never written to Firestore or exposed in browser storage.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span>API Key</span>
              <input
                type="password"
                value={vaultApiKey}
                onChange={(e) => setVaultApiKey(e.target.value)}
                placeholder="Write-only secret"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span>API Key Header Name</span>
              <input
                type="text"
                value={vaultApiKeyHeader}
                onChange={(e) => setVaultApiKeyHeader(e.target.value)}
                placeholder="x-api-key"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono"
              />
            </label>
            <label className="space-y-1">
              <span>Bearer Token</span>
              <input
                type="password"
                value={vaultBearer}
                onChange={(e) => setVaultBearer(e.target.value)}
                placeholder="Bearer token"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span>Basic Auth Username</span>
              <input
                type="text"
                value={vaultUsername}
                onChange={(e) => setVaultUsername(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span>Basic Auth Password</span>
              <input
                type="password"
                value={vaultPassword}
                onChange={(e) => setVaultPassword(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1">
              <span>OAuth Access Token</span>
              <input
                type="password"
                value={vaultOAuthToken}
                onChange={(e) => setVaultOAuthToken(e.target.value)}
                placeholder="Authorized OAuth 2.0 token"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span>Webhook HMAC-SHA256 Secret</span>
              <input
                type="password"
                value={vaultWebhookSecret}
                onChange={(e) => setVaultWebhookSecret(e.target.value)}
                placeholder="Shared signing key for x-nexus-signature"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busyAction === 'vault'}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              {busyAction === 'vault' ? 'Encrypting...' : 'Save to Server Vault'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: CONNECTORS & HEALTH */}
      {activeTab === 'connectors' && (
        <div className="space-y-3">
          {connectors.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
              <Plug className="w-8 h-8 text-indigo-600 dark:text-indigo-400 mx-auto" />
              <div className="font-display text-base font-semibold text-slate-900 dark:text-white">
                No external data connectors configured yet
              </div>
              <p className="text-xs text-slate-500 max-w-lg mx-auto">
                Add a live CSV, Excel (.xlsx), Generic REST API, Webhook, or Google Sheets pipeline from the Integration Catalog to synchronize records idempotently into your workspace.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('catalog')}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
              >
                Explore Integration Catalog
              </button>
            </div>
          ) : (
            connectors.map((conn) => (
              <div
                key={conn.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-display text-base font-semibold text-slate-900 dark:text-white">
                        {conn.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-mono font-semibold ${statusTextClass(conn.status)}`}>
                        {conn.status}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-500">
                        {conn.providerId} ({conn.category}) → {conn.targetEntity}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono flex flex-wrap gap-3">
                      <span>Sync Mode: {conn.syncMode}</span>
                      <span>Primary Key: {conn.sourceIdField}</span>
                      <span>
                        Vault Secret:{' '}
                        {conn.hasStoredSecret
                          ? maskedVaultMap[conn.id] || `Configured (${conn.credentialRefId || 'vault'})`
                          : 'None'}
                      </span>
                      {conn.lastSyncAt && <span>Last Sync: {conn.lastSyncAt.slice(0, 16)}</span>}
                      {conn.nextSyncAt && <span>Next Scheduled: {conn.nextSyncAt.slice(0, 16)}</span>}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-4 text-right font-mono tabular-nums text-xs shrink-0">
                    <div>
                      <div className="text-[10px] text-slate-400">TOTAL</div>
                      <div className="font-semibold">{conn.totalImportedCount}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">ADDED / UPD</div>
                      <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                        +{conn.lastAddedCount} / {conn.lastUpdatedCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">SKIPPED</div>
                      <div className="font-semibold text-slate-500">{conn.lastSkippedCount}</div>
                    </div>
                  </div>
                </div>

                {conn.lastError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{conn.lastError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={busyAction === `test_${conn.id}`}
                    onClick={() => handleTestConnection(conn)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {busyAction === `test_${conn.id}` ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    )}
                    Test Connection
                  </button>

                  {isAdmin && conn.authType !== 'NONE' && (
                    <button
                      type="button"
                      onClick={() => setVaultConnectorId(conn.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3 text-indigo-600" />
                      Configure Secrets
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedConnectorId(conn.id);
                      setActiveTab('studio');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3 h-3 text-indigo-600" />
                    Mapping & Preview
                  </button>

                  {canWrite && conn.status !== 'COMING_SOON' && conn.status !== 'PAUSED' && (
                    <button
                      type="button"
                      disabled={busyAction === `sync_${conn.id}`}
                      onClick={() =>
                        handleRunSynchronization(
                          conn,
                          conn.lastIncrementalCursor ? 'INCREMENTAL' : 'INITIAL',
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      {busyAction === `sync_${conn.id}` ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      {conn.lastIncrementalCursor ? 'Run Incremental Sync' : 'Run Initial Sync'}
                    </button>
                  )}

                  {canWrite && (conn.status === 'CONNECTED' || conn.status === 'PAUSED') && (
                    <button
                      type="button"
                      disabled={busyAction === `pause_${conn.id}`}
                      onClick={() => handleTogglePause(conn)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {conn.status === 'PAUSED' ? (
                        <>
                          <Play className="w-3 h-3 text-emerald-600" /> Resume
                        </>
                      ) : (
                        <>
                          <Pause className="w-3 h-3 text-amber-600" /> Pause
                        </>
                      )}
                    </button>
                  )}

                  {isAdmin && (
                    <button
                      type="button"
                      disabled={busyAction === `disc_${conn.id}`}
                      onClick={() => handleDisconnect(conn)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer ml-auto"
                    >
                      <Trash2 className="w-3 h-3" />
                      Disconnect & Revoke
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 2: INTEGRATION CATALOG */}
      {activeTab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-500">
              Live adapters execute real network/file ingestion. Third-party OAuth SaaS connectors labeled Coming Soon never fabricate Connected status and can connect immediately via Generic REST API or Webhook Ingestion.
            </div>
            <select
              aria-label="Filter catalog category"
              value={catalogCategory}
              onChange={(e) => setCatalogCategory(e.target.value as 'ALL' | ConnectorCategory)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="ALL">All Categories</option>
              <option value="ACCOUNTING">Accounting</option>
              <option value="CRM">CRM</option>
              <option value="ERP">ERP</option>
              <option value="E_COMMERCE">E-Commerce</option>
              <option value="PAYMENT">Payments</option>
              <option value="CLOUD_STORAGE">Cloud Storage</option>
              <option value="TABULAR">Tabular (CSV/Excel)</option>
              <option value="CUSTOM_API">Custom REST API</option>
              <option value="WEBHOOK">Webhook Ingestion</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredCatalog.map((item) => (
              <div
                key={item.providerId}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[11px] text-slate-500">{item.category}</span>
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        item.availability === 'LIVE_ADAPTER'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : item.availability === 'OAUTH_REQUIRED'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {item.availability.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    {item.displayName}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {item.description}
                  </p>
                  <div className="text-[11px] text-slate-500">
                    Entities: {item.supportedEntities.join(', ')}
                  </div>
                  <div className="text-[11px] text-slate-400">{item.notes}</div>
                </div>

                {canWrite && (
                  <button
                    type="button"
                    onClick={() => openNewConnectorFromCatalog(item)}
                    className="w-full py-2 text-xs font-medium rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                  >
                    {item.availability === 'COMING_SOON'
                      ? 'Add Placeholder / Track'
                      : 'Configure Connector'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: MAPPING & PREVIEW STUDIO */}
      {activeTab === 'studio' && (
        <div className="space-y-5">
          {!selectedConnector ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500">
              Select or create a connector first to configure field mapping rules and preview normalized data.
            </div>
          ) : (
            <>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      aria-label="Active connector"
                      value={selectedConnector.id}
                      onChange={(e) => setSelectedConnectorId(e.target.value)}
                      className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium"
                    >
                      {connectors.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.providerId} → {c.targetEntity})
                        </option>
                      ))}
                    </select>
                    <span className="text-xs font-mono text-slate-500">
                      Primary Key: {selectedConnector.sourceIdField}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(selectedConnector.providerId === 'csv' ||
                      selectedConnector.providerId === 'excel') && (
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-indigo-600" />
                        <span>{uploadedFileName || 'Load CSV / XLSX Feed'}</span>
                        <input
                          type="file"
                          accept=".csv,.xlsx,.txt"
                          className="hidden"
                          onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
                        />
                      </label>
                    )}

                    <button
                      type="button"
                      disabled={busyAction === 'preview'}
                      onClick={handlePreviewMapping}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer"
                    >
                      {busyAction === 'preview' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      Preview Normalized Rows
                    </button>

                    {canWrite && (
                      <button
                        type="button"
                        disabled={busyAction === `sync_${selectedConnector.id}`}
                        onClick={() =>
                          handleRunSynchronization(
                            selectedConnector,
                            selectedConnector.lastIncrementalCursor ? 'INCREMENTAL' : 'INITIAL',
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Commit Synchronization
                      </button>
                    )}
                  </div>
                </div>

                {/* Gemini Read-Only Assist Strip */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 mr-1">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    AI Mapping & Troubleshooting (Read-Only):
                  </span>
                  {(
                    [
                      ['SUGGEST_MAPPINGS', 'Suggest Field Mappings'],
                      ['CLASSIFY_SCHEMA', 'Classify Schema'],
                      ['EXPLAIN_ERRORS', 'Explain Validation Errors'],
                      ['MATCH_RECORDS', 'Recommend Entity Matches'],
                    ] as const
                  ).map(([task, label]) => (
                    <button
                      key={task}
                      type="button"
                      disabled={busyAction === `ai_${task}`}
                      onClick={() => handleAiAssist(task)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {busyAction === `ai_${task}` ? 'Analyzing...' : label}
                    </button>
                  ))}
                </div>

                {aiAdvice && (
                  <div className="p-3.5 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 text-xs space-y-1.5">
                    <div className="font-semibold text-indigo-900 dark:text-indigo-200">
                      AI Assist Explanation
                      {aiAdvice.recommendedEntity
                        ? ` · Recommended Entity: ${aiAdvice.recommendedEntity}`
                        : ''}
                    </div>
                    <p className="text-slate-700 dark:text-slate-200">{aiAdvice.explanation}</p>
                    {aiAdvice.recommendations.length > 0 && (
                      <ul className="list-disc pl-4 text-slate-600 dark:text-slate-300 space-y-0.5">
                        {aiAdvice.recommendations.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    )}
                    <div className="text-[11px] text-slate-500">{aiAdvice.caveat}</div>
                  </div>
                )}
              </div>

              {/* Editable Mapping Rules Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Field Mapping & Normalization Rules ({editingRules.length})
                  </h2>
                  <div className="flex items-center gap-2">
                    {canWrite && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingRules((prev) => [
                              ...prev,
                              {
                                sourceField: 'source_col',
                                targetField:
                                  targetFields[selectedConnector.targetEntity]?.[0]?.field || 'id',
                                transform: 'STRING',
                                required: false,
                              },
                            ])
                          }
                          className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                        >
                          + Add Rule
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === 'save_map' || editingRules.length === 0}
                          onClick={handleSaveMappingRules}
                          className="px-3 py-1 text-xs font-medium rounded bg-slate-900 dark:bg-indigo-600 text-white cursor-pointer disabled:opacity-50"
                        >
                          {busyAction === 'save_map' ? 'Saving...' : 'Save Rules'}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {editingRules.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Run Preview Normalized Rows to auto-infer mapping rules from your source columns, or add rules manually.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 text-left font-medium">Source Field</th>
                          <th className="py-2 text-left font-medium">Target NexusOS Field</th>
                          <th className="py-2 text-left font-medium">Normalization</th>
                          <th className="py-2 text-left font-medium">Default</th>
                          <th className="py-2 text-center font-medium">Req</th>
                          <th className="py-2 text-right font-medium">Remove</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {editingRules.map((rule, idx) => (
                          <tr key={`${rule.sourceField}_${idx}`}>
                            <td className="py-2 pr-2">
                              <input
                                type="text"
                                value={rule.sourceField}
                                onChange={(e) =>
                                  setEditingRules((prev) =>
                                    prev.map((r, i) =>
                                      i === idx ? { ...r, sourceField: e.target.value } : r,
                                    ),
                                  )
                                }
                                className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                              />
                            </td>
                            <td className="py-2 pr-2">
                              <select
                                value={rule.targetField}
                                onChange={(e) =>
                                  setEditingRules((prev) =>
                                    prev.map((r, i) =>
                                      i === idx ? { ...r, targetField: e.target.value } : r,
                                    ),
                                  )
                                }
                                className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                              >
                                {(targetFields[selectedConnector.targetEntity] || []).map((tf) => (
                                  <option key={tf.field} value={tf.field}>
                                    {tf.field} ({tf.label})
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 pr-2">
                              <select
                                value={rule.transform}
                                onChange={(e) =>
                                  setEditingRules((prev) =>
                                    prev.map((r, i) =>
                                      i === idx
                                        ? {
                                            ...r,
                                            transform: e.target.value as MappingTransformType,
                                          }
                                        : r,
                                    ),
                                  )
                                }
                                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                              >
                                {TRANSFORMS.map((tr) => (
                                  <option key={tr} value={tr}>
                                    {tr}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 pr-2">
                              <input
                                type="text"
                                value={rule.defaultValue || ''}
                                onChange={(e) =>
                                  setEditingRules((prev) =>
                                    prev.map((r, i) =>
                                      i === idx ? { ...r, defaultValue: e.target.value } : r,
                                    ),
                                  )
                                }
                                className="w-28 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                              />
                            </td>
                            <td className="py-2 text-center">
                              <input
                                type="checkbox"
                                checked={rule.required}
                                onChange={(e) =>
                                  setEditingRules((prev) =>
                                    prev.map((r, i) =>
                                      i === idx ? { ...r, required: e.target.checked } : r,
                                    ),
                                  )
                                }
                              />
                            </td>
                            <td className="py-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingRules((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-red-500 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Preview Summary & Output */}
              {previewResult && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold">
                      Normalized Staging Preview ({previewResult.summary.validRows}/
                      {previewResult.summary.totalRows} valid)
                    </h3>
                    <div className="font-mono tabular-nums text-xs flex flex-wrap gap-3">
                      <span className="text-emerald-600">Add: {previewResult.summary.toAdd}</span>
                      <span className="text-indigo-600">Update: {previewResult.summary.toUpdate}</span>
                      <span className="text-slate-500">
                        Skip Duplicate: {previewResult.summary.toSkipDuplicate}
                      </span>
                      <span className="text-red-600">
                        Errors: {previewResult.summary.failedRows}
                      </span>
                      <span className="text-amber-600">
                        Conflicts: {previewResult.summary.conflictRows}
                      </span>
                    </div>
                  </div>

                  {previewResult.errors.length > 0 && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs space-y-1">
                      <div className="font-semibold text-red-700 dark:text-red-300">
                        Validation Issues ({previewResult.errors.length})
                      </div>
                      {previewResult.errors.slice(0, 6).map((err, i) => (
                        <div key={i} className="font-mono text-red-600 dark:text-red-400">
                          Row {err.rowIndex + 1} ({err.sourceSystemId || 'no-id'}): {err.reason}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="overflow-x-auto max-h-72">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 text-left font-medium">Action</th>
                          <th className="py-2 text-left font-medium">Source ID</th>
                          <th className="py-2 text-left font-medium">Normalized Payload</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {previewResult.normalizedRecords.slice(0, 15).map((rec, i) => (
                          <tr key={`${rec._sourceSystemId}_${i}`}>
                            <td className="py-2 pr-3 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                              {rec._action}
                            </td>
                            <td className="py-2 pr-3 font-mono">{rec._sourceSystemId}</td>
                            <td className="py-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all">
                              {JSON.stringify(rec)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 4: SYNC RUNS & WEBHOOKS */}
      {activeTab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Synchronization Audit Runs ({syncRuns.length})
            </h2>
            {syncRuns.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No synchronization runs recorded yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                {syncRuns.map((run) => (
                  <div
                    key={run.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {run.connectorName} · {run.mode}
                      </span>
                      <span
                        className={
                          run.status === 'SUCCESS'
                            ? 'text-emerald-600'
                            : run.status === 'PARTIAL'
                              ? 'text-amber-600'
                              : 'text-red-600'
                        }
                      >
                        {run.status}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-500">
                      Fetched {run.fetchedCount} · +{run.addedCount} added · {run.updatedCount} upd ·{' '}
                      {run.skippedCount} skip · {run.failedCount} err · {run.conflictCount} conflict
                    </div>
                    {run.errorSummary && (
                      <div className="text-[11px] text-red-600 dark:text-red-400">
                        {run.errorSummary}
                      </div>
                    )}
                    <div className="text-[10px] font-mono text-slate-400">
                      Completed: {run.completedAt}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Signed Webhook Endpoint & Inbound Events ({webhookEvents.length})
            </h2>
            {selectedConnector && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] space-y-1">
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  Inbound Webhook Endpoint (HMAC-SHA256 header: x-nexus-signature)
                </div>
                <div className="font-mono break-all text-indigo-600 dark:text-indigo-400">
                  {webhookEndpointUrl}
                </div>
              </div>
            )}
            {webhookEvents.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No inbound webhook deliveries recorded for this workspace yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {webhookEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-mono font-medium">
                        {ev.eventType} ({ev.eventId})
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {ev.recordCount} record(s) · sig verified: {ev.signatureVerified ? 'YES' : 'NO'}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                      {ev.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
