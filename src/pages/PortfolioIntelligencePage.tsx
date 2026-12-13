import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Building2,
  CheckCircle2,
  FlaskConical,
  Globe,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  CompanyPortfolioMetricSnapshot,
  Portfolio,
  PortfolioInsight,
  PortfolioReport,
  PortfolioRole,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from '../lib/apiClient';
import {
  createDemoPortfolioBundle,
  createPortfolio,
  fetchPortfolioBundle,
  fetchUserPortfolios,
  linkWorkspaceToPortfolio,
  loadPortfolioWorkspaceDatasets,
  savePortfolioEvaluationArtifacts,
  updatePortfolioMemberRoleOrStatus,
  updatePortfolioSettings,
  updatePortfolioWorkspaceLinkStatus,
  type PortfolioBundle,
} from '../lib/portfolioService';
import { fetchWorkspaceDataset } from '../lib/workspaceService';

interface Props {
  user: User;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  onSelectWorkspace: (workspaceId: string) => Promise<void>;
  onRefreshWorkspaces: () => Promise<void>;
}

interface PortfolioEvalApiResponse {
  portfolioId: string;
  baseCurrency: string;
  reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
  normalizedBy: 'NONE' | 'REVENUE_RATIO' | 'PER_EMPLOYEE';
  snapshots: CompanyPortfolioMetricSnapshot[];
  normalizedMetrics: Array<{
    workspaceId: string;
    workspaceName: string;
    revenuePerEmployeeBase: number | null;
    profitPerEmployeeBase: number | null;
    expensePerEmployeeBase: number | null;
    operatingMarginPct: number;
    grossMarginPct: number;
    expenseRatioPct: number;
  }>;
  consolidatedReport: Omit<
    PortfolioReport,
    'id' | 'ownerId' | 'authorizedUids' | 'createdBy' | 'createdAt' | 'updatedAt'
  >;
  insights: Array<
    Omit<PortfolioInsight, 'id' | 'ownerId' | 'authorizedUids' | 'createdAt' | 'updatedAt'>
  >;
}

interface PortfolioAiAnswer {
  answer: string;
  keyComparisons: string[];
  sourcesByCompany: Array<{
    workspaceName: string;
    currency: string;
    reportingPeriod: string;
    includedInConsolidated: boolean;
    citedMetrics: string;
  }>;
  calculationNotes: string[];
  limitationsAndCaveats: string;
  modelUsed: string;
}

type PortfolioTab = 'overview' | 'compare' | 'insights' | 'ai' | 'governance';

export function PortfolioIntelligencePage({
  user,
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onRefreshWorkspaces,
}: Props) {
  const [portfolios, setPortfolios] = useState<Portfolio[]>([]);
  const [selectedPortfolioId, setSelectedPortfolioId] = useState<string>('');
  const [bundle, setBundle] = useState<PortfolioBundle | null>(null);
  const [companyDatasets, setCompanyDatasets] = useState<Map<string, WorkspaceDataset>>(new Map());
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState<string[]>([]);
  const [normalizedBy, setNormalizedBy] = useState<'NONE' | 'REVENUE_RATIO' | 'PER_EMPLOYEE'>('NONE');
  const [evalResult, setEvalResult] = useState<PortfolioEvalApiResponse | null>(null);

  const [tab, setTab] = useState<PortfolioTab>('overview');
  const [loading, setLoading] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Portfolio Form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newPfName, setNewPfName] = useState('');
  const [newPfCurrency, setNewPfCurrency] = useState('USD');
  const [newPfPeriod, setNewPfPeriod] = useState<'Monthly' | 'Quarterly' | 'Annual'>('Monthly');
  const [newPfRatesRaw, setNewPfRatesRaw] = useState('USD:1, EUR:1.09');

  // Link Workspace Selector
  const [linkWsId, setLinkWsId] = useState('');

  // FX Editor
  const [fxBaseCurrency, setFxBaseCurrency] = useState('USD');
  const [fxPeriod, setFxPeriod] = useState<'Monthly' | 'Quarterly' | 'Annual'>('Monthly');
  const [fxRatesText, setFxRatesText] = useState('');
  const [fxNote, setFxNote] = useState('');

  // Portfolio Executive AI
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<PortfolioAiAnswer | null>(null);

  const loadAllPortfolios = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchUserPortfolios(user.uid);
      setPortfolios(list);
      if (list.length > 0 && (!selectedPortfolioId || !list.some((p) => p.id === selectedPortfolioId))) {
        setSelectedPortfolioId(list[0].id);
      } else if (list.length === 0) {
        setBundle(null);
        setEvalResult(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load portfolios.');
    } finally {
      setLoading(false);
    }
  }, [selectedPortfolioId, user.uid]);

  useEffect(() => {
    void loadAllPortfolios();
  }, [loadAllPortfolios]);

  const loadSelectedPortfolio = useCallback(
    async (pfId: string) => {
      if (!pfId) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const b = await fetchPortfolioBundle(pfId, user.uid);
        setBundle(b);
        setFxBaseCurrency(b.portfolio.baseCurrency);
        setFxPeriod(b.portfolio.reportingPeriod);
        setFxRatesText(
          Object.entries(b.portfolio.exchangeRates || {})
            .map(([k, v]) => `${k}:${v}`)
            .join(', '),
        );
        setFxNote(b.portfolio.fxMethodologyNote);

        const loaded = await loadPortfolioWorkspaceDatasets(b.workspaceAccess, user.uid);
        const dsMap = new Map<string, WorkspaceDataset>();
        const activeIds: string[] = [];
        for (const item of loaded) {
          dsMap.set(item.access.workspaceId, item.dataset);
          activeIds.push(item.access.workspaceId);
        }
        setCompanyDatasets(dsMap);
        setSelectedWorkspaceIds(activeIds);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load portfolio details.');
      } finally {
        setLoading(false);
      }
    },
    [user.uid],
  );

  useEffect(() => {
    if (selectedPortfolioId) {
      void loadSelectedPortfolio(selectedPortfolioId);
    }
  }, [loadSelectedPortfolio, selectedPortfolioId]);

  const currentMember = useMemo(
    () => bundle?.members.find((m) => m.uid === user.uid) || null,
    [bundle, user.uid],
  );
  const canAdminPortfolio =
    currentMember?.role === 'PORTFOLIO_OWNER' || currentMember?.role === 'PORTFOLIO_ADMIN';
  const canAnalyzePortfolio =
    currentMember?.role === 'PORTFOLIO_OWNER' ||
    currentMember?.role === 'PORTFOLIO_ADMIN' ||
    currentMember?.role === 'COMPANY_ADMIN' ||
    currentMember?.role === 'COMPANY_ANALYST';

  const runServerEvaluation = useCallback(
    async (
      pf: Portfolio,
      wsIds: string[],
      norm: 'NONE' | 'REVENUE_RATIO' | 'PER_EMPLOYEE',
    ) => {
      if (!bundle || wsIds.length === 0) {
        setEvalResult(null);
        return;
      }
      const companies = wsIds
        .map((wsId) => {
          const access = bundle.workspaceAccess.find((a) => a.workspaceId === wsId && a.status === 'ACTIVE');
          const dataset = companyDatasets.get(wsId);
          if (!access || !dataset) return null;
          return {
            workspaceId: access.workspaceId,
            workspaceName: access.workspaceName,
            industry: access.industry,
            currency: access.currency,
            reportingPeriod: access.reportingPeriod,
            employeeCount: access.employeeCount,
            isDemo: access.isDemo,
            dataset,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (companies.length === 0) {
        setEvalResult(null);
        return;
      }

      setEvaluating(true);
      setErrorMsg(null);
      try {
        const res = await apiPost<PortfolioEvalApiResponse>('/api/portfolio/evaluate', {
          portfolio: pf,
          companies,
          normalizedBy: norm,
        });
        setEvalResult(res);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Portfolio evaluation failed.');
      } finally {
        setEvaluating(false);
      }
    },
    [bundle, companyDatasets],
  );

  useEffect(() => {
    if (bundle && selectedWorkspaceIds.length > 0 && companyDatasets.size > 0) {
      void runServerEvaluation(bundle.portfolio, selectedWorkspaceIds, normalizedBy);
    }
  }, [bundle, companyDatasets, normalizedBy, runServerEvaluation, selectedWorkspaceIds]);

  const parseExchangeRatesInput = (raw: string, base: string): Record<string, number> => {
    const out: Record<string, number> = { [base.toUpperCase()]: 1 };
    for (const part of raw.split(',')) {
      const [cur, val] = part.split(':').map((s) => s.trim());
      if (cur && val && /^[A-Za-z]{3,6}$/.test(cur)) {
        const num = Number(val);
        if (Number.isFinite(num) && num > 0) {
          out[cur.toUpperCase()] = num;
        }
      }
    }
    return out;
  };

  const handleLaunchDemoPortfolio = async () => {
    setSeedingDemo(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await createDemoPortfolioBundle(user);
      await onRefreshWorkspaces();
      await loadAllPortfolios();
      setSelectedPortfolioId(res.portfolio.id);
      setNotice(
        'Provisioned Multi-Company Demo Portfolio with 4 independent demo businesses (Retail USD, Manufacturing USD, Logistics EUR, E-commerce GBP Quarterly).',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create demo portfolio.');
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleCreatePortfolio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPfName.trim()) return;
    setErrorMsg(null);
    try {
      const baseCur = newPfCurrency.trim().toUpperCase() || 'USD';
      const pf = await createPortfolio(user, {
        name: newPfName.trim(),
        description: 'Executive multi-company portfolio',
        baseCurrency: baseCur,
        reportingPeriod: newPfPeriod,
        exchangeRates: parseExchangeRatesInput(newPfRatesRaw, baseCur),
        isDemo: false,
      });
      setShowCreateForm(false);
      setNewPfName('');
      await loadAllPortfolios();
      setSelectedPortfolioId(pf.id);
      setNotice(`Created portfolio "${pf.name}". Link authorized workspaces below to begin consolidating.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create portfolio.');
    }
  };

  const handleLinkWorkspace = async () => {
    if (!bundle || !linkWsId) return;
    const targetWs = workspaces.find((w) => w.id === linkWsId);
    if (!targetWs) return;
    setErrorMsg(null);
    try {
      const ds = await fetchWorkspaceDataset(targetWs.id, user.uid);
      await linkWorkspaceToPortfolio(bundle.portfolio, user, targetWs, ds);
      setLinkWsId('');
      setNotice(`Linked "${targetWs.name}" to portfolio "${bundle.portfolio.name}".`);
      await loadSelectedPortfolio(bundle.portfolio.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to link workspace.');
    }
  };

  const handleSaveFxSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle) return;
    setErrorMsg(null);
    try {
      const base = fxBaseCurrency.trim().toUpperCase() || 'USD';
      const rates = parseExchangeRatesInput(fxRatesText, base);
      await updatePortfolioSettings(bundle.portfolio, user, {
        baseCurrency: base,
        reportingPeriod: fxPeriod,
        exchangeRates: rates,
        fxMethodologyNote: fxNote,
      });
      setNotice('Updated portfolio currency/period policy and documented FX rates.');
      await loadSelectedPortfolio(bundle.portfolio.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save portfolio settings.');
    }
  };

  const handleSaveSnapshot = async () => {
    if (!bundle || !evalResult) return;
    setErrorMsg(null);
    try {
      await savePortfolioEvaluationArtifacts(
        bundle.portfolio,
        user,
        evalResult.consolidatedReport,
        evalResult.insights,
        {
          title: `Comparison (${evalResult.snapshots.length} Companies)`,
          workspaceIds: selectedWorkspaceIds,
          normalizedBy,
          snapshots: evalResult.snapshots,
        },
      );
      setNotice('Saved consolidated portfolio report, comparison snapshot, and cross-company insights.');
      await loadSelectedPortfolio(bundle.portfolio.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save portfolio snapshot.');
    }
  };

  const handleAskPortfolioAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle || !aiQuestion.trim()) return;
    const companies = selectedWorkspaceIds
      .map((wsId) => {
        const access = bundle.workspaceAccess.find((a) => a.workspaceId === wsId && a.status === 'ACTIVE');
        const dataset = companyDatasets.get(wsId);
        if (!access || !dataset) return null;
        return {
          workspaceId: access.workspaceId,
          workspaceName: access.workspaceName,
          industry: access.industry,
          currency: access.currency,
          reportingPeriod: access.reportingPeriod,
          employeeCount: access.employeeCount,
          isDemo: access.isDemo,
          dataset,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (companies.length === 0) {
      setErrorMsg('Select at least one active company workspace before querying the Portfolio AI Agent.');
      return;
    }

    setAiLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiPost<{ answer: PortfolioAiAnswer }>('/api/portfolio/ask', {
        portfolio: bundle.portfolio,
        companies,
        question: aiQuestion.trim(),
      });
      setAiAnswer(res.answer);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Portfolio Executive AI query failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const unlinkedWorkspaces = useMemo(() => {
    if (!bundle) return workspaces;
    const linked = new Set(bundle.workspaceAccess.filter((a) => a.status === 'ACTIVE').map((a) => a.workspaceId));
    return workspaces.filter((w) => !linked.has(w.id));
  }, [bundle, workspaces]);

  const chartSeries = useMemo(() => {
    if (!evalResult) return [];
    return evalResult.snapshots.map((s) => {
      const normRow = evalResult.normalizedMetrics.find((n) => n.workspaceId === s.workspaceId);
      if (normalizedBy === 'PER_EMPLOYEE') {
        return {
          name: s.workspaceName.replace(' (Demo)', '').slice(0, 18),
          revenue: normRow?.revenuePerEmployeeBase ?? 0,
          profit: normRow?.profitPerEmployeeBase ?? 0,
          marginPct: s.nativeMetrics.operatingMarginPct,
          opexRatioPct: s.nativeMetrics.expenseRatioPct,
        };
      }
      if (normalizedBy === 'REVENUE_RATIO') {
        return {
          name: s.workspaceName.replace(' (Demo)', '').slice(0, 18),
          revenue: 100,
          profit: s.nativeMetrics.operatingMarginPct,
          marginPct: s.nativeMetrics.operatingMarginPct,
          opexRatioPct: s.nativeMetrics.expenseRatioPct,
        };
      }
      return {
        name: s.workspaceName.replace(' (Demo)', '').slice(0, 18),
        revenue: s.convertedToBase.revenue ?? s.nativeMetrics.revenue,
        profit: s.convertedToBase.operatingProfit ?? s.nativeMetrics.operatingProfit,
        marginPct: s.nativeMetrics.operatingMarginPct,
        opexRatioPct: s.nativeMetrics.expenseRatioPct,
      };
    });
  }, [evalResult, normalizedBy]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Multi-Company Portfolio Intelligence
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Monitor, compare, and govern multiple independent businesses from a single executive
            layer without merging underlying company records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {portfolios.length > 0 && (
            <select
              aria-label="Select Portfolio"
              value={selectedPortfolioId}
              onChange={(e) => setSelectedPortfolioId(e.target.value)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
            >
              {portfolios.map((pf) => (
                <option key={pf.id} value={pf.id}>
                  {pf.name} ({pf.baseCurrency} · {pf.reportingPeriod})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Portfolio</span>
          </button>

          <button
            type="button"
            disabled={seedingDemo}
            onClick={handleLaunchDemoPortfolio}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>{seedingDemo ? 'Seeding 4 Demo Companies...' : 'Launch Multi-Company Demo'}</span>
          </button>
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

      {notice && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {showCreateForm && (
        <form
          onSubmit={handleCreatePortfolio}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Portfolio Name
            </label>
            <input
              type="text"
              required
              maxLength={140}
              value={newPfName}
              onChange={(e) => setNewPfName(e.target.value)}
              placeholder="e.g. North America Holdings"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Base Currency
            </label>
            <input
              type="text"
              maxLength={6}
              value={newPfCurrency}
              onChange={(e) => setNewPfCurrency(e.target.value.toUpperCase())}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Standard Period
            </label>
            <select
              value={newPfPeriod}
              onChange={(e) => setNewPfPeriod(e.target.value as 'Monthly' | 'Quarterly' | 'Annual')}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="Monthly">Monthly</option>
              <option value="Quarterly">Quarterly</option>
              <option value="Annual">Annual</option>
            </select>
          </div>
          <div className="flex gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                FX Rates (to Base)
              </label>
              <input
                type="text"
                value={newPfRatesRaw}
                onChange={(e) => setNewPfRatesRaw(e.target.value)}
                placeholder="USD:1, EUR:1.09"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer self-end"
            >
              Create
            </button>
          </div>
        </form>
      )}

      {!loading && portfolios.length === 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-4 max-w-2xl mx-auto">
          <Building2 className="w-10 h-10 text-indigo-600 mx-auto" />
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
            No Multi-Company Portfolios Created Yet
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Create an executive portfolio to link existing workspaces under strict RBAC, or launch
            our clearly labeled Multi-Company Demo Portfolio spanning Retail (USD), Manufacturing
            (USD), Logistics (EUR), and E-commerce (GBP Quarterly).
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={seedingDemo}
              onClick={handleLaunchDemoPortfolio}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              <FlaskConical className="w-4 h-4" />
              <span>{seedingDemo ? 'Provisioning Demo Portfolio...' : 'Launch Multi-Company Demo Portfolio'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Create Custom Portfolio
            </button>
          </div>
        </div>
      )}

      {bundle && (
        <>
          {/* Portfolio Metadata & Navigation Tabs */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white text-sm">
                    {bundle.portfolio.name}
                  </span>
                  {bundle.portfolio.isDemo && (
                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      Synthetic Multi-Company Demo
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Base Currency: {bundle.portfolio.baseCurrency} · Period: {bundle.portfolio.reportingPeriod} · Your Role:{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    {currentMember?.role || 'MEMBER'}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canAnalyzePortfolio && (
                  <button
                    type="button"
                    disabled={!evalResult}
                    onClick={handleSaveSnapshot}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Save Consolidated Report</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={evaluating}
                  onClick={() =>
                    void runServerEvaluation(bundle.portfolio, selectedWorkspaceIds, normalizedBy)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${evaluating ? 'animate-spin' : ''}`} />
                  <span>Recalculate</span>
                </button>
              </div>
            </div>

            {/* Company Scope Selector */}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                Active Scope:
              </span>
              {bundle.workspaceAccess
                .filter((a) => a.status === 'ACTIVE')
                .map((acc) => {
                  const checked = selectedWorkspaceIds.includes(acc.workspaceId);
                  return (
                    <button
                      key={acc.workspaceId}
                      type="button"
                      onClick={() => {
                        setSelectedWorkspaceIds((prev) =>
                          checked
                            ? prev.filter((id) => id !== acc.workspaceId)
                            : [...prev, acc.workspaceId],
                        );
                      }}
                      className={`px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer ${
                        checked
                          ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700 text-indigo-800 dark:text-indigo-200 font-medium'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {acc.workspaceName} ({acc.currency})
                    </button>
                  );
                })}
            </div>

            {/* Tabs */}
            <div className="flex flex-wrap gap-1 border-t border-slate-100 dark:border-slate-800 pt-3">
              {(
                [
                  ['overview', 'Consolidated Dashboard'],
                  ['compare', 'Comparative Analytics'],
                  ['insights', `Cross-Company Insights (${evalResult?.insights.length || 0})`],
                  ['ai', 'Portfolio Executive AI'],
                  ['governance', 'Access & Audit Log'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                    tab === id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Compatibility Warning Banner */}
          {evalResult && evalResult.consolidatedReport.excludedWorkspaces.length > 0 && (
            <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Currency / Period Compatibility Guard Active</span>
              </div>
              <p>
                To prevent mixing incompatible currencies or reporting intervals, the following
                selected workspaces were excluded from consolidated totals:
              </p>
              <ul className="list-disc pl-5 space-y-0.5">
                {evalResult.consolidatedReport.excludedWorkspaces.map((ex) => (
                  <li key={ex.workspaceId}>
                    <strong>{ex.workspaceName}</strong>: {ex.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {tab === 'overview' && evalResult && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: `Consolidated Revenue (${evalResult.baseCurrency})`,
                    value: `${evalResult.baseCurrency} ${Math.round(evalResult.consolidatedReport.totalRevenueBase).toLocaleString()}`,
                    sub: `${evalResult.consolidatedReport.includedWorkspaceIds.length} compatible companies`,
                  },
                  {
                    label: `Consolidated OpEx (${evalResult.baseCurrency})`,
                    value: `${evalResult.baseCurrency} ${Math.round(evalResult.consolidatedReport.totalOperatingExpensesBase).toLocaleString()}`,
                    sub: `${evalResult.reportingPeriod} basis`,
                  },
                  {
                    label: `Consolidated Op Profit (${evalResult.baseCurrency})`,
                    value: `${evalResult.baseCurrency} ${Math.round(evalResult.consolidatedReport.totalOperatingProfitBase).toLocaleString()}`,
                    sub: `Weighted Margin: ${evalResult.consolidatedReport.weightedOperatingMarginPct}%`,
                  },
                  {
                    label: `Combined Cash / Open Risks`,
                    value:
                      evalResult.consolidatedReport.totalCashBase !== null
                        ? `${evalResult.baseCurrency} ${Math.round(evalResult.consolidatedReport.totalCashBase).toLocaleString()}`
                        : 'Partial / N/A',
                    sub: `${evalResult.consolidatedReport.totalOpenRisks} active risks · AR Overdue: ${evalResult.baseCurrency} ${Math.round(evalResult.consolidatedReport.totalOverdueReceivablesBase).toLocaleString()}`,
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1"
                  >
                    <div className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</div>
                    <div className="text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
                      {kpi.value}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{kpi.sub}</div>
                  </div>
                ))}
              </div>

              {/* Subsidiary Matrix with Switch Action */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Subsidiary & Workspace Breakdown
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Each business workspace maintains isolated data. Click Open Workspace to switch
                      directly into that company.
                    </p>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {bundle.portfolio.fxMethodologyNote}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Company</th>
                        <th className="px-4 py-2.5 font-medium">Industry / Period</th>
                        <th className="px-4 py-2.5 font-medium text-right">Native Revenue</th>
                        <th className="px-4 py-2.5 font-medium text-right">
                          Base ({evalResult.baseCurrency})
                        </th>
                        <th className="px-4 py-2.5 font-medium text-right">Op Margin</th>
                        <th className="px-4 py-2.5 font-medium text-right">Supplier SLA</th>
                        <th className="px-4 py-2.5 font-medium text-right">Risks</th>
                        <th className="px-4 py-2.5 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {evalResult.snapshots.map((s) => (
                        <tr key={s.workspaceId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {s.workspaceName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {s.currency} · FX: {s.fxRateToBase ?? 'Not Set'}
                              {s.exclusionReason ? ` · Excluded: ${s.exclusionReason}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            {s.industry} · {s.reportingPeriod}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums font-medium text-slate-900 dark:text-white">
                            {s.currency} {Math.round(s.nativeMetrics.revenue).toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {s.convertedToBase.revenue !== null
                              ? `${evalResult.baseCurrency} ${Math.round(s.convertedToBase.revenue).toLocaleString()}`
                              : 'Excluded'}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {s.nativeMetrics.operatingMarginPct}%
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {s.nativeMetrics.supplierOnTimeRatePct}%
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {s.nativeMetrics.openRiskCount} ({s.nativeMetrics.maxRiskScore}/100)
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void onSelectWorkspace(s.workspaceId)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                                activeWorkspace?.id === s.workspaceId
                                  ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
                                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <span>{activeWorkspace?.id === s.workspaceId ? 'Active' : 'Open'}</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: COMPARATIVE ANALYTICS */}
          {tab === 'compare' && evalResult && (
            <div className="space-y-6">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                  <span>Scale Normalization Mode:</span>
                </div>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-xs">
                  {(
                    [
                      ['NONE', `Absolute (${evalResult.baseCurrency})`],
                      ['REVENUE_RATIO', 'Margin & Cost Ratio (%)'],
                      ['PER_EMPLOYEE', `Per Employee (${evalResult.baseCurrency})`],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setNormalizedBy(val)}
                      className={`px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                        normalizedBy === val
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {normalizedBy === 'PER_EMPLOYEE'
                      ? `Revenue & Profit per Employee (${evalResult.baseCurrency})`
                      : normalizedBy === 'REVENUE_RATIO'
                        ? 'Normalized Revenue Index vs Operating Profit (%)'
                        : `Revenue vs Operating Profit (${evalResult.baseCurrency})`}
                  </h3>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartSeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#94A3B8" opacity={0.2} />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="revenue" name="Revenue" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="profit" name="Operating Profit" fill="#10B981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Operating Margin vs Expense Ratio (%)
                  </h3>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartSeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#94A3B8" opacity={0.2} />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="marginPct" name="Operating Margin %" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="opexRatioPct" name="OpEx Ratio %" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: CROSS-COMPANY INSIGHTS */}
          {tab === 'insights' && evalResult && (
            <div className="space-y-4">
              {evalResult.insights.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
                  No shared cross-company risk or efficiency patterns detected across at least 2 selected companies.
                </div>
              ) : (
                evalResult.insights.map((ins, idx) => (
                  <div
                    key={`${ins.category}-${idx}`}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                        {ins.category.replace('_', ' ')}
                      </span>
                      <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                        Severity: {ins.severity}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {ins.title}
                    </h3>
                    <p className="text-xs text-slate-700 dark:text-slate-300">{ins.patternSummary}</p>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Affected companies: {ins.affectedWorkspaceNames.join(', ')}
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                      <strong>Correlation vs Causation Caveat:</strong> {ins.causationCaveat}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: PORTFOLIO EXECUTIVE AI */}
          {tab === 'ai' && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
              <div className="flex items-start gap-3">
                <Bot className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Portfolio Executive Intelligence Agent
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Answers cross-company executive questions grounded strictly in your authorized
                    workspaces, noting native currencies, FX conversions, and period exclusions.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  'Compare profitability and operating expense efficiency across all companies.',
                  'Which subsidiary poses the biggest supplier and inventory risk right now?',
                  'Explain why certain workspaces are excluded from consolidated USD totals.',
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setAiQuestion(q)}
                    className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAskPortfolioAi} className="flex gap-2">
                <input
                  type="text"
                  maxLength={1000}
                  value={aiQuestion}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  placeholder="Ask across authorized portfolio companies..."
                  className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={aiLoading || !aiQuestion.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{aiLoading ? 'Analyzing...' : 'Ask Portfolio Agent'}</span>
                </button>
              </form>

              {aiAnswer && (
                <div className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-4">
                  <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                    {aiAnswer.answer}
                  </p>
                  {aiAnswer.keyComparisons.length > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Key Cross-Company Comparisons
                      </h4>
                      <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                        {aiAnswer.keyComparisons.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiAnswer.sourcesByCompany.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {aiAnswer.sourcesByCompany.map((src, i) => (
                        <div
                          key={i}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {src.workspaceName} ({src.currency} · {src.reportingPeriod})
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {src.includedInConsolidated ? 'Included in Base Consolidation' : 'Native Reporting Only'}
                          </div>
                          <div className="text-[11px] text-slate-700 dark:text-slate-300">
                            {src.citedMetrics}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    <strong>Limitations & Caveats:</strong> {aiAnswer.limitationsAndCaveats}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: GOVERNANCE, FX SETTINGS & AUDIT LOG */}
          {tab === 'governance' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Link Workspaces + FX Rate Editor */}
              <div className="space-y-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Link2 className="w-4 h-4 text-indigo-600" />
                    <span>Company Workspace Associations</span>
                  </div>
                  {canAdminPortfolio && (
                    <div className="flex gap-2">
                      <select
                        value={linkWsId}
                        onChange={(e) => setLinkWsId(e.target.value)}
                        className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Select authorized workspace to link...</option>
                        {unlinkedWorkspaces.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({w.currency || 'USD'})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!linkWsId}
                        onClick={() => void handleLinkWorkspace()}
                        className="px-3 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                      >
                        Link
                      </button>
                    </div>
                  )}

                  <div className="space-y-2">
                    {bundle.workspaceAccess.map((acc) => (
                      <div
                        key={acc.workspaceId}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div>
                          <div className="font-medium text-slate-900 dark:text-white">
                            {acc.workspaceName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {acc.currency} · {acc.reportingPeriod} · Status: {acc.status}
                          </div>
                        </div>
                        {canAdminPortfolio && (
                          <button
                            type="button"
                            onClick={async () => {
                              await updatePortfolioWorkspaceLinkStatus(
                                bundle.portfolio,
                                user,
                                acc.workspaceId,
                                acc.status === 'ACTIVE' ? 'REVOKED' : 'ACTIVE',
                              );
                              await loadSelectedPortfolio(bundle.portfolio.id);
                            }}
                            className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {acc.status === 'ACTIVE' ? 'Revoke Link' : 'Restore Link'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <form
                  onSubmit={handleSaveFxSettings}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <Globe className="w-4 h-4 text-indigo-600" />
                    <span>FX Conversion & Reporting Period Policy</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Base Currency
                      </label>
                      <input
                        type="text"
                        disabled={!canAdminPortfolio}
                        value={fxBaseCurrency}
                        onChange={(e) => setFxBaseCurrency(e.target.value.toUpperCase())}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Consolidated Period
                      </label>
                      <select
                        disabled={!canAdminPortfolio}
                        value={fxPeriod}
                        onChange={(e) => setFxPeriod(e.target.value as 'Monthly' | 'Quarterly' | 'Annual')}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="Monthly">Monthly</option>
                        <option value="Quarterly">Quarterly</option>
                        <option value="Annual">Annual</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Documented FX Rates (SourceCurrency:MultiplierToBase)
                    </label>
                    <input
                      type="text"
                      disabled={!canAdminPortfolio}
                      value={fxRatesText}
                      onChange={(e) => setFxRatesText(e.target.value)}
                      placeholder="USD:1, EUR:1.09"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Methodology Note
                    </label>
                    <textarea
                      rows={2}
                      disabled={!canAdminPortfolio}
                      value={fxNote}
                      onChange={(e) => setFxNote(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  {canAdminPortfolio && (
                    <button
                      type="submit"
                      className="px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
                    >
                      Update FX & Period Policy
                    </button>
                  )}
                </form>
              </div>

              {/* Members RBAC + Audit Log */}
              <div className="space-y-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <ShieldCheck className="w-4 h-4 text-indigo-600" />
                    <span>Portfolio Role-Based Access Control</span>
                  </div>
                  <div className="space-y-2">
                    {bundle.members.map((m) => (
                      <div
                        key={m.uid}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-slate-900 dark:text-white">
                              {m.displayName} ({m.email})
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Role: {m.role} · Status: {m.status}
                            </div>
                          </div>
                          {canAdminPortfolio && m.uid !== user.uid && (
                            <select
                              value={m.role}
                              onChange={async (e) => {
                                await updatePortfolioMemberRoleOrStatus(bundle.portfolio, user, m.uid, {
                                  role: e.target.value as PortfolioRole,
                                  assignedWorkspaceIds: m.assignedWorkspaceIds,
                                  status: m.status,
                                });
                                await loadSelectedPortfolio(bundle.portfolio.id);
                              }}
                              className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="PORTFOLIO_ADMIN">PORTFOLIO_ADMIN</option>
                              <option value="COMPANY_ADMIN">COMPANY_ADMIN</option>
                              <option value="COMPANY_ANALYST">COMPANY_ANALYST</option>
                              <option value="COMPANY_VIEWER">COMPANY_VIEWER</option>
                            </select>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Portfolio Audit Trail ({bundle.auditLogs.length})
                  </h3>
                  <div className="max-h-72 overflow-y-auto space-y-2">
                    {bundle.auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            {log.actionType}
                          </span>
                          <span>{log.actorEmail}</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300">{log.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
