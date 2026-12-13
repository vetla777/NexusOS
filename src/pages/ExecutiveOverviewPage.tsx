import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Database, FlaskConical, Info, ShieldAlert } from 'lucide-react';
import type { DateRangePreset, UnifiedFilterState, Workspace, WorkspaceDataset } from '../types/nexus';
import { calcPctDelta, computeDashboardComparison } from '../lib/clientMetrics';
import { formatCurrency, formatPct, INDUSTRY_CONFIG } from '../lib/industryConfig';
import type { NavRoute } from '../components/LayoutShell';

const CHART_COLORS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EF4444', '#6366F1'];

interface Props {
  workspace: Workspace;
  dataset: WorkspaceDataset;
  unifiedFilters?: UnifiedFilterState;
  onNavigate: (route: NavRoute) => void;
  onLaunchDemo: () => Promise<void>;
  onOpenDemoRunner?: () => void;
}

export function ExecutiveOverviewPage({
  workspace,
  dataset,
  unifiedFilters,
  onNavigate,
  onLaunchDemo,
  onOpenDemoRunner,
}: Props) {
  const [preset, setPreset] = useState<DateRangePreset>(unifiedFilters?.datePreset || '12m');
  const [customStart, setCustomStart] = useState('2026-06-01');
  const [customEnd, setCustomEnd] = useState('2026-11-30');
  const [showFormulas, setShowFormulas] = useState(false);

  useEffect(() => {
    if (unifiedFilters?.datePreset && unifiedFilters.datePreset !== 'custom') {
      setPreset(unifiedFilters.datePreset);
    }
  }, [unifiedFilters?.datePreset]);

  const currency = dataset.profile?.currency || workspace.currency || 'USD';
  const industry = dataset.profile?.industry || workspace.industry || 'Other';
  const industryFocus = INDUSTRY_CONFIG[industry];

  const scopedDataset = useMemo<WorkspaceDataset>(() => {
    const reg = unifiedFilters?.region || 'ALL';
    const cat = unifiedFilters?.category || 'ALL';
    if (reg === 'ALL' && cat === 'ALL') return dataset;
    const prodCategoryById = new Map((dataset.products || []).map((p) => [p.id, p.category]));
    return {
      ...dataset,
      sales: (dataset.sales || []).filter((s) => {
        if (reg !== 'ALL' && (s.region || 'Unspecified') !== reg) return false;
        const catForSale = (s.productId ? prodCategoryById.get(s.productId) : undefined) || 'General';
        if (cat !== 'ALL' && catForSale !== cat) return false;
        return true;
      }),
      expenses: (dataset.expenses || []).filter((e) => {
        if (cat !== 'ALL' && (e.category || 'Other') !== cat) return false;
        return true;
      }),
    };
  }, [dataset, unifiedFilters?.region, unifiedFilters?.category]);

  const { window: activeWindow, current, previous } = useMemo(
    () => computeDashboardComparison(scopedDataset, preset, customStart, customEnd),
    [scopedDataset, preset, customStart, customEnd],
  );

  const hasAnyRecords =
    dataset.sales.length > 0 ||
    dataset.expenses.length > 0 ||
    dataset.inventory.length > 0 ||
    dataset.invoices.length > 0 ||
    dataset.customers.length > 0;

  if (!hasAnyRecords) {
    return (
      <div className="space-y-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center max-w-2xl mx-auto my-8 space-y-4">
          <Database className="w-10 h-10 text-indigo-600 dark:text-indigo-400 mx-auto" />
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            No workspace records imported yet
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            NexusOS never displays fabricated metrics on an empty workspace. Upload your sales,
            expenses, inventory, or invoice CSV/Excel files in Data Center, or launch a clearly
            labeled demonstration workspace to explore all analytics.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('data')}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
            >
              Go to Data Center
            </button>
            <button
              type="button"
              onClick={onLaunchDemo}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FlaskConical className="w-4 h-4 text-indigo-600" />
              Explore Demo Workspace
            </button>
          </div>
        </div>
      </div>
    );
  }

  const kpiCards = [
    {
      label: 'Total Revenue',
      value: formatCurrency(current.kpis.totalRevenue, currency),
      delta: calcPctDelta(current.kpis.totalRevenue, previous.kpis.totalRevenue),
      formula: 'Recognized sales net of discounts & returns',
      source: `${current.recordCounts.sales} sales records`,
    },
    {
      label: 'Gross Profit',
      value: formatCurrency(current.kpis.grossProfit, currency),
      delta: calcPctDelta(current.kpis.grossProfit, previous.kpis.grossProfit),
      formula: 'Net Revenue − Cost of Goods Sold',
      source: `COGS: ${formatCurrency(current.kpis.totalCogs, currency)}`,
    },
    {
      label: 'Gross Profit Margin',
      value: formatPct(current.kpis.grossMarginPct),
      delta: calcPctDelta(current.kpis.grossMarginPct, previous.kpis.grossMarginPct),
      formula: '(Gross Profit / Total Revenue) × 100',
      source: 'Derived from sales & COGS',
    },
    {
      label: 'Operating Expenses',
      value: formatCurrency(current.kpis.operatingExpenses, currency),
      delta: calcPctDelta(current.kpis.operatingExpenses, previous.kpis.operatingExpenses),
      formula: 'Sum of recorded operating expenses',
      source: `${current.recordCounts.expenses} expense records`,
      invertPolarity: true,
    },
    {
      label: 'Operating Profit',
      value: formatCurrency(current.kpis.operatingProfit, currency),
      delta: calcPctDelta(current.kpis.operatingProfit, previous.kpis.operatingProfit),
      formula: 'Gross Profit − Operating Expenses',
      source: 'Net operational performance',
    },
    {
      label: 'Cash Balance (Cash Movements)',
      value:
        current.kpis.cashBalance === null
          ? 'Unavailable'
          : formatCurrency(current.kpis.cashBalance, currency),
      delta:
        current.kpis.cashBalance !== null && previous.kpis.cashBalance !== null
          ? calcPctDelta(current.kpis.cashBalance, previous.kpis.cashBalance)
          : null,
      formula: 'Paid sales inflows − Cash-paid expenses',
      source: 'Actual payment flags only',
    },
    {
      label: 'Outstanding Receivables',
      value: formatCurrency(current.kpis.outstandingReceivables, currency),
      delta: null,
      formula: 'Sum(Invoice Amount − Paid Amount) for Receivables',
      source: `${current.overdueInvoices.length} overdue items`,
    },
    {
      label: 'Outstanding Payables',
      value: formatCurrency(current.kpis.outstandingPayables, currency),
      delta: null,
      formula: 'Sum(Invoice Amount − Paid Amount) for Payables',
      source: `${current.recordCounts.invoices} total invoices`,
    },
    {
      label: 'Total Inventory Value',
      value: formatCurrency(current.kpis.totalInventoryValue, currency),
      delta: null,
      formula: 'Sum(Quantity on Hand × Unit Cost)',
      source: `${current.recordCounts.inventory} SKU warehouse rows`,
    },
    {
      label: 'Inventory Turnover',
      value: `${current.kpis.inventoryTurnover.toFixed(2)}x`,
      delta: null,
      formula: 'Period COGS / Total Inventory Value',
      source: `${current.lowStockItems.length} low-stock alerts`,
    },
    {
      label: 'Customer Count',
      value: current.kpis.customerCount.toLocaleString(),
      delta: null,
      formula: 'Active customer profiles in workspace',
      source: `${current.recordCounts.customers} customer profiles`,
    },
    {
      label: 'Customer Retention (Repeat Rate)',
      value: formatPct(current.kpis.repeatCustomerRatePct),
      delta: null,
      formula: 'Customers with >= 2 recorded orders / Total customers',
      source: 'Purchase history analysis',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Executive Overview
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{industry} Focus: {industryFocus.primaryLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Period: {activeWindow.startDate} to {activeWindow.endDate}</span>
            <span aria-hidden="true">·</span>
            <span>vs {activeWindow.prevStartDate} to {activeWindow.prevEndDate}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(
              [
                ['today', 'Today'],
                ['7d', '7D'],
                ['30d', '30D'],
                ['90d', '90D'],
                ['12m', '12M'],
                ['custom', 'Custom'],
              ] as Array<[DateRangePreset, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPreset(id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  preset === id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowFormulas((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Info className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            {showFormulas ? 'Hide Formulas' : 'Show KPI Formulas'}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('knowledge')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            Knowledge Graph ({(dataset.knowledgeEntities || []).filter((e) => e.status === 'ACTIVE').length})
          </button>

          {onOpenDemoRunner && (
            <button
              type="button"
              onClick={onOpenDemoRunner}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 whitespace-nowrap cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Run 12-Step E2E Demo
            </button>
          )}
        </div>
      </div>

      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-3 p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
            Start:
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </label>
          <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
            End:
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </label>
        </div>
      )}

      {/* KPI Grid (12 Executive Metrics) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {kpiCards.map((card) => {
          const isPositive = (card.delta ?? 0) >= 0;
          const good = card.invertPolarity ? !isPositive : isPositive;
          return (
            <div
              key={card.label}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {card.label}
                </span>
                {card.delta !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 text-xs font-mono font-medium ${
                      good ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {isPositive ? (
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    ) : (
                      <ArrowDownRight className="w-3.5 h-3.5" />
                    )}
                    {Math.abs(card.delta).toFixed(1)}%
                  </span>
                )}
              </div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
                {card.value}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {showFormulas ? card.formula : card.source}
              </div>
            </div>
          );
        })}
      </div>

      {/* Predictive Risk Early Warning Strip */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5 text-xs">
            <div className="font-semibold text-slate-900 dark:text-white">
              Predictive Risk Early Warning Summary
            </div>
            <div className="text-slate-500 dark:text-slate-400">
              {(dataset.riskAlerts || []).filter((a) => a.status !== 'RESOLVED').length > 0 ? (
                <>
                  Active alerts:{' '}
                  <span className="font-mono font-medium text-red-600 dark:text-red-400">
                    {(dataset.riskAlerts || []).filter((a) => a.status !== 'RESOLVED' && a.severity === 'CRITICAL').length} Critical
                  </span>{' '}
                  ·{' '}
                  <span className="font-mono font-medium text-orange-600 dark:text-orange-400">
                    {(dataset.riskAlerts || []).filter((a) => a.status !== 'RESOLVED' && a.severity === 'HIGH').length} High
                  </span>{' '}
                  · Latest Composite Index:{' '}
                  <span className="font-mono font-medium text-slate-900 dark:text-white">
                    {dataset.riskAssessments?.[0]?.overallScore ?? '--'}/100
                  </span>
                </>
              ) : (
                <>
                  Detected operational watchlist: {current.lowStockItems.length} low-stock SKU(s) ·{' '}
                  {current.overdueInvoices.length} overdue invoice(s) ·{' '}
                  {current.operationsBottlenecks.length} delayed/blocked process(es). Run a full statistical risk scan to score anomalies.
                </>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('risks')}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Open Predictive Risk Engine
        </button>
      </div>

      {/* Charts Row 1: Revenue Trend & Profit Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                01. Revenue Trends
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Monthly recognized revenue vs cost of goods sold
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={current.monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="revenue" name="Net Revenue" stroke="#4F46E5" fill="#4F46E5" fillOpacity={0.15} />
                <Area type="monotone" dataKey="cogs" name="COGS" stroke="#94A3B8" fill="#94A3B8" fillOpacity={0.1} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              02. Profit Trends
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Gross profit vs operating profit across reporting periods
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={current.monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="grossProfit" name="Gross Profit" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                <Bar dataKey="operatingProfit" name="Operating Profit" fill="#10B981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Charts Row 2: Expense Distribution & Sales by Product */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              03. Expense Distribution
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Share of operating spend by category
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={current.expenseByCategory}
                  dataKey="amount"
                  nameKey="category"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {current.expenseByCategory.map((entry, idx) => (
                    <Cell key={entry.category} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              04. Sales by Product
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Revenue and gross profit contribution by SKU
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={current.salesByProduct.slice(0, 6)} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="productName" width={140} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="revenue" name="Revenue" fill="#4F46E5" radius={[0, 4, 4, 0]} />
                <Bar dataKey="grossProfit" name="Gross Profit" fill="#10B981" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Charts Row 3: Sales by Region & Monthly Business Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              05. Sales by Region
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Geographic revenue concentration
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={current.salesByRegion}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                <XAxis dataKey="region" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="revenue" name="Revenue" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              06. Monthly Business Performance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Combined revenue, expenses, and cash flow trajectory
            </p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={current.monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="revenue" name="Revenue" fill="#4F46E5" />
                <Bar dataKey="expenses" name="Operating Expenses" fill="#F59E0B" />
                <Bar dataKey="cashFlow" name="Net Cash Flow" fill="#10B981" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 4: Inventory Status & Customer Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                07. Inventory Status
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                SKUs at or below reorder threshold ({current.lowStockItems.length} flagged)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              Open Inventory
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left font-medium">SKU</th>
                  <th className="py-2 text-left font-medium">Warehouse</th>
                  <th className="py-2 text-right font-medium">On Hand</th>
                  <th className="py-2 text-right font-medium">Threshold</th>
                  <th className="py-2 text-right font-medium">Rec. Reorder</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {current.lowStockItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-slate-500">
                      All tracked inventory SKUs are above reorder thresholds.
                    </td>
                  </tr>
                ) : (
                  current.lowStockItems.map((item) => (
                    <tr key={item.sku}>
                      <td className="py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {item.sku}
                      </td>
                      <td className="py-2.5 text-slate-600 dark:text-slate-300">{item.warehouse}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-red-600 dark:text-red-400 font-medium">
                        {item.quantityOnHand}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-500">
                        {item.reorderThreshold}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                        +{item.recommendedReorderQty}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                08. Customer Performance
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Account spend and explainable retention signals
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('customers')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              Open Customers
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left font-medium">Account</th>
                  <th className="py-2 text-left font-medium">Segment</th>
                  <th className="py-2 text-right font-medium">Orders</th>
                  <th className="py-2 text-right font-medium">Spend</th>
                  <th className="py-2 text-left font-medium pl-3">Retention Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {current.customerInsights.slice(0, 6).map((c) => (
                  <tr key={c.name}>
                    <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {c.name}
                    </td>
                    <td className="py-2.5 text-slate-500">{c.segment}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{c.orderCount}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      {formatCurrency(c.totalSpend, currency)}
                    </td>
                    <td className="py-2.5 pl-3">
                      <span
                        className={`text-xs font-medium ${
                          c.retentionRisk === 'HIGH'
                            ? 'text-red-600 dark:text-red-400'
                            : c.retentionRisk === 'MEDIUM'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {c.retentionRisk}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Business Knowledge Graph, Data Connectors & Decision Memory Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
          <div className="font-semibold text-slate-900 dark:text-white">
            09. Knowledge Graph, Data Connectors & Decision Memory
          </div>
          <div>
            {(dataset.knowledgeEntities || []).filter((e) => e.status === 'ACTIVE').length} entities ·{' '}
            {(dataset.knowledgeRelationships || []).filter((r) => r.isActive).length} evidence links ·{' '}
            {(dataset.connectors || []).filter((c) => c.status === 'CONNECTED').length} active connector(s) ·{' '}
            {(dataset.businessDecisions || []).length} recorded decision(s)
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('connectors')}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap cursor-pointer"
          >
            Data Connectors
          </button>
          <button
            type="button"
            onClick={() => onNavigate('decisions')}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap cursor-pointer"
          >
            Decision Memory
          </button>
          <button
            type="button"
            onClick={() => onNavigate('knowledge')}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
          >
            Open Knowledge Graph
          </button>
        </div>
      </div>
    </div>
  );
}
