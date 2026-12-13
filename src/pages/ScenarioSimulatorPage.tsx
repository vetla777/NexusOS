import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { deleteDoc, doc } from 'firebase/firestore';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Info,
  Play,
  Save,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  ForecastPoint,
  Scenario,
  SimulationParameters,
  SimulationSnapshot,
  UserRole,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { db } from '../lib/firebase';
import { apiPost } from '../lib/apiClient';
import { formatCurrency } from '../lib/industryConfig';
import { makeId, saveWorkspaceDocument, writeAuditLog } from '../lib/workspaceService';
import { emitWorkspaceEvent } from '../lib/eventBusService';

interface SensitivityCase {
  label: string;
  volumeChangePct: number;
  projectedRevenue: number;
  projectedGrossProfit: number;
  projectedOperatingProfit: number;
  operatingProfitDelta: number;
}

interface StructuredExplanation {
  summary: string;
  whatChanged: string;
  whyItChanged: string;
  assumptionsUsed: string[];
  largestImpactVariables: string[];
  additionalInformationNeeded: string[];
}

interface SimApiResponse {
  normalizedParameters: Required<SimulationParameters>;
  baseline: SimulationSnapshot;
  projected: SimulationSnapshot;
  deltas: {
    revenueDelta: number;
    revenueDeltaPct: number | null;
    cogsDelta: number;
    cogsDeltaPct: number | null;
    grossProfitDelta: number;
    grossProfitDeltaPct: number | null;
    operatingExpensesDelta: number;
    operatingExpensesDeltaPct: number | null;
    marketingExpensesDelta: number;
    employeeExpensesDelta: number;
    operatingProfitDelta: number;
    operatingProfitDeltaPct: number | null;
    inventoryValueDelta: number;
    inventoryValueDeltaPct: number | null;
    workingCapitalNeedDelta: number;
    unitsSoldDelta: number;
    unitsSoldDeltaPct: number | null;
    cashPositionDelta: number | null;
    cashPositionDeltaPct: number | null;
  };
  assumptions: string[];
  missingAssumptions: string[];
  limitations: string[];
  sensitivityCases: SensitivityCase[];
  largestDrivers: Array<{ variable: string; impactAmount: number; note: string }>;
  aiExplanation?: string;
  structuredExplanation?: StructuredExplanation | null;
  aiError?: string | null;
}

interface EnhancedForecastPoint extends ForecastPoint {
  fitted?: number | null;
}

interface ForecastApiResponse {
  metric: string;
  requestedMethod: string;
  method: string;
  horizonMonths: number;
  dataPointsCount: number;
  insufficientData: boolean;
  seasonalAvailable: boolean;
  series: EnhancedForecastPoint[];
  limitations: string;
}

const DEFAULT_PARAMS: Required<SimulationParameters> = {
  priceChangePct: 10,
  volumeChangePct: 0,
  demandElasticity: 0,
  unitCostChangePct: 0,
  opexChangePct: 0,
  marketingExpenseChangePct: 0,
  employeeExpenseChangePct: 0,
  inventoryPurchaseChangePct: 0,
  inventoryReorderQtyChangePct: 0,
  supplierLeadTimeDeltaDays: 0,
  expansionCost: 0,
  newProductMonthlyRevenue: 0,
  newProductMarginPct: 45,
  newLocationMonthlyRevenue: 0,
  newLocationMonthlyOpex: 0,
};

function formatPctDelta(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${val > 0 ? '+' : ''}${val.toFixed(1)}%`;
}

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

export function ScenarioSimulatorPage({ workspace, user, role, dataset, onRefresh }: Props) {
  const currency = dataset.profile?.currency || workspace.currency || 'USD';
  const canAnalyze = role === 'ADMIN' || role === 'OWNER' || role === 'ANALYST';

  const [tab, setTab] = useState<'whatif' | 'compare' | 'forecast'>('whatif');
  const [scenarioName, setScenarioName] = useState('Price +10% (Constant Volume)');
  const [params, setParams] = useState<Required<SimulationParameters>>(DEFAULT_PARAMS);
  const [includeAi, setIncludeAi] = useState(true);
  const [simLoading, setSimLoading] = useState(false);
  const [savingSim, setSavingSim] = useState(false);
  const [simResult, setSimResult] = useState<SimApiResponse | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  // Side-by-side comparison selection (max 5)
  const [selectedScenarioIds, setSelectedScenarioIds] = useState<string[]>([]);

  useEffect(() => {
    setSelectedScenarioIds((prev) => {
      const validIds = new Set(dataset.scenarios.map((s) => s.id));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept.slice(0, 5);
      return dataset.scenarios.slice(0, 5).map((s) => s.id);
    });
  }, [dataset.scenarios]);

  // Forecast state
  const [forecastMetric, setForecastMetric] = useState<
    'revenue' | 'operatingExpenses' | 'demandUnits' | 'cashRequirement'
  >('revenue');
  const [forecastMethod, setForecastMethod] = useState<
    'auto' | 'moving_average' | 'linear_trend' | 'seasonal'
  >('auto');
  const [horizonMonths, setHorizonMonths] = useState(3);
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastResult, setForecastResult] = useState<ForecastApiResponse | null>(null);
  const [forecastError, setForecastError] = useState<string | null>(null);

  const applyPreset = (name: string, patch: Partial<SimulationParameters>) => {
    setScenarioName(name);
    setParams({ ...DEFAULT_PARAMS, priceChangePct: 0, ...patch });
  };

  const executeSimulation = async (
    overrideParams?: Required<SimulationParameters>,
    overrideName?: string,
  ) => {
    const activeParams = overrideParams || params;
    const activeName = overrideName || scenarioName;
    setSimLoading(true);
    setSimError(null);
    try {
      const res = await apiPost<SimApiResponse>('/api/simulate', {
        workspaceId: workspace.id,
        scenarioName: activeName,
        parameters: activeParams,
        dataset,
        includeAiExplanation: includeAi,
      });
      setSimResult(res);
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'SCENARIO_SIMULATED',
        activeName,
        `Executed deterministic scenario "${activeName}" (Price ${activeParams.priceChangePct}%, Vol ${activeParams.volumeChangePct}%, UnitCost ${activeParams.unitCostChangePct}%, Opex ${activeParams.opexChangePct}%)`,
      );
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setSimLoading(false);
    }
  };

  const handleSaveScenario = async () => {
    if (!simResult || !canAnalyze) return;
    setSavingSim(true);
    setSimError(null);
    try {
      const id = makeId('scen');
      const explanationSummary = simResult.structuredExplanation
        ? `${simResult.structuredExplanation.summary} | What Changed: ${simResult.structuredExplanation.whatChanged} | Why: ${simResult.structuredExplanation.whyItChanged}`
        : simResult.aiExplanation || '';

      await saveWorkspaceDocument(workspace, 'scenarios', id, {
        name: (scenarioName.trim() || 'Saved Scenario').slice(0, 160),
        parameters: simResult.normalizedParameters,
        baseline: simResult.baseline,
        projected: simResult.projected,
        assumptions: simResult.assumptions.slice(0, 20),
        limitations: simResult.limitations.slice(0, 20),
        aiExplanation: explanationSummary.slice(0, 4000),
        createdBy: user.uid,
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'SCENARIO_SAVED',
        id,
        `Saved scenario "${scenarioName}" to workspace`,
      );
      void emitWorkspaceEvent({
        workspace,
        user,
        dataset,
        eventType: 'scenario.completed',
        sourceEntity: 'Scenario',
        sourceEntityId: id,
        idempotencyKey: `${workspace.id}:scenario:${id}`,
        payload: {
          name: scenarioName.trim() || 'Saved Scenario',
          projectedNetProfit: simResult.projected.operatingProfit,
          projectedRevenue: simResult.projected.revenue,
        },
      });
      await onRefresh();
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Unable to save scenario.');
    } finally {
      setSavingSim(false);
    }
  };

  const handleDeleteScenario = async (scen: Scenario) => {
    if (!canAnalyze) return;
    setSimError(null);
    try {
      await deleteDoc(doc(db, 'workspaces', workspace.id, 'scenarios', scen.id));
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'SCENARIO_DELETED',
        scen.id,
        `Deleted saved scenario "${scen.name}"`,
      );
      await onRefresh();
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Unable to delete scenario.');
    }
  };

  const toggleScenarioCompare = (id: string) => {
    setSelectedScenarioIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 5) return prev;
      return [...prev, id];
    });
  };

  const handleRunForecast = async () => {
    setForecastLoading(true);
    setForecastError(null);
    try {
      const res = await apiPost<ForecastApiResponse>('/api/forecast', {
        workspaceId: workspace.id,
        metric: forecastMetric,
        method: forecastMethod,
        horizonMonths,
        dataset,
      });
      setForecastResult(res);

      if (canAnalyze && res.series.length > 0) {
        const id = makeId('fcst');
        await saveWorkspaceDocument(workspace, 'forecasts', id, {
          metric: res.metric.slice(0, 64),
          method: res.method.slice(0, 120),
          horizonMonths: res.horizonMonths,
          dataPointsCount: res.dataPointsCount,
          series: res.series.slice(0, 60),
          limitations: res.limitations.slice(0, 1000),
        });
        await writeAuditLog(
          workspace.id,
          user,
          workspace.authorizedUids,
          'FORECAST_GENERATED',
          id,
          `Generated ${res.horizonMonths}-month ${res.metric} forecast (${res.method})`,
        );
        await onRefresh();
      }
    } catch (err) {
      setForecastError(err instanceof Error ? err.message : 'Forecast failed.');
    } finally {
      setForecastLoading(false);
    }
  };

  const comparisonChartData = simResult
    ? [
        { metric: 'Revenue', Baseline: simResult.baseline.revenue, Scenario: simResult.projected.revenue },
        { metric: 'COGS', Baseline: simResult.baseline.cogs, Scenario: simResult.projected.cogs },
        { metric: 'Gross Profit', Baseline: simResult.baseline.grossProfit, Scenario: simResult.projected.grossProfit },
        { metric: 'Opex', Baseline: simResult.baseline.operatingExpenses, Scenario: simResult.projected.operatingExpenses },
        { metric: 'Op. Profit', Baseline: simResult.baseline.operatingProfit, Scenario: simResult.projected.operatingProfit },
      ]
    : [];

  const expenseComparisonData = simResult
    ? [
        {
          category: 'Payroll',
          Baseline: simResult.baseline.employeeExpenses,
          Scenario: simResult.projected.employeeExpenses,
        },
        {
          category: 'Marketing',
          Baseline: simResult.baseline.marketingExpenses || 0,
          Scenario: simResult.projected.marketingExpenses || 0,
        },
        {
          category: 'Other Opex',
          Baseline: Math.max(
            0,
            simResult.baseline.operatingExpenses -
              simResult.baseline.employeeExpenses -
              (simResult.baseline.marketingExpenses || 0),
          ),
          Scenario: Math.max(
            0,
            simResult.projected.operatingExpenses -
              simResult.projected.employeeExpenses -
              (simResult.projected.marketingExpenses || 0) -
              (simResult.projected.expansionCost || 0),
          ),
        },
        {
          category: 'Expansion',
          Baseline: 0,
          Scenario: simResult.projected.expansionCost || 0,
        },
      ]
    : [];

  const comparedScenarios = useMemo(
    () => dataset.scenarios.filter((s) => selectedScenarioIds.includes(s.id)).slice(0, 5),
    [dataset.scenarios, selectedScenarioIds],
  );

  const comparisonSummary = useMemo(() => {
    if (comparedScenarios.length === 0) return null;
    const mostFavorable = [...comparedScenarios].sort(
      (a, b) => b.projected.operatingProfit - a.projected.operatingProfit,
    )[0];
    const highestRisk = [...comparedScenarios].sort((a, b) => {
      const riskDiff = b.projected.stockoutRiskCount - a.projected.stockoutRiskCount;
      if (riskDiff !== 0) return riskDiff;
      return a.projected.operatingProfit - b.projected.operatingProfit;
    })[0];
    const largestExpenseIncrease = [...comparedScenarios].sort(
      (a, b) =>
        b.projected.operatingExpenses -
        b.baseline.operatingExpenses -
        (a.projected.operatingExpenses - a.baseline.operatingExpenses),
    )[0];
    const shortageScenarios = comparedScenarios.filter((s) => s.projected.stockoutRiskCount > 0);
    return {
      mostFavorable,
      highestRisk,
      largestExpenseIncrease,
      shortageScenarios,
    };
  }, [comparedScenarios]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Scenario Lab & Predictive Analytics
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Deterministic what-if financial modeling, sensitivity analysis, multi-scenario comparison, and transparent statistical forecasting.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {(
            [
              ['whatif', 'Scenario Lab'],
              ['compare', `Compare (${comparedScenarios.length}/5)`],
              ['forecast', 'Forecasting'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'whatif' && (
        <div className="space-y-6">
          {/* Quick Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => applyPreset('Price +10% (Constant Volume)', { priceChangePct: 10 })}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Price +10%
            </button>
            <button
              type="button"
              onClick={() => applyPreset('Sales Volume +20%', { volumeChangePct: 20 })}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Volume +20%
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset('Cost Inflation (+10% Unit Cost, +15% Opex)', {
                  unitCostChangePct: 10,
                  opexChangePct: 15,
                })
              }
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cost Inflation Stress
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset('Marketing +25% & Expansion (+12% Vol)', {
                  marketingExpenseChangePct: 25,
                  volumeChangePct: 12,
                  expansionCost: 4500,
                })
              }
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Marketing & Expansion
            </button>
            <button
              type="button"
              onClick={() =>
                applyPreset('Supply Shock (+7d Lead Time, -20% Reorder)', {
                  supplierLeadTimeDeltaDays: 7,
                  inventoryReorderQtyChangePct: -20,
                  inventoryPurchaseChangePct: -15,
                })
              }
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Supply Shock
            </button>
          </div>

          {/* All 9 Parameter Controls */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <input
                type="text"
                value={scenarioName}
                onChange={(e) => setScenarioName(e.target.value)}
                className="font-display text-base font-semibold bg-transparent border-b border-slate-300 dark:border-slate-700 pb-1 focus:outline-none focus:border-indigo-600 w-full sm:w-96"
              />
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAi}
                    onChange={(e) => setIncludeAi(e.target.checked)}
                  />
                  Include Gemini Structured Explanation
                </label>
                <button
                  type="button"
                  disabled={simLoading}
                  onClick={() => executeSimulation()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {simLoading ? 'Calculating...' : 'Run Deterministic Simulation'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="space-y-1">
                <label className="font-medium">Product Selling Price (%)</label>
                <input
                  type="number"
                  value={params.priceChangePct}
                  onChange={(e) => setParams({ ...params, priceChangePct: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Sales Volume (%)</label>
                <input
                  type="number"
                  value={params.volumeChangePct}
                  onChange={(e) => setParams({ ...params, volumeChangePct: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Demand Elasticity (e.g. -0.5 or 0)</label>
                <input
                  type="number"
                  step="0.1"
                  value={params.demandElasticity}
                  onChange={(e) =>
                    setParams({ ...params, demandElasticity: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Cost Per Unit (%)</label>
                <input
                  type="number"
                  value={params.unitCostChangePct}
                  onChange={(e) =>
                    setParams({ ...params, unitCostChangePct: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">General Operating Expenses (%)</label>
                <input
                  type="number"
                  value={params.opexChangePct}
                  onChange={(e) => setParams({ ...params, opexChangePct: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Marketing Expenditure (%)</label>
                <input
                  type="number"
                  value={params.marketingExpenseChangePct}
                  onChange={(e) =>
                    setParams({ ...params, marketingExpenseChangePct: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Employee Expenses (%)</label>
                <input
                  type="number"
                  value={params.employeeExpenseChangePct}
                  onChange={(e) =>
                    setParams({ ...params, employeeExpenseChangePct: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Supplier Delivery Time (Days Delta)</label>
                <input
                  type="number"
                  value={params.supplierLeadTimeDeltaDays}
                  onChange={(e) =>
                    setParams({ ...params, supplierLeadTimeDeltaDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Inventory Reorder Qty (%)</label>
                <input
                  type="number"
                  value={params.inventoryReorderQtyChangePct}
                  onChange={(e) =>
                    setParams({ ...params, inventoryReorderQtyChangePct: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Inventory Purchasing (%)</label>
                <input
                  type="number"
                  value={params.inventoryPurchaseChangePct}
                  onChange={(e) =>
                    setParams({ ...params, inventoryPurchaseChangePct: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">Business Expansion Cost ({currency}/mo)</label>
                <input
                  type="number"
                  min={0}
                  value={params.expansionCost}
                  onChange={(e) => setParams({ ...params, expansionCost: Number(e.target.value) })}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium">New Product Monthly Revenue ({currency})</label>
                <input
                  type="number"
                  min={0}
                  value={params.newProductMonthlyRevenue}
                  onChange={(e) =>
                    setParams({ ...params, newProductMonthlyRevenue: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono tabular-nums"
                />
              </div>
            </div>
          </div>

          {simError && (
            <div className="p-3.5 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{simError}</span>
            </div>
          )}

          {simResult && (
            <div className="space-y-6">
              {/* Top Metric Delta Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-500">Projected Monthly Revenue</div>
                  <div className="font-mono text-lg font-semibold tabular-nums">
                    {formatCurrency(simResult.projected.revenue, currency)}
                  </div>
                  <div className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                    {formatCurrency(simResult.deltas.revenueDelta, currency)} ({formatPctDelta(simResult.deltas.revenueDeltaPct)})
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-500">Projected Operating Profit</div>
                  <div className="font-mono text-lg font-semibold tabular-nums">
                    {formatCurrency(simResult.projected.operatingProfit, currency)}
                  </div>
                  <div
                    className={`text-xs font-mono ${
                      simResult.deltas.operatingProfitDelta >= 0 ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {formatCurrency(simResult.deltas.operatingProfitDelta, currency)} ({formatPctDelta(simResult.deltas.operatingProfitDeltaPct)})
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-500">Projected Operating Expenses</div>
                  <div className="font-mono text-lg font-semibold tabular-nums">
                    {formatCurrency(simResult.projected.operatingExpenses, currency)}
                  </div>
                  <div className="text-xs font-mono text-slate-500">
                    {formatCurrency(simResult.deltas.operatingExpensesDelta, currency)} ({formatPctDelta(simResult.deltas.operatingExpensesDeltaPct)})
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-xs text-slate-500">Cash Position Impact</div>
                  {simResult.projected.cashPosition !== null && simResult.deltas.cashPositionDelta !== null ? (
                    <>
                      <div className="font-mono text-lg font-semibold tabular-nums">
                        {formatCurrency(simResult.projected.cashPosition, currency)}
                      </div>
                      <div className="text-xs font-mono text-slate-500">
                        {formatCurrency(simResult.deltas.cashPositionDelta, currency)} ({formatPctDelta(simResult.deltas.cashPositionDeltaPct)})
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-amber-600 dark:text-amber-400 pt-1">
                      Unavailable (no cash settlement records in workspace)
                    </div>
                  )}
                </div>
              </div>

              {/* Charts + Full Baseline vs Scenario Table */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold">
                      Baseline vs. Scenario Financial & Operational Comparison
                    </h2>
                    <p className="text-xs text-slate-500">
                      100% deterministic backend calculation against actual workspace monthly baseline.
                    </p>
                  </div>
                  {canAnalyze && (
                    <button
                      type="button"
                      disabled={savingSim}
                      onClick={handleSaveScenario}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingSim ? 'Saving...' : 'Save Scenario'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Revenue, Margin & Profit Comparison
                    </div>
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={comparisonChartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                          <XAxis dataKey="metric" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Legend />
                          <Bar dataKey="Baseline" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="Scenario" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Expense Structure Comparison (Payroll, Marketing, Opex, Expansion)
                    </div>
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={expenseComparisonData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                          <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Legend />
                          <Bar dataKey="Baseline" fill="#CBD5E1" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="Scenario" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left font-medium">Metric (Monthly Avg / Position)</th>
                        <th className="py-2 text-right font-medium">Baseline</th>
                        <th className="py-2 text-right font-medium">Scenario</th>
                        <th className="py-2 text-right font-medium">Delta (%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                      <tr>
                        <td className="py-2 font-sans font-medium">Revenue</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.baseline.revenue, currency)}</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.projected.revenue, currency)}</td>
                        <td className="py-2 text-right text-indigo-600 dark:text-indigo-400">
                          {formatCurrency(simResult.deltas.revenueDelta, currency)} ({formatPctDelta(simResult.deltas.revenueDeltaPct)})
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Cost of Goods Sold (COGS)</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.baseline.cogs, currency)}</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.projected.cogs, currency)}</td>
                        <td className="py-2 text-right">
                          {formatCurrency(simResult.deltas.cogsDelta, currency)} ({formatPctDelta(simResult.deltas.cogsDeltaPct)})
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Gross Profit ({simResult.baseline.grossMarginPct}% → {simResult.projected.grossMarginPct}%)</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.baseline.grossProfit, currency)}</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.projected.grossProfit, currency)}</td>
                        <td className="py-2 text-right">
                          {formatCurrency(simResult.deltas.grossProfitDelta, currency)} ({formatPctDelta(simResult.deltas.grossProfitDeltaPct)})
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Operating Expenses (Total)</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.baseline.operatingExpenses, currency)}</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.projected.operatingExpenses, currency)}</td>
                        <td className="py-2 text-right">
                          {formatCurrency(simResult.deltas.operatingExpensesDelta, currency)} ({formatPctDelta(simResult.deltas.operatingExpensesDeltaPct)})
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Operating Profit</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.baseline.operatingProfit, currency)}</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.projected.operatingProfit, currency)}</td>
                        <td className="py-2 text-right font-semibold">
                          {formatCurrency(simResult.deltas.operatingProfitDelta, currency)} ({formatPctDelta(simResult.deltas.operatingProfitDeltaPct)})
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Units Sold / Demand Volume</td>
                        <td className="py-2 text-right">{simResult.baseline.unitsSold ?? 0}</td>
                        <td className="py-2 text-right">{simResult.projected.unitsSold ?? 0}</td>
                        <td className="py-2 text-right">
                          {simResult.deltas.unitsSoldDelta} ({formatPctDelta(simResult.deltas.unitsSoldDeltaPct)})
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Inventory Value</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.baseline.inventoryValue, currency)}</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.projected.inventoryValue, currency)}</td>
                        <td className="py-2 text-right">
                          {formatCurrency(simResult.deltas.inventoryValueDelta, currency)} ({formatPctDelta(simResult.deltas.inventoryValueDeltaPct)})
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Working Capital Need</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.baseline.workingCapitalNeed, currency)}</td>
                        <td className="py-2 text-right">{formatCurrency(simResult.projected.workingCapitalNeed, currency)}</td>
                        <td className="py-2 text-right">
                          {formatCurrency(simResult.deltas.workingCapitalNeedDelta, currency)}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 font-sans font-medium">Stockout-Risk SKUs</td>
                        <td className="py-2 text-right">{simResult.baseline.stockoutRiskCount}</td>
                        <td className="py-2 text-right">{simResult.projected.stockoutRiskCount}</td>
                        <td className="py-2 text-right">
                          {simResult.projected.stockoutRiskCount - simResult.baseline.stockoutRiskCount}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Alternative Volume Sensitivity Test Strip */}
                {simResult.sensitivityCases.length > 0 && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Volume & Demand Elasticity Sensitivity Check
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Because price or marketing changes do not guarantee constant unit demand, test alternative volume assumptions:
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[-15, -10, -5, 10].map((vPct) => (
                          <button
                            key={vPct}
                            type="button"
                            onClick={() => {
                              const next = { ...params, volumeChangePct: vPct };
                              setParams(next);
                              void executeSimulation(next, `${scenarioName.split(' (')[0]} (Vol ${vPct > 0 ? '+' : ''}${vPct}%)`);
                            }}
                            className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Test {vPct > 0 ? '+' : ''}{vPct}% Volume
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
                      {simResult.sensitivityCases.map((sc) => (
                        <div
                          key={sc.label}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                        >
                          <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            {sc.label}
                          </div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                            {formatCurrency(sc.projectedOperatingProfit, currency)}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            Op. Profit Δ {formatCurrency(sc.operatingProfitDelta, currency)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Gemini Structured Explanation */}
                {(simResult.structuredExplanation || simResult.aiError) && (
                  <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
                        <Bot className="w-4 h-4" />
                        <span>AI Simulation Interpretation (Read-Only Over Deterministic Math)</span>
                      </div>
                    </div>

                    {simResult.aiError && (
                      <div className="text-amber-700 dark:text-amber-300">{simResult.aiError}</div>
                    )}

                    {simResult.structuredExplanation && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <div className="font-semibold text-slate-700 dark:text-slate-200">What Changed</div>
                          <p className="text-slate-600 dark:text-slate-300">{simResult.structuredExplanation.whatChanged}</p>
                        </div>
                        <div className="space-y-1">
                          <div className="font-semibold text-slate-700 dark:text-slate-200">Why It Changed</div>
                          <p className="text-slate-600 dark:text-slate-300">{simResult.structuredExplanation.whyItChanged}</p>
                        </div>
                        <div className="space-y-1">
                          <div className="font-semibold text-slate-700 dark:text-slate-200">Largest Impact Variables</div>
                          <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                            {simResult.structuredExplanation.largestImpactVariables.map((v, idx) => (
                              <li key={idx}>{v}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="space-y-1">
                          <div className="font-semibold text-slate-700 dark:text-slate-200">Additional Data Needed</div>
                          <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">
                            {simResult.structuredExplanation.additionalInformationNeeded.map((d, idx) => (
                              <li key={idx}>{d}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Assumptions, Missing Assumptions & Limitations Below Simulation */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-700 dark:text-slate-200">Explicit Assumptions</div>
                    <ul className="list-disc pl-4 space-y-1 text-slate-500 dark:text-slate-400">
                      {simResult.assumptions.map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-amber-700 dark:text-amber-400">Missing Assumptions Flagged</div>
                    {simResult.missingAssumptions.length === 0 ? (
                      <div className="text-slate-400">All major model sensitivities explicitly supplied.</div>
                    ) : (
                      <ul className="list-disc pl-4 space-y-1 text-amber-700 dark:text-amber-300">
                        {simResult.missingAssumptions.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-700 dark:text-slate-200">Model Limitations</div>
                    <ul className="list-disc pl-4 space-y-1 text-slate-500 dark:text-slate-400">
                      {simResult.limitations.slice(0, 3).map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Side-by-Side Scenario Comparison (Up to 5 Saved Scenarios) */}
      {tab === 'compare' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold">
                  Side-by-Side Scenario Comparison (Select up to 5 Saved Scenarios)
                </h2>
                <p className="text-xs text-slate-500">
                  Evaluates modeled financial upside, expense exposure, and stockout risks without claiming a real-world best choice.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">
                Selected: {comparedScenarios.length} / 5
              </span>
            </div>

            {dataset.scenarios.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No saved scenarios yet. Run and save scenarios in the Scenario Lab tab to compare them side by side.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {dataset.scenarios.map((s) => {
                  const checked = selectedScenarioIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      className={`p-3 rounded-lg border flex items-start justify-between gap-2 ${
                        checked
                          ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <label className="flex items-start gap-2 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleScenarioCompare(s.id)}
                          disabled={!checked && selectedScenarioIds.length >= 5}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="font-medium text-slate-900 dark:text-white">{s.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            Op. Profit: {formatCurrency(s.projected.operatingProfit, currency)}
                          </div>
                        </div>
                      </label>
                      {canAnalyze && (
                        <button
                          type="button"
                          onClick={() => handleDeleteScenario(s)}
                          title="Delete saved scenario"
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {comparedScenarios.length > 0 && comparisonSummary && (
            <div className="space-y-6">
              {/* Comparison Highlights (explicitly labeled modeled-only) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-slate-500 font-medium">Most Favorable Modeled Result</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {comparisonSummary.mostFavorable.name}
                  </div>
                  <div className="font-mono text-emerald-600">
                    Op. Profit: {formatCurrency(comparisonSummary.mostFavorable.projected.operatingProfit, currency)}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Modeled arithmetic only — validate demand & operational capacity before acting.
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-slate-500 font-medium">Highest Modeled Risk</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {comparisonSummary.highestRisk.name}
                  </div>
                  <div className="font-mono text-red-600">
                    {comparisonSummary.highestRisk.projected.stockoutRiskCount} stockout SKUs · Op. Profit{' '}
                    {formatCurrency(comparisonSummary.highestRisk.projected.operatingProfit, currency)}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-slate-500 font-medium">Largest Expense Increase</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {comparisonSummary.largestExpenseIncrease.name}
                  </div>
                  <div className="font-mono text-amber-600">
                    Opex Δ{' '}
                    {formatCurrency(
                      comparisonSummary.largestExpenseIncrease.projected.operatingExpenses -
                        comparisonSummary.largestExpenseIncrease.baseline.operatingExpenses,
                      currency,
                    )}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
                  <div className="text-slate-500 font-medium">Potential Inventory Shortages</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {comparisonSummary.shortageScenarios.length} of {comparedScenarios.length} scenarios
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {comparisonSummary.shortageScenarios.map((s) => s.name).join(', ') || 'None flagged'}
                  </div>
                </div>
              </div>

              {/* Multi-Scenario Bar Chart */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <BarChart3 className="w-4 h-4 text-indigo-600" />
                  <span>Multi-Scenario Financial Comparison</span>
                </div>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={comparedScenarios.map((s) => ({
                        name: s.name.slice(0, 22),
                        Revenue: s.projected.revenue,
                        Opex: s.projected.operatingExpenses,
                        'Operating Profit': s.projected.operatingProfit,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="Revenue" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Opex" fill="#F59E0B" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Operating Profit" fill="#10B981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2 text-left font-medium">Scenario</th>
                        <th className="py-2 text-right font-medium">Revenue</th>
                        <th className="py-2 text-right font-medium">Gross Profit</th>
                        <th className="py-2 text-right font-medium">Opex</th>
                        <th className="py-2 text-right font-medium">Op. Profit</th>
                        <th className="py-2 text-right font-medium">Stockout SKUs</th>
                        <th className="py-2 text-left font-medium pl-4">Important Assumptions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {comparedScenarios.map((s) => (
                        <tr key={s.id}>
                          <td className="py-2.5 font-medium">{s.name}</td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {formatCurrency(s.projected.revenue, currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {formatCurrency(s.projected.grossProfit, currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {formatCurrency(s.projected.operatingExpenses, currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums font-semibold">
                            {formatCurrency(s.projected.operatingProfit, currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {s.projected.stockoutRiskCount}
                          </td>
                          <td className="py-2.5 pl-4 text-[11px] text-slate-500 max-w-xs">
                            {(s.assumptions || []).slice(0, 2).join(' ') ||
                              `Price ${s.parameters.priceChangePct}%, Vol ${s.parameters.volumeChangePct}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Transparent Historical Trend & Statistical Forecasting */}
      {tab === 'forecast' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium">Target Metric</label>
                <select
                  value={forecastMetric}
                  onChange={(e) =>
                    setForecastMetric(
                      e.target.value as
                        | 'revenue'
                        | 'operatingExpenses'
                        | 'demandUnits'
                        | 'cashRequirement',
                    )
                  }
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="revenue">Monthly Revenue</option>
                  <option value="operatingExpenses">Operating Expenses</option>
                  <option value="demandUnits">Unit Product Demand</option>
                  <option value="cashRequirement">Monthly Cash Requirement Gap</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Forecasting Method</label>
                <select
                  value={forecastMethod}
                  onChange={(e) =>
                    setForecastMethod(
                      e.target.value as 'auto' | 'moving_average' | 'linear_trend' | 'seasonal',
                    )
                  }
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="auto">Auto (Best Available Method)</option>
                  <option value="moving_average">Moving Average (3-Month Weighted)</option>
                  <option value="linear_trend">Trend-Based (OLS Linear Regression)</option>
                  <option value="seasonal">Seasonal Decomposition (Requires 12+ Months)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Forecast Horizon</label>
                <select
                  value={horizonMonths}
                  onChange={(e) => setHorizonMonths(Number(e.target.value))}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value={3}>3 Months</option>
                  <option value={6}>6 Months</option>
                  <option value={12}>12 Months</option>
                </select>
              </div>
              <button
                type="button"
                disabled={forecastLoading}
                onClick={handleRunForecast}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
              >
                <TrendingUp className="w-3.5 h-3.5" />
                {forecastLoading ? 'Computing Baseline...' : 'Generate Statistical Forecast'}
              </button>
            </div>
          </div>

          {forecastError && (
            <div className="p-3 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200">
              {forecastError}
            </div>
          )}

          {forecastResult && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold">
                    {forecastResult.metric} — {forecastResult.horizonMonths}-Month Projection
                  </h2>
                  <p className="text-xs text-slate-500">
                    Active Method: {forecastResult.method} · Historical observations: {forecastResult.dataPointsCount}
                  </p>
                </div>
                {forecastResult.insufficientData && (
                  <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                    Low-Data Warning (&lt; 3 periods)
                  </span>
                )}
              </div>

              {forecastResult.series.length > 0 && (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={forecastResult.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                      <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Area
                        type="monotone"
                        dataKey="upperBound"
                        name="Upper 80% Uncertainty Bound"
                        stroke="none"
                        fill="#4F46E5"
                        fillOpacity={0.12}
                      />
                      <Line
                        type="monotone"
                        dataKey="actual"
                        name="Historical Actual"
                        stroke="#0F172A"
                        strokeWidth={2.4}
                        dot={{ r: 3.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="fitted"
                        name="Historical Model Fit"
                        stroke="#64748B"
                        strokeDasharray="3 3"
                        strokeWidth={1.5}
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="forecast"
                        name="Future Estimate"
                        stroke="#4F46E5"
                        strokeDasharray="6 4"
                        strokeWidth={2.4}
                        dot={{ r: 3.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="lowerBound"
                        name="Lower 80% Uncertainty Bound"
                        stroke="#94A3B8"
                        strokeDasharray="2 2"
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-3">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" />
                <span>Uncertainty & Data Limitations: {forecastResult.limitations}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
