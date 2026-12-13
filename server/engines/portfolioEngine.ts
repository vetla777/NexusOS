import type {
  CompanyPortfolioMetricSnapshot,
  Portfolio,
  PortfolioInsight,
  PortfolioReport,
  WorkspaceDataset,
} from '../../src/types/nexus.ts';
import { computeWorkspaceMetrics } from './metricsEngine.ts';
import { evaluateWorkspaceRisks } from './riskEngine.ts';

export class PortfolioEngineError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface PortfolioCompanyInput {
  workspaceId: string;
  workspaceName: string;
  industry?: string;
  currency?: string;
  reportingPeriod?: 'Monthly' | 'Quarterly' | 'Annual';
  employeeCount?: number;
  isDemo?: boolean;
  dataset: WorkspaceDataset;
}

export interface PortfolioEvaluationOutput {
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
  consolidatedReport: Omit<PortfolioReport, 'id' | 'ownerId' | 'authorizedUids' | 'createdBy' | 'createdAt' | 'updatedAt'>;
  insights: Array<Omit<PortfolioInsight, 'id' | 'ownerId' | 'authorizedUids' | 'createdAt' | 'updatedAt'>>;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function validateCompanyIsolation(company: PortfolioCompanyInput): void {
  if (!company.workspaceId || !company.dataset || typeof company.dataset !== 'object') {
    throw new PortfolioEngineError(400, 'INVALID_COMPANY_PAYLOAD', 'Valid workspace dataset required.');
  }
  const profWs = company.dataset.profile?.workspaceId;
  if (profWs && profWs !== company.workspaceId) {
    throw new PortfolioEngineError(
      403,
      'WORKSPACE_MISMATCH',
      `Cross-workspace contamination blocked: profile workspace "${profWs}" != "${company.workspaceId}".`,
    );
  }
  const buckets = [
    company.dataset.sales,
    company.dataset.expenses,
    company.dataset.inventory,
    company.dataset.invoices,
    company.dataset.suppliers,
    company.dataset.customers,
    company.dataset.operationsTasks,
  ];
  for (const rows of buckets) {
    for (const r of rows || []) {
      if (r.workspaceId && r.workspaceId !== company.workspaceId) {
        throw new PortfolioEngineError(
          403,
          'WORKSPACE_MISMATCH',
          `Cross-workspace record detected in "${company.workspaceId}" belonging to "${r.workspaceId}".`,
        );
      }
    }
  }
}

export function resolveFxRate(
  sourceCurrency: string,
  baseCurrency: string,
  exchangeRates: Record<string, number>,
): number | null {
  const src = sourceCurrency.trim().toUpperCase();
  const base = baseCurrency.trim().toUpperCase();
  if (!src || !base) return null;
  if (src === base) return 1;
  const candidate = exchangeRates[src];
  if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
    return candidate;
  }
  const lowerCandidate = exchangeRates[sourceCurrency.trim()];
  if (typeof lowerCandidate === 'number' && Number.isFinite(lowerCandidate) && lowerCandidate > 0) {
    return lowerCandidate;
  }
  return null;
}

export function evaluatePortfolioMetrics(
  portfolio: Pick<Portfolio, 'id' | 'name' | 'baseCurrency' | 'reportingPeriod' | 'exchangeRates' | 'fxMethodologyNote'>,
  companies: PortfolioCompanyInput[],
  normalizedBy: 'NONE' | 'REVENUE_RATIO' | 'PER_EMPLOYEE' = 'NONE',
  actorUid = 'system',
): PortfolioEvaluationOutput {
  if (!Array.isArray(companies) || companies.length === 0) {
    throw new PortfolioEngineError(400, 'NO_COMPANIES', 'Select at least one authorized company to evaluate.');
  }

  const snapshots: CompanyPortfolioMetricSnapshot[] = [];
  const excludedWorkspaces: Array<{ workspaceId: string; workspaceName: string; reason: string }> = [];
  const includedWorkspaceIds: string[] = [];

  let totalRevenueBase = 0;
  let totalOperatingExpensesBase = 0;
  let totalOperatingProfitBase = 0;
  let totalInventoryExposureBase = 0;
  let totalOverdueReceivablesBase = 0;
  let totalOpenRisks = 0;
  let cashSumBase = 0;
  let allCashPresent = true;
  let anyIncludedWithCash = false;

  const companyEvalMap = new Map<
    string,
    {
      metrics: ReturnType<typeof computeWorkspaceMetrics>;
      riskScore: number;
      openAlertCount: number;
      delayedSupplierCount: number;
      delayedPoCount: number;
      bottleneckCount: number;
      lowStockCount: number;
    }
  >();

  for (const company of companies) {
    validateCompanyIsolation(company);

    const metrics = computeWorkspaceMetrics(company.dataset);
    const currency = (company.currency || company.dataset.profile?.currency || 'USD').toUpperCase();
    const reportingPeriod = company.reportingPeriod || company.dataset.profile?.reportingPeriod || 'Monthly';
    const employeeCount = Math.max(
      1,
      Number(company.employeeCount || company.dataset.profile?.employeeCount || 1),
    );
    const industry = company.industry || company.dataset.profile?.industry || 'Unspecified';
    const wsName = company.workspaceName || company.dataset.profile?.businessName || company.workspaceId;

    // Revenue growth across last two periods if available
    const series = metrics.monthlySeries.filter((m) => m.month !== 'Unknown');
    let revenueGrowthPct: number | null = null;
    if (series.length >= 2) {
      const prevRev = series[series.length - 2].revenue;
      const currRev = series[series.length - 1].revenue;
      if (prevRev > 0) {
        revenueGrowthPct = round2(((currRev - prevRev) / prevRev) * 100);
      }
    }

    // Risks: prefer persisted non-resolved alerts, otherwise run deterministic evaluation
    const savedOpenAlerts = (company.dataset.riskAlerts || []).filter((a) => a.status !== 'RESOLVED');
    let openRiskCount = savedOpenAlerts.length;
    let maxRiskScore = savedOpenAlerts.reduce((mx, a) => Math.max(mx, a.riskScore), 0);
    let topAlerts = savedOpenAlerts
      .sort((a, b) => b.riskScore - a.riskScore)
      .slice(0, 3)
      .map((a) => a.title);

    if (openRiskCount === 0 && metrics.hasData) {
      const ownerId = company.dataset.profile?.ownerId || actorUid;
      const authUids = company.dataset.profile?.authorizedUids || [actorUid];
      const riskEval = evaluateWorkspaceRisks(
        {
          workspaceId: company.workspaceId,
          uid: actorUid,
          userRole: 'ANALYST',
          ownerId,
          authorizedUids: authUids,
        },
        company.dataset,
      );
      openRiskCount = riskEval.alerts.length;
      maxRiskScore = riskEval.assessment.overallScore;
      topAlerts = riskEval.alerts
        .sort((a, b) => b.riskScore - a.riskScore)
        .slice(0, 3)
        .map((a) => a.title);
    }

    const avgSupplierOnTime =
      metrics.supplierPerformance.length > 0
        ? round2(
            metrics.supplierPerformance.reduce((sum, s) => sum + s.onTimeRate, 0) /
              metrics.supplierPerformance.length,
          )
        : 100;

    const totalRevenue = metrics.kpis.totalRevenue;
    const operatingExpenses = metrics.kpis.operatingExpenses;
    const operatingProfit = metrics.kpis.operatingProfit;
    const operatingMarginPct = totalRevenue > 0 ? round2((operatingProfit / totalRevenue) * 100) : 0;
    const expenseRatioPct = totalRevenue > 0 ? round2((operatingExpenses / totalRevenue) * 100) : 0;

    const periodCompatible = reportingPeriod === portfolio.reportingPeriod;
    const fxRateToBase = resolveFxRate(currency, portfolio.baseCurrency, portfolio.exchangeRates || {});
    const currencyCompatible = fxRateToBase !== null;

    const exclusionReasons: string[] = [];
    if (!periodCompatible) {
      exclusionReasons.push(
        `Reporting period (${reportingPeriod}) differs from portfolio period (${portfolio.reportingPeriod})`,
      );
    }
    if (!currencyCompatible) {
      exclusionReasons.push(
        `Missing documented FX rate from ${currency} to ${portfolio.baseCurrency}`,
      );
    }

    const isIncluded = periodCompatible && currencyCompatible;

    const convertedToBase = isIncluded && fxRateToBase !== null
      ? {
          revenue: round2(totalRevenue * fxRateToBase),
          operatingExpenses: round2(operatingExpenses * fxRateToBase),
          operatingProfit: round2(operatingProfit * fxRateToBase),
          cashBalance:
            metrics.kpis.cashBalance !== null
              ? round2(metrics.kpis.cashBalance * fxRateToBase)
              : null,
          inventoryValue: round2(metrics.kpis.totalInventoryValue * fxRateToBase),
          overdueReceivables: round2(metrics.kpis.overdueReceivables * fxRateToBase),
        }
      : {
          revenue: null,
          operatingExpenses: null,
          operatingProfit: null,
          cashBalance: null,
          inventoryValue: null,
          overdueReceivables: null,
        };

    const snapshot: CompanyPortfolioMetricSnapshot = {
      workspaceId: company.workspaceId,
      workspaceName: wsName,
      industry,
      currency,
      reportingPeriod,
      employeeCount,
      isDemo: Boolean(company.isDemo),
      fxRateToBase,
      periodCompatible,
      currencyCompatible,
      ...(exclusionReasons.length > 0 ? { exclusionReason: exclusionReasons.join('; ') } : {}),
      nativeMetrics: {
        revenue: totalRevenue,
        revenueGrowthPct,
        operatingExpenses,
        operatingProfit,
        operatingMarginPct,
        grossMarginPct: metrics.kpis.grossMarginPct,
        expenseRatioPct,
        cashBalance: metrics.kpis.cashBalance,
        inventoryValue: metrics.kpis.totalInventoryValue,
        inventoryTurnover: metrics.kpis.inventoryTurnover,
        overdueReceivables: metrics.kpis.overdueReceivables,
        customerRetentionRatePct: metrics.kpis.repeatCustomerRatePct,
        supplierOnTimeRatePct: avgSupplierOnTime,
        openRiskCount,
        maxRiskScore,
        topAlerts,
      },
      convertedToBase,
    };

    snapshots.push(snapshot);

    if (isIncluded && convertedToBase.revenue !== null) {
      includedWorkspaceIds.push(company.workspaceId);
      totalRevenueBase += convertedToBase.revenue;
      totalOperatingExpensesBase += convertedToBase.operatingExpenses || 0;
      totalOperatingProfitBase += convertedToBase.operatingProfit || 0;
      totalInventoryExposureBase += convertedToBase.inventoryValue || 0;
      totalOverdueReceivablesBase += convertedToBase.overdueReceivables || 0;
      totalOpenRisks += openRiskCount;

      if (convertedToBase.cashBalance !== null) {
        cashSumBase += convertedToBase.cashBalance;
        anyIncludedWithCash = true;
      } else {
        allCashPresent = false;
      }
    } else {
      excludedWorkspaces.push({
        workspaceId: company.workspaceId,
        workspaceName: wsName,
        reason: exclusionReasons.join('; '),
      });
    }

    const delayedSuppliers = metrics.supplierPerformance.filter((s) => s.onTimeRate < 88 || s.missedDeliveries > 0).length;
    const delayedPOs = (company.dataset.purchaseOrders || []).filter((p) => p.status === 'DELAYED').length;

    companyEvalMap.set(company.workspaceId, {
      metrics,
      riskScore: maxRiskScore,
      openAlertCount: openRiskCount,
      delayedSupplierCount: delayedSuppliers,
      delayedPoCount: delayedPOs,
      bottleneckCount: metrics.operationsBottlenecks.length,
      lowStockCount: metrics.lowStockItems.length,
    });
  }

  const normalizedMetrics = snapshots.map((s) => {
    const rev = s.convertedToBase.revenue;
    const prof = s.convertedToBase.operatingProfit;
    const exp = s.convertedToBase.operatingExpenses;
    const emp = Math.max(1, s.employeeCount);
    return {
      workspaceId: s.workspaceId,
      workspaceName: s.workspaceName,
      revenuePerEmployeeBase: rev !== null ? round2(rev / emp) : null,
      profitPerEmployeeBase: prof !== null ? round2(prof / emp) : null,
      expensePerEmployeeBase: exp !== null ? round2(exp / emp) : null,
      operatingMarginPct: s.nativeMetrics.operatingMarginPct,
      grossMarginPct: s.nativeMetrics.grossMarginPct,
      expenseRatioPct: s.nativeMetrics.expenseRatioPct,
    };
  });

  const weightedOperatingMarginPct =
    totalRevenueBase > 0 ? round2((totalOperatingProfitBase / totalRevenueBase) * 100) : 0;

  const totalCashBase = anyIncludedWithCash && allCashPresent ? round2(cashSumBase) : null;

  const summaryParts = [
    `Consolidated ${includedWorkspaceIds.length} of ${snapshots.length} company workspace(s) in ${portfolio.baseCurrency} (${portfolio.reportingPeriod} reporting basis).`,
    `Combined Revenue: ${portfolio.baseCurrency} ${Math.round(totalRevenueBase).toLocaleString()}, Operating Profit: ${portfolio.baseCurrency} ${Math.round(totalOperatingProfitBase).toLocaleString()} (${weightedOperatingMarginPct}% margin).`,
  ];
  if (excludedWorkspaces.length > 0) {
    summaryParts.push(
      `Excluded ${excludedWorkspaces.length} workspace(s) from consolidation to avoid mixing incompatible currencies or reporting periods: ${excludedWorkspaces.map((e) => `${e.workspaceName} (${e.reason})`).join('; ')}.`,
    );
  }

  const insights = detectCrossCompanyInsights(portfolio, snapshots, companyEvalMap);

  return {
    portfolioId: portfolio.id,
    baseCurrency: portfolio.baseCurrency,
    reportingPeriod: portfolio.reportingPeriod,
    normalizedBy,
    snapshots,
    normalizedMetrics,
    consolidatedReport: {
      portfolioId: portfolio.id,
      title: `${portfolio.name} Consolidated Report`,
      baseCurrency: portfolio.baseCurrency,
      reportingPeriod: portfolio.reportingPeriod,
      includedWorkspaceIds,
      excludedWorkspaces,
      totalRevenueBase: round2(totalRevenueBase),
      totalOperatingExpensesBase: round2(totalOperatingExpensesBase),
      totalOperatingProfitBase: round2(totalOperatingProfitBase),
      weightedOperatingMarginPct,
      totalCashBase,
      totalInventoryExposureBase: round2(totalInventoryExposureBase),
      totalOverdueReceivablesBase: round2(totalOverdueReceivablesBase),
      totalOpenRisks,
      summary: summaryParts.join(' '),
    },
    insights,
  };
}

function detectCrossCompanyInsights(
  portfolio: Pick<Portfolio, 'id' | 'baseCurrency'>,
  snapshots: CompanyPortfolioMetricSnapshot[],
  evalMap: Map<
    string,
    {
      metrics: ReturnType<typeof computeWorkspaceMetrics>;
      riskScore: number;
      openAlertCount: number;
      delayedSupplierCount: number;
      delayedPoCount: number;
      bottleneckCount: number;
      lowStockCount: number;
    }
  >,
): Array<Omit<PortfolioInsight, 'id' | 'ownerId' | 'authorizedUids' | 'createdAt' | 'updatedAt'>> {
  const insights: Array<Omit<PortfolioInsight, 'id' | 'ownerId' | 'authorizedUids' | 'createdAt' | 'updatedAt'>> = [];

  // 1. Shared Supplier Delivery Slippage Pattern
  const supplierIssueCos = snapshots.filter((s) => {
    const ev = evalMap.get(s.workspaceId);
    return (ev && (ev.delayedSupplierCount > 0 || ev.delayedPoCount > 0)) || s.nativeMetrics.supplierOnTimeRatePct < 88;
  });
  if (supplierIssueCos.length >= 2) {
    insights.push({
      portfolioId: portfolio.id,
      category: 'SUPPLIER_DELAY',
      title: `Recurring Supplier Reliability Pressure Across ${supplierIssueCos.length} Companies`,
      patternSummary: `${supplierIssueCos.map((c) => `${c.workspaceName} (${c.nativeMetrics.supplierOnTimeRatePct}% avg on-time)`).join(', ')} each show sub-88% supplier delivery rates or delayed purchase orders.`,
      affectedWorkspaceIds: supplierIssueCos.map((c) => c.workspaceId),
      affectedWorkspaceNames: supplierIssueCos.map((c) => c.workspaceName),
      causationCaveat:
        'Similar supplier delay metrics across independent subsidiaries do not prove they share the same vendor or carrier root cause; verify vendor master IDs before consolidating procurement.',
      severity: supplierIssueCos.some((c) => c.nativeMetrics.supplierOnTimeRatePct < 78) ? 'HIGH' : 'MEDIUM',
    });
  }

  // 2. Cross-Company Operational Bottleneck Pattern
  const bottleneckCos = snapshots.filter((s) => (evalMap.get(s.workspaceId)?.bottleneckCount || 0) >= 2);
  if (bottleneckCos.length >= 2) {
    insights.push({
      portfolioId: portfolio.id,
      category: 'BOTTLENECK',
      title: `Operational Process Bottlenecks Detected in ${bottleneckCos.length} Entities`,
      patternSummary: `${bottleneckCos.map((c) => `${c.workspaceName} (${evalMap.get(c.workspaceId)?.bottleneckCount} delayed/blocked workflows)`).join(', ')} report recurring operational delays or failures.`,
      affectedWorkspaceIds: bottleneckCos.map((c) => c.workspaceId),
      affectedWorkspaceNames: bottleneckCos.map((c) => c.workspaceName),
      causationCaveat:
        'Observed workflow delays reflect local task backlogs in separate workspaces and do not automatically indicate a shared system outage or common management bottleneck.',
      severity: 'HIGH',
    });
  }

  // 3. Expense Ratio & Operating Efficiency Divergence
  const validExpCos = snapshots.filter((s) => s.nativeMetrics.revenue > 0);
  if (validExpCos.length >= 2) {
    const sorted = [...validExpCos].sort((a, b) => b.nativeMetrics.expenseRatioPct - a.nativeMetrics.expenseRatioPct);
    const highest = sorted[0];
    const lowest = sorted[sorted.length - 1];
    const gap = round2(highest.nativeMetrics.expenseRatioPct - lowest.nativeMetrics.expenseRatioPct);
    if (gap >= 10) {
      insights.push({
        portfolioId: portfolio.id,
        category: 'EXPENSE_EFFICIENCY',
        title: `Operating Expense Ratio Spread of ${gap}pp Across Portfolio`,
        patternSummary: `${highest.workspaceName} carries a ${highest.nativeMetrics.expenseRatioPct}% operating expense ratio vs ${lowest.workspaceName} at ${lowest.nativeMetrics.expenseRatioPct}%.`,
        affectedWorkspaceIds: [highest.workspaceId, lowest.workspaceId],
        affectedWorkspaceNames: [highest.workspaceName, lowest.workspaceName],
        causationCaveat:
          'Expense ratio differences across companies may reflect structural industry cost models (e.g., labor-intensive manufacturing vs digital retail) rather than avoidable overhead waste.',
        severity: highest.nativeMetrics.operatingMarginPct < 5 ? 'HIGH' : 'MEDIUM',
      });
    }
  }

  // 4. Multi-Company Inventory Replenishment Pressure
  const invRiskCos = snapshots.filter((s) => (evalMap.get(s.workspaceId)?.lowStockCount || 0) >= 1);
  if (invRiskCos.length >= 2) {
    insights.push({
      portfolioId: portfolio.id,
      category: 'INVENTORY_RISK',
      title: `Low-Stock Exposure Across ${invRiskCos.length} Workspaces`,
      patternSummary: `${invRiskCos.map((c) => `${c.workspaceName} (${evalMap.get(c.workspaceId)?.lowStockCount} SKUs below reorder)`).join(', ')} show active reorder buffer breaches.`,
      affectedWorkspaceIds: invRiskCos.map((c) => c.workspaceId),
      affectedWorkspaceNames: invRiskCos.map((c) => c.workspaceName),
      causationCaveat:
        'Co-occurring low-stock alerts do not prove a synchronized demand surge across companies; check individual SKU velocity and reorder thresholds locally.',
      severity: 'MEDIUM',
    });
  }

  // 5. Overdue Receivables Concentration
  const arCos = snapshots.filter((s) => s.nativeMetrics.overdueReceivables > 0);
  if (arCos.length >= 2) {
    insights.push({
      portfolioId: portfolio.id,
      category: 'RECEIVABLES',
      title: `Overdue Receivables Present in ${arCos.length} Portfolio Companies`,
      patternSummary: `${arCos.map((c) => `${c.workspaceName} (${c.currency} ${Math.round(c.nativeMetrics.overdueReceivables).toLocaleString()})`).join(', ')} carry unpaid overdue customer invoices.`,
      affectedWorkspaceIds: arCos.map((c) => c.workspaceId),
      affectedWorkspaceNames: arCos.map((c) => c.workspaceName),
      causationCaveat:
        'Overdue receivables across subsidiaries do not imply shared delinquent customers or macro credit contraction unless customer counterparties overlap.',
      severity: 'MEDIUM',
    });
  }

  return insights;
}
