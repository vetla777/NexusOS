import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from './lib/firebase';
import {
  createAndSeedDemoWorkspace,
  createWorkspace,
  ensureUserProfile,
  fetchUserWorkspaces,
  fetchWorkspaceDataset,
  saveUserPreferences,
  setUserActiveWorkspace,
} from './lib/workspaceService';
import type {
  UnifiedFilterState,
  UserPreferences,
  UserRole,
  Workspace,
  WorkspaceDataset,
  WorkspaceMember,
} from './types/nexus';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { LayoutShell, NAV_ITEMS, type NavRoute } from './components/LayoutShell';
import { OnboardingWizard } from './components/OnboardingWizard';
import {
  GlobalSearchModal,
  NotificationsCenterDrawer,
  UnifiedAiDrawer,
  UserPreferencesModal,
} from './components/UnifiedCommandCenter';
import { EcosystemDemoModal } from './components/EcosystemDemoModal';
import { buildUnifiedNotifications } from './lib/ecosystemHelpers';
import { ExecutiveOverviewPage } from './pages/ExecutiveOverviewPage';
import { DataCenterPage } from './pages/DataCenterPage';
import { FinanceIntelligencePage } from './pages/FinanceIntelligencePage';
import { InventoryIntelligencePage } from './pages/InventoryIntelligencePage';
import { CustomerIntelligencePage } from './pages/CustomerIntelligencePage';
import { OperationsIntelligencePage } from './pages/OperationsIntelligencePage';
import { BusinessDigitalTwinPage } from './pages/BusinessDigitalTwinPage';
import { ScenarioSimulatorPage } from './pages/ScenarioSimulatorPage';
import { AiCommandCenterPage } from './pages/AiCommandCenterPage';
import { InsightsPage } from './pages/InsightsPage';
import { ReportsPage } from './pages/ReportsPage';
import { AuditCenterPage } from './pages/AuditCenterPage';
import { WorkspaceSettingsPage } from './pages/WorkspaceSettingsPage';
import { WorkflowBuilderPage } from './pages/WorkflowBuilderPage';
import { RiskIntelligencePage } from './pages/RiskIntelligencePage';
import { KnowledgeGraphPage } from './pages/KnowledgeGraphPage';
import { VoiceAssistantPage } from './pages/VoiceAssistantPage';
import { PortfolioIntelligencePage } from './pages/PortfolioIntelligencePage';
import { DataConnectorPage } from './pages/DataConnectorPage';
import { DecisionMemoryPage, type DecisionPrefillDraft } from './pages/DecisionMemoryPage';

const EMPTY_DATASET: WorkspaceDataset = {
  profile: null,
  products: [],
  customers: [],
  suppliers: [],
  sales: [],
  expenses: [],
  invoices: [],
  inventory: [],
  inventoryMovements: [],
  purchaseOrders: [],
  operationsTasks: [],
  imports: [],
  scenarios: [],
  forecasts: [],
  insights: [],
  agentRuns: [],
  recommendations: [],
  auditLogs: [],
  businessRelationships: [],
  workflowDefinitions: [],
  workflowVersions: [],
  workflowTriggers: [],
  workflowExecutions: [],
  workflowExecutionSteps: [],
  workflowApprovals: [],
  workflowSuggestions: [],
  workflowTemplates: [],
  riskAssessments: [],
  riskEvents: [],
  riskModels: [],
  riskRules: [],
  riskAlerts: [],
  riskInvestigations: [],
  riskMitigationPlans: [],
  riskHistory: [],
  knowledgeEntities: [],
  knowledgeRelationships: [],
  knowledgeEvidence: [],
  knowledgeDocuments: [],
  knowledgeFacts: [],
  knowledgeHistory: [],
  entityResolutionCandidates: [],
  voiceSessions: [],
  connectors: [],
  connectorMappings: [],
  connectorSyncRuns: [],
  connectorWebhookEvents: [],
  businessDecisions: [],
  decisionEvidence: [],
  decisionAssumptions: [],
  decisionAlternatives: [],
  decisionSnapshots: [],
  decisionOutcomeMetrics: [],
  decisionReviews: [],
  decisionLessons: [],
  decisionHistory: [],
  businessEvents: [],
};

function NexusWorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null);
  const [activeRole, setActiveRole] = useState<UserRole>('OWNER');
  const [dataset, setDataset] = useState<WorkspaceDataset>(EMPTY_DATASET);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);
  const [activeRoute, setActiveRoute] = useState<NavRoute>('overview');
  const [kgFocusHint, setKgFocusHint] = useState<string | null>(null);
  const [decisionPrefill, setDecisionPrefill] = useState<DecisionPrefillDraft | null>(null);
  const [darkMode, setDarkMode] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences>({
    defaultDatePreset: '12m',
    darkMode: false,
    compactDensity: false,
    criticalRiskAlertsOnly: false,
  });
  const [unifiedFilters, setUnifiedFilters] = useState<UnifiedFilterState>({
    datePreset: '12m',
    region: 'ALL',
    category: 'ALL',
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [demoModalOpen, setDemoModalOpen] = useState(false);

  const openKnowledgeGraph = useCallback((entityHint?: string) => {
    setKgFocusHint(entityHint || null);
    setActiveRoute('knowledge');
  }, []);

  const openDecisionMemoryWithPrefill = useCallback((draft?: DecisionPrefillDraft) => {
    setDecisionPrefill(draft || null);
    setActiveRoute('decisions');
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const loadWorkspaceData = useCallback(async (ws: Workspace, uid: string) => {
    setLoadingWorkspace(true);
    setAppError(null);
    try {
      const [ds, memberSnap] = await Promise.all([
        fetchWorkspaceDataset(ws.id, uid),
        getDoc(doc(db, 'workspaces', ws.id, 'members', uid)),
      ]);
      setDataset(ds);
      if (memberSnap.exists()) {
        const m = memberSnap.data() as WorkspaceMember;
        setActiveRole(m.role);
      } else {
        setActiveRole(ws.ownerId === uid ? 'OWNER' : 'VIEWER');
      }
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Unable to load workspace dataset.');
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const bootstrapUserWorkspaces = useCallback(
    async (currentUser: User) => {
      setLoadingWorkspace(true);
      setAppError(null);
      try {
        const profileMeta = await ensureUserProfile(currentUser);
        if (profileMeta.preferences) {
          setPreferences(profileMeta.preferences);
          if (typeof profileMeta.preferences.darkMode === 'boolean') {
            setDarkMode(profileMeta.preferences.darkMode);
          }
          if (profileMeta.preferences.defaultDatePreset) {
            setUnifiedFilters((prev) => ({
              ...prev,
              datePreset: profileMeta.preferences?.defaultDatePreset || prev.datePreset,
            }));
          }
        }
        let list = await fetchUserWorkspaces(currentUser.uid);

        if (list.length === 0) {
          const demoWs = await createAndSeedDemoWorkspace(currentUser);
          list = [demoWs];
        }

        setWorkspaces(list);
        const chosen =
          list.find((w) => w.id === profileMeta.activeWorkspaceId) || list[0] || null;
        setActiveWorkspace(chosen);
        if (chosen) {
          await loadWorkspaceData(chosen, currentUser.uid);
        }
      } catch (err) {
        setAppError(err instanceof Error ? err.message : 'Unable to initialize workspaces.');
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [loadWorkspaceData],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void bootstrapUserWorkspaces(nextUser);
      } else {
        setWorkspaces([]);
        setActiveWorkspace(null);
        setDataset(EMPTY_DATASET);
        setAppError(null);
      }
    });
    return () => unsub();
  }, [bootstrapUserWorkspaces]);

  const handleSelectWorkspace = async (workspaceId: string) => {
    if (!user) return;
    const found = workspaces.find((w) => w.id === workspaceId);
    if (!found) return;
    setAppError(null);
    setActiveWorkspace(found);
    try {
      await setUserActiveWorkspace(user.uid, found.id);
      await loadWorkspaceData(found, user.uid);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Unable to switch workspace.');
    }
  };

  const handleCreateWorkspace = async (name: string) => {
    if (!user) return;
    setAppError(null);
    const ws = await createWorkspace(user, name, false);
    const updated = [...workspaces, ws];
    setWorkspaces(updated);
    setActiveWorkspace(ws);
    setActiveRole('OWNER');
    setDataset(EMPTY_DATASET);
    setActiveRoute('overview');
  };

  const handleLaunchDemo = async () => {
    if (!user) return;
    setAppError(null);
    try {
      const demoWs = await createAndSeedDemoWorkspace(user);
      setWorkspaces((prev) => [...prev, demoWs]);
      setActiveWorkspace(demoWs);
      await loadWorkspaceData(demoWs, user.uid);
      setActiveRoute('overview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to provision demo workspace.';
      setAppError(msg);
      throw err;
    }
  };

  const handleRefresh = async () => {
    if (!user || !activeWorkspace) return;
    setAppError(null);
    try {
      const list = await fetchUserWorkspaces(user.uid);
      setWorkspaces(list);
      const updatedActive = list.find((w) => w.id === activeWorkspace.id) || activeWorkspace;
      setActiveWorkspace(updatedActive);
      await loadWorkspaceData(updatedActive, user.uid);
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Unable to refresh workspace data.');
    }
  };

  const handleRefreshWorkspacesList = async () => {
    if (!user) return;
    const list = await fetchUserWorkspaces(user.uid);
    setWorkspaces(list);
  };

  const regionOptions = useMemo(
    () =>
      Array.from(
        new Set((dataset.sales || []).map((s) => s.region).filter((r): r is string => Boolean(r))),
      ).sort(),
    [dataset.sales],
  );

  const categoryOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...(dataset.products || []).map((p) => p.category).filter((c): c is string => Boolean(c)),
          ...(dataset.expenses || []).map((e) => e.category).filter((c): c is string => Boolean(c)),
        ]),
      ).sort(),
    [dataset.products, dataset.expenses],
  );

  const unreadNotificationsCount = useMemo(() => {
    const notifCount = buildUnifiedNotifications(
      dataset,
      Boolean(preferences.criticalRiskAlertsOnly),
    ).length;
    const pendingRecs = (dataset.recommendations || []).filter((r) => r.status === 'PENDING').length;
    const pendingWf = (dataset.workflowApprovals || []).filter(
      (a) => a.status === 'PENDING' || a.status === 'CHANGES_REQUESTED',
    ).length;
    // avoid double counting approvals already included in buildUnifiedNotifications
    return Math.max(notifCount, pendingRecs + pendingWf);
  }, [dataset, preferences.criticalRiskAlertsOnly]);

  const handleSavePreferences = async (nextPrefs: UserPreferences) => {
    if (!user) return;
    setPreferences(nextPrefs);
    if (typeof nextPrefs.darkMode === 'boolean') {
      setDarkMode(nextPrefs.darkMode);
    }
    if (nextPrefs.defaultDatePreset) {
      setUnifiedFilters((prev) => ({
        ...prev,
        datePreset: nextPrefs.defaultDatePreset || prev.datePreset,
      }));
    }
    await saveUserPreferences(user.uid, nextPrefs);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-300 text-sm">
        Initializing NexusOS...
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  return (
    <>
    <LayoutShell
      activeRoute={activeRoute}
      onNavigate={setActiveRoute}
      user={user}
      workspaces={workspaces}
      activeWorkspace={activeWorkspace}
      activeRole={activeRole}
      darkMode={darkMode}
      onToggleDarkMode={() => setDarkMode((v) => !v)}
      onSelectWorkspace={handleSelectWorkspace}
      onCreateWorkspace={handleCreateWorkspace}
      onLaunchDemo={handleLaunchDemo}
      onSignOut={() => signOut(auth)}
      onOpenSearch={() => setSearchOpen(true)}
      onOpenAiDrawer={() => setAiDrawerOpen(true)}
      onOpenNotifications={() => setNotificationsOpen(true)}
      onOpenPreferences={() => setPreferencesOpen(true)}
      unreadNotificationsCount={unreadNotificationsCount}
      unifiedFilters={unifiedFilters}
      onChangeUnifiedFilters={setUnifiedFilters}
      regionOptions={regionOptions}
      categoryOptions={categoryOptions}
    >
      {appError && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-3"
        >
          <span className="break-words">{appError}</span>
          <button
            type="button"
            onClick={() => setAppError(null)}
            className="underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {loadingWorkspace || !activeWorkspace ? (
        <div className="py-16 text-center text-sm text-slate-500">
          Loading workspace dataset...
        </div>
      ) : !activeWorkspace.onboardingCompleted ? (
        <OnboardingWizard
          workspace={activeWorkspace}
          user={user}
          onComplete={handleRefresh}
          onLaunchDemo={handleLaunchDemo}
        />
      ) : (
        <>
          {activeRoute === 'overview' && (
            <ExecutiveOverviewPage
              workspace={activeWorkspace}
              dataset={dataset}
              unifiedFilters={unifiedFilters}
              onNavigate={setActiveRoute}
              onLaunchDemo={handleLaunchDemo}
              onOpenDemoRunner={() => setDemoModalOpen(true)}
            />
          )}
          {activeRoute === 'portfolio' && (
            <PortfolioIntelligencePage
              user={user}
              workspaces={workspaces}
              activeWorkspace={activeWorkspace}
              onSelectWorkspace={async (wsId) => {
                await handleSelectWorkspace(wsId);
                setActiveRoute('overview');
              }}
              onRefreshWorkspaces={handleRefreshWorkspacesList}
            />
          )}
          {activeRoute === 'twin' && (
            <BusinessDigitalTwinPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenKnowledgeGraph={openKnowledgeGraph}
              onOpenDecisionMemory={() => setActiveRoute('decisions')}
            />
          )}
          {activeRoute === 'knowledge' && (
            <KnowledgeGraphPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              initialEntityHint={kgFocusHint}
              onClearEntityHint={() => setKgFocusHint(null)}
            />
          )}
          {activeRoute === 'decisions' && (
            <DecisionMemoryPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenKnowledgeGraph={openKnowledgeGraph}
              prefillDraft={decisionPrefill}
              onClearPrefill={() => setDecisionPrefill(null)}
            />
          )}
          {activeRoute === 'data' && (
            <DataCenterPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
            />
          )}
          {activeRoute === 'connectors' && (
            <DataConnectorPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
            />
          )}
          {activeRoute === 'finance' && (
            <FinanceIntelligencePage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenKnowledgeGraph={openKnowledgeGraph}
            />
          )}
          {activeRoute === 'inventory' && (
            <InventoryIntelligencePage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenKnowledgeGraph={openKnowledgeGraph}
            />
          )}
          {activeRoute === 'customers' && (
            <CustomerIntelligencePage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
            />
          )}
          {activeRoute === 'operations' && (
            <OperationsIntelligencePage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenKnowledgeGraph={openKnowledgeGraph}
            />
          )}
          {activeRoute === 'workflows' && (
            <WorkflowBuilderPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
            />
          )}
          {activeRoute === 'risks' && (
            <RiskIntelligencePage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenKnowledgeGraph={openKnowledgeGraph}
              onRecordDecisionFromRisk={(alert) =>
                openDecisionMemoryWithPrefill({
                  title: `Mitigate Risk: ${alert.title}`,
                  category:
                    alert.category === 'FINANCIAL'
                      ? 'FINANCIAL'
                      : alert.category === 'INVENTORY'
                        ? 'INVENTORY'
                        : alert.category === 'CUSTOMER'
                          ? 'CUSTOMER'
                          : 'OPERATIONS',
                  problemStatement: alert.description,
                  expectedOutcomeSummary: alert.recommendedAction,
                  linkedRiskAlertIds: [alert.id],
                })
              }
            />
          )}
          {activeRoute === 'simulator' && (
            <ScenarioSimulatorPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
            />
          )}
          {activeRoute === 'agents' && (
            <AiCommandCenterPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenVoiceAssistant={() => setActiveRoute('voice')}
              onOpenDemoRunner={() => setDemoModalOpen(true)}
              onRecordDecisionFromRecommendation={(rec) =>
                openDecisionMemoryWithPrefill({
                  title: rec.title,
                  category:
                    rec.agentType === 'FINANCE'
                      ? 'FINANCIAL'
                      : rec.agentType === 'INVENTORY'
                        ? 'INVENTORY'
                        : rec.agentType === 'CUSTOMER'
                          ? 'CUSTOMER'
                          : rec.agentType === 'OPERATIONS'
                            ? 'OPERATIONS'
                            : 'STRATEGIC',
                  problemStatement: rec.rationale,
                  expectedOutcomeSummary: rec.proposedAction || rec.rationale,
                  linkedRecommendationIds: [rec.id],
                })
              }
            />
          )}
          {activeRoute === 'voice' && (
            <VoiceAssistantPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
            />
          )}
          {activeRoute === 'insights' && (
            <InsightsPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
              onOpenKnowledgeGraph={openKnowledgeGraph}
            />
          )}
          {activeRoute === 'reports' && (
            <ReportsPage workspace={activeWorkspace} user={user} dataset={dataset} />
          )}
          {activeRoute === 'audit' && <AuditCenterPage dataset={dataset} />}
          {activeRoute === 'settings' && (
            <WorkspaceSettingsPage
              workspace={activeWorkspace}
              user={user}
              role={activeRole}
              dataset={dataset}
              onRefresh={handleRefresh}
            />
          )}
        </>
      )}
    </LayoutShell>
    <GlobalSearchModal
      open={searchOpen}
      onClose={() => setSearchOpen(false)}
      dataset={dataset}
      navItems={NAV_ITEMS.map(({ id, label }) => ({ id, label }))}
      onNavigate={setActiveRoute}
      onOpenKnowledgeGraph={openKnowledgeGraph}
    />
    {activeWorkspace && (
      <>
        <UnifiedAiDrawer
          open={aiDrawerOpen}
          onClose={() => setAiDrawerOpen(false)}
          workspace={activeWorkspace}
          dataset={dataset}
          activeRoute={activeRoute}
          onNavigate={setActiveRoute}
        />
        <NotificationsCenterDrawer
          open={notificationsOpen}
          onClose={() => setNotificationsOpen(false)}
          workspace={activeWorkspace}
          user={user}
          role={activeRole}
          dataset={dataset}
          criticalRiskAlertsOnly={Boolean(preferences.criticalRiskAlertsOnly)}
          onNavigate={setActiveRoute}
          onRefresh={handleRefresh}
        />
        <EcosystemDemoModal
          open={demoModalOpen}
          onClose={() => setDemoModalOpen(false)}
          workspace={activeWorkspace}
          user={user}
          role={activeRole}
          dataset={dataset}
          onNavigate={setActiveRoute}
          onRefresh={handleRefresh}
        />
      </>
    )}
    <UserPreferencesModal
      open={preferencesOpen}
      onClose={() => setPreferencesOpen(false)}
      preferences={preferences}
      onSave={handleSavePreferences}
    />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <NexusWorkspaceApp />
    </ErrorBoundary>
  );
}
