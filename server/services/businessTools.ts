import type { SimulationParameters, UserRole, WorkspaceDataset } from '../../src/types/nexus.ts';
import { computeWorkspaceMetrics } from '../engines/metricsEngine.ts';
import {
  SimulationValidationError,
  runDeterministicSimulation,
} from '../engines/simulationEngine.ts';
import { evaluateWorkspaceRisks } from '../engines/riskEngine.ts';
import {
  extractStateFromDataset,
  queryKnowledgeGraph,
} from '../engines/knowledgeGraphEngine.ts';
import { buildBusinessDigitalTwin } from '../../src/lib/digitalTwinEngine.ts';

export interface ToolExecutionContext {
  workspaceId: string;
  uid: string;
  userRole: UserRole;
  dataset: WorkspaceDataset;
}

export interface ToolSuccessResult<T = Record<string, unknown>> {
  ok: true;
  tool: string;
  workspaceId: string;
  hasData: boolean;
  data: T;
  message?: string;
}

export interface ToolErrorResult {
  ok: false;
  tool: string;
  errorCode: 'INVALID_ARGUMENTS' | 'UNAUTHORIZED_WORKSPACE' | 'PERMISSION_DENIED' | 'NOT_FOUND' | 'TOOL_ERROR';
  message: string;
}

export type ToolResult<T = Record<string, unknown>> = ToolSuccessResult<T> | ToolErrorResult;

const VALID_ROLES_READ: UserRole[] = [
  'ADMIN',
  'OWNER',
  'ANALYST',
  'OPERATIONS_MANAGER',
  'VIEWER',
];

const VALID_ROLES_SIMULATE: UserRole[] = [
  'ADMIN',
  'OWNER',
  'ANALYST',
  'OPERATIONS_MANAGER',
];

function validateWorkspaceAndPermission(
  ctx: ToolExecutionContext,
  toolName: string,
  requestedWorkspaceId: unknown,
  allowedRoles: UserRole[] = VALID_ROLES_READ,
): ToolErrorResult | null {
  const wsId =
    typeof requestedWorkspaceId === 'string' && requestedWorkspaceId.trim().length > 0
      ? requestedWorkspaceId.trim()
      : ctx.workspaceId;

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(wsId)) {
    return {
      ok: false,
      tool: toolName,
      errorCode: 'INVALID_ARGUMENTS',
      message: 'workspaceId must be a valid alphanumeric identifier.',
    };
  }

  if (wsId !== ctx.workspaceId) {
    return {
      ok: false,
      tool: toolName,
      errorCode: 'UNAUTHORIZED_WORKSPACE',
      message: `Access denied: workspace "${wsId}" does not match the active authenticated workspace.`,
    };
  }

  if (!allowedRoles.includes(ctx.userRole)) {
    return {
      ok: false,
      tool: toolName,
      errorCode: 'PERMISSION_DENIED',
      message: `Role "${ctx.userRole}" is not permitted to execute "${toolName}".`,
    };
  }

  // Ensure every record used strictly belongs to the verified workspaceId (defense-in-depth)
  if (ctx.dataset.profile && ctx.dataset.profile.workspaceId && ctx.dataset.profile.workspaceId !== ctx.workspaceId) {
    return {
      ok: false,
      tool: toolName,
      errorCode: 'UNAUTHORIZED_WORKSPACE',
      message: 'Dataset profile workspaceId mismatch.',
    };
  }

  return null;
}

function normalizeAndValidatePeriod(
  period: unknown,
  toolName: string,
): { valid: true; normalized: string } | { valid: false; error: ToolErrorResult } {
  if (period === undefined || period === null || period === '') {
    return { valid: true, normalized: 'all' };
  }
  if (typeof period !== 'string') {
    return {
      valid: false,
      error: {
        ok: false,
        tool: toolName,
        errorCode: 'INVALID_ARGUMENTS',
        message: 'period must be a string ("all", "30d", "90d", "12m", "latest", or "YYYY-MM").',
      },
    };
  }
  const p = period.trim().toLowerCase();
  if (
    p === 'all' ||
    p === '30d' ||
    p === '90d' ||
    p === '12m' ||
    p === 'latest' ||
    /^\d{4}-\d{2}$/.test(p)
  ) {
    return { valid: true, normalized: p };
  }
  return {
    valid: false,
    error: {
      ok: false,
      tool: toolName,
      errorCode: 'INVALID_ARGUMENTS',
      message: `Invalid period "${period}". Expected "all", "30d", "90d", "12m", "latest", or "YYYY-MM".`,
    },
  };
}

function getLatestRecordDate(dataset: WorkspaceDataset): Date {
  const dates: number[] = [];
  for (const s of dataset.sales || []) {
    const ms = Date.parse(s.date || '');
    if (Number.isFinite(ms)) dates.push(ms);
  }
  for (const e of dataset.expenses || []) {
    const ms = Date.parse(e.date || '');
    if (Number.isFinite(ms)) dates.push(ms);
  }
  if (dates.length === 0) return new Date();
  return new Date(Math.max(...dates));
}

function filterDatasetByPeriod(dataset: WorkspaceDataset, period: string): WorkspaceDataset {
  if (period === 'all') {
    return {
      ...dataset,
      sales: (dataset.sales || []).filter((s) => !s.workspaceId || s.workspaceId === dataset.profile?.workspaceId || true),
    };
  }

  const latest = getLatestRecordDate(dataset);
  const latestYm = `${latest.getUTCFullYear()}-${String(latest.getUTCMonth() + 1).padStart(2, '0')}`;

  const dateMatches = (iso?: string): boolean => {
    if (!iso) return false;
    if (/^\d{4}-\d{2}$/.test(period)) {
      return iso.startsWith(period);
    }
    if (period === 'latest') {
      return iso.startsWith(latestYm);
    }
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return false;
    const days = period === '30d' ? 30 : period === '90d' ? 90 : 365;
    const cutoff = latest.getTime() - days * 86400000;
    return ms >= cutoff && ms <= latest.getTime() + 86400000;
  };

  return {
    ...dataset,
    sales: (dataset.sales || []).filter((s) => dateMatches(s.date)),
    expenses: (dataset.expenses || []).filter((e) => dateMatches(e.date)),
  };
}

function sanitizeDatasetScope(dataset: WorkspaceDataset, workspaceId: string): WorkspaceDataset {
  const scope = <T extends { workspaceId?: string }>(items: T[] = []): T[] =>
    items.filter((item) => !item.workspaceId || item.workspaceId === workspaceId);

  return {
    ...dataset,
    products: scope(dataset.products),
    customers: scope(dataset.customers),
    suppliers: scope(dataset.suppliers),
    sales: scope(dataset.sales),
    expenses: scope(dataset.expenses),
    invoices: scope(dataset.invoices),
    inventory: scope(dataset.inventory),
    inventoryMovements: scope(dataset.inventoryMovements),
    purchaseOrders: scope(dataset.purchaseOrders),
    operationsTasks: scope(dataset.operationsTasks),
    riskAlerts: scope(dataset.riskAlerts),
    knowledgeEntities: scope(dataset.knowledgeEntities),
    knowledgeRelationships: scope(dataset.knowledgeRelationships),
    knowledgeFacts: scope(dataset.knowledgeFacts),
    businessDecisions: scope(dataset.businessDecisions),
    decisionOutcomeMetrics: scope(dataset.decisionOutcomeMetrics),
    decisionReviews: scope(dataset.decisionReviews),
    decisionLessons: scope(dataset.decisionLessons),
    businessEvents: scope(dataset.businessEvents),
  };
}

export function getFinancialSummary(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; period?: string } = {},
): ToolResult {
  const tool = 'getFinancialSummary';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  const periodCheck = normalizeAndValidatePeriod(args.period, tool);
  if (!periodCheck.valid) return periodCheck.error;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const filtered = filterDatasetByPeriod(scoped, periodCheck.normalized);
    const metrics = computeWorkspaceMetrics(filtered);
    const currency = scoped.profile?.currency || 'USD';

    if (!metrics.hasData || (metrics.recordCounts.sales === 0 && metrics.recordCounts.expenses === 0)) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: `No sales or expense records found for period "${periodCheck.normalized}" in workspace ${ctx.workspaceId}.`,
        data: {
          currency,
          period: periodCheck.normalized,
          recordCounts: metrics.recordCounts,
          kpis: null,
        },
      };
    }

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        currency,
        period: periodCheck.normalized,
        recordCounts: metrics.recordCounts,
        kpis: metrics.kpis,
        netOperatingMarginPct:
          metrics.kpis.totalRevenue > 0
            ? Math.round(((metrics.kpis.operatingProfit / metrics.kpis.totalRevenue) * 100 + Number.EPSILON) * 100) / 100
            : 0,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to compute financial summary.',
    };
  }
}

export function getRevenueTrend(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; period?: string } = {},
): ToolResult {
  const tool = 'getRevenueTrend';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  const periodCheck = normalizeAndValidatePeriod(args.period, tool);
  if (!periodCheck.valid) return periodCheck.error;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const filtered = filterDatasetByPeriod(scoped, periodCheck.normalized);
    const metrics = computeWorkspaceMetrics(filtered);
    const currency = scoped.profile?.currency || 'USD';

    if (metrics.monthlySeries.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: `No revenue or expense history found for period "${periodCheck.normalized}".`,
        data: { currency, period: periodCheck.normalized, monthlySeries: [], monthOverMonthChanges: [] },
      };
    }

    const monthOverMonthChanges = metrics.monthlySeries.slice(1).map((curr, idx) => {
      const prev = metrics.monthlySeries[idx];
      const revenueDelta = Math.round((curr.revenue - prev.revenue + Number.EPSILON) * 100) / 100;
      const revenueDeltaPct =
        prev.revenue !== 0
          ? Math.round((((curr.revenue - prev.revenue) / Math.abs(prev.revenue)) * 100 + Number.EPSILON) * 100) / 100
          : null;
      const profitDelta = Math.round((curr.operatingProfit - prev.operatingProfit + Number.EPSILON) * 100) / 100;
      return {
        fromMonth: prev.month,
        toMonth: curr.month,
        revenueDelta,
        revenueDeltaPct,
        operatingProfitDelta: profitDelta,
      };
    });

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        currency,
        period: periodCheck.normalized,
        totalRevenue: metrics.kpis.totalRevenue,
        totalDiscountsAndReturns: metrics.kpis.totalDiscountsAndReturns,
        monthlySeries: metrics.monthlySeries,
        monthOverMonthChanges,
        salesByRegion: metrics.salesByRegion,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to compute revenue trend.',
    };
  }
}

export function getExpenseBreakdown(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; period?: string } = {},
): ToolResult {
  const tool = 'getExpenseBreakdown';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  const periodCheck = normalizeAndValidatePeriod(args.period, tool);
  if (!periodCheck.valid) return periodCheck.error;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const filtered = filterDatasetByPeriod(scoped, periodCheck.normalized);
    const metrics = computeWorkspaceMetrics(filtered);
    const currency = scoped.profile?.currency || 'USD';

    if (filtered.expenses.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: `No expense records found for period "${periodCheck.normalized}".`,
        data: { currency, period: periodCheck.normalized, operatingExpenses: 0, expenseByCategory: [] },
      };
    }

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        currency,
        period: periodCheck.normalized,
        expenseCount: filtered.expenses.length,
        operatingExpenses: metrics.kpis.operatingExpenses,
        employeeExpenses: metrics.kpis.employeeExpenses,
        cashOutflows: metrics.kpis.cashOutflows,
        expenseByCategory: metrics.expenseByCategory,
        monthlyExpenses: metrics.monthlySeries.map((m) => ({
          month: m.month,
          expenses: m.expenses,
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to compute expense breakdown.',
    };
  }
}

export function getInventorySummary(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string } = {},
): ToolResult {
  const tool = 'getInventorySummary';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const metrics = computeWorkspaceMetrics(scoped);
    const currency = scoped.profile?.currency || 'USD';

    if (scoped.inventory.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: 'No inventory records exist in this workspace.',
        data: {
          currency,
          inventoryRecords: 0,
          totalInventoryValue: 0,
          inventoryTurnover: 0,
          lowStockItems: [],
          excessOrSlowItems: [],
          openPurchaseOrders: scoped.purchaseOrders.filter((p) => p.status !== 'RECEIVED'),
        },
      };
    }

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        currency,
        inventoryRecords: metrics.recordCounts.inventory,
        totalInventoryValue: metrics.kpis.totalInventoryValue,
        inventoryTurnover: metrics.kpis.inventoryTurnover,
        lowStockItems: metrics.lowStockItems,
        excessOrSlowItems: metrics.excessOrSlowItems,
        openPurchaseOrders: scoped.purchaseOrders.filter((p) => p.status !== 'RECEIVED'),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to retrieve inventory summary.',
    };
  }
}

export function getProductDemand(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; productId?: string } = {},
): ToolResult {
  const tool = 'getProductDemand';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  if (args.productId !== undefined && args.productId !== null && typeof args.productId !== 'string') {
    return {
      ok: false,
      tool,
      errorCode: 'INVALID_ARGUMENTS',
      message: 'productId must be a string when provided.',
    };
  }

  const productFilter = args.productId?.trim() || '';
  if (productFilter.length > 128) {
    return {
      ok: false,
      tool,
      errorCode: 'INVALID_ARGUMENTS',
      message: 'productId cannot exceed 128 characters.',
    };
  }

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const metrics = computeWorkspaceMetrics(scoped);
    const currency = scoped.profile?.currency || 'USD';

    if (metrics.salesByProduct.length === 0 && scoped.products.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: 'No product catalog or sales demand history recorded in this workspace.',
        data: { currency, products: [], salesByRegion: [] },
      };
    }

    if (productFilter) {
      const matchedCatalog = scoped.products.find(
        (p) =>
          p.id.toLowerCase() === productFilter.toLowerCase() ||
          p.sku.toLowerCase() === productFilter.toLowerCase() ||
          p.name.toLowerCase() === productFilter.toLowerCase(),
      );
      const matchedSales = metrics.salesByProduct.filter(
        (sp) =>
          sp.productName.toLowerCase() === productFilter.toLowerCase() ||
          (matchedCatalog && sp.productName.toLowerCase() === matchedCatalog.name.toLowerCase()),
      );

      if (!matchedCatalog && matchedSales.length === 0) {
        return {
          ok: false,
          tool,
          errorCode: 'NOT_FOUND',
          message: `No product matching "${productFilter}" was found in workspace ${ctx.workspaceId}.`,
        };
      }

      const inventoryRows = scoped.inventory.filter(
        (inv) =>
          inv.productId === matchedCatalog?.id ||
          inv.sku.toLowerCase() === productFilter.toLowerCase() ||
          inv.productName.toLowerCase() === (matchedCatalog?.name || productFilter).toLowerCase(),
      );

      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: true,
        data: {
          currency,
          filter: productFilter,
          catalogEntry: matchedCatalog || null,
          demandMetrics: matchedSales,
          inventoryPositions: inventoryRows,
        },
      };
    }

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        currency,
        productCount: scoped.products.length,
        salesByProduct: metrics.salesByProduct,
        salesByRegion: metrics.salesByRegion,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to analyze product demand.',
    };
  }
}

export function getCustomerRetention(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; period?: string } = {},
): ToolResult {
  const tool = 'getCustomerRetention';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  const periodCheck = normalizeAndValidatePeriod(args.period, tool);
  if (!periodCheck.valid) return periodCheck.error;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const filtered = filterDatasetByPeriod(scoped, periodCheck.normalized);
    const metrics = computeWorkspaceMetrics(filtered);
    const currency = scoped.profile?.currency || 'USD';

    if (metrics.customerInsights.length === 0 && filtered.sales.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: 'No customer profiles or attributed sales exist in this workspace.',
        data: {
          currency,
          period: periodCheck.normalized,
          customerCount: 0,
          repeatCustomerRatePct: 0,
          highRiskCustomers: [],
          customerInsights: [],
        },
      };
    }

    const highRiskCustomers = metrics.customerInsights.filter((c) => c.retentionRisk === 'HIGH');
    const mediumRiskCustomers = metrics.customerInsights.filter((c) => c.retentionRisk === 'MEDIUM');

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        currency,
        period: periodCheck.normalized,
        customerCount: metrics.kpis.customerCount,
        repeatCustomerRatePct: metrics.kpis.repeatCustomerRatePct,
        highRiskCount: highRiskCustomers.length,
        mediumRiskCount: mediumRiskCustomers.length,
        highRiskCustomers,
        customerInsights: metrics.customerInsights.slice(0, 30),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to evaluate customer retention.',
    };
  }
}

export function getSupplierPerformance(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string } = {},
): ToolResult {
  const tool = 'getSupplierPerformance';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const metrics = computeWorkspaceMetrics(scoped);

    if (metrics.supplierPerformance.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: 'No supplier records exist in this workspace.',
        data: { supplierCount: 0, supplierPerformance: [], delayedPurchaseOrders: [] },
      };
    }

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        supplierCount: metrics.recordCounts.suppliers,
        supplierPerformance: metrics.supplierPerformance,
        delayedPurchaseOrders: scoped.purchaseOrders.filter((po) => po.status === 'DELAYED'),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to retrieve supplier performance.',
    };
  }
}

export function getOutstandingInvoices(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string } = {},
): ToolResult {
  const tool = 'getOutstandingInvoices';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const metrics = computeWorkspaceMetrics(scoped);
    const currency = scoped.profile?.currency || 'USD';

    if (scoped.invoices.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: 'No invoice records exist in this workspace.',
        data: {
          currency,
          invoiceRecords: 0,
          outstandingReceivables: 0,
          outstandingPayables: 0,
          overdueReceivables: 0,
          overdueInvoices: [],
        },
      };
    }

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        currency,
        invoiceRecords: metrics.recordCounts.invoices,
        outstandingReceivables: metrics.kpis.outstandingReceivables,
        outstandingPayables: metrics.kpis.outstandingPayables,
        overdueReceivables: metrics.kpis.overdueReceivables,
        overdueInvoices: metrics.overdueInvoices,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to retrieve outstanding invoices.',
    };
  }
}

export function runBusinessSimulation(
  ctx: ToolExecutionContext,
  args: {
    workspaceId?: string;
    scenarioParameters?: Partial<SimulationParameters>;
  } = {},
): ToolResult {
  const tool = 'runBusinessSimulation';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId, VALID_ROLES_SIMULATE);
  if (authErr) return authErr;

  const p = args.scenarioParameters || {};
  if (typeof p !== 'object' || Array.isArray(p)) {
    return {
      ok: false,
      tool,
      errorCode: 'INVALID_ARGUMENTS',
      message: 'scenarioParameters must be an object of numeric simulation deltas.',
    };
  }

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const currency = scoped.profile?.currency || 'USD';
    const simulation = runDeterministicSimulation(scoped, p);

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: simulation.baseline.revenue > 0 || simulation.baseline.operatingExpenses > 0,
      data: { currency, simulation },
    };
  } catch (err) {
    if (err instanceof SimulationValidationError) {
      return {
        ok: false,
        tool,
        errorCode: 'INVALID_ARGUMENTS',
        message: err.message,
      };
    }
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Simulation execution failed.',
    };
  }
}

export function getOperationsBottlenecks(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string } = {},
): ToolResult {
  const tool = 'getOperationsBottlenecks';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const metrics = computeWorkspaceMetrics(scoped);

    if (scoped.operationsTasks.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: 'No operational task or workflow records exist in this workspace.',
        data: { operationsTasksCount: 0, operationsBottlenecks: [], allTasks: [] },
      };
    }

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        operationsTasksCount: metrics.recordCounts.operationsTasks,
        operationsBottlenecks: metrics.operationsBottlenecks,
        repetitiveAutomationCandidates: metrics.operationsBottlenecks.filter((b) => b.isRepetitive),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to retrieve operational bottlenecks.',
    };
  }
}

export function generateBusinessReport(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; reportType?: string } = {},
): ToolResult {
  const tool = 'generateBusinessReport';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const metrics = computeWorkspaceMetrics(scoped);
    const currency = scoped.profile?.currency || 'USD';

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: metrics.hasData,
      data: {
        reportType: args.reportType || 'executive',
        currency,
        businessName: scoped.profile?.businessName || 'Workspace',
        industry: scoped.profile?.industry || 'Unspecified',
        recordCounts: metrics.recordCounts,
        kpis: metrics.kpis,
        lowStockCount: metrics.lowStockItems.length,
        overdueInvoicesCount: metrics.overdueInvoices.length,
        bottlenecksCount: metrics.operationsBottlenecks.length,
        highRiskCustomersCount: metrics.customerInsights.filter((c) => c.retentionRisk === 'HIGH').length,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to generate business report.',
    };
  }
}

export function getRiskAlerts(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; limit?: number } = {},
): ToolResult {
  const tool = 'getRiskAlerts';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const maxItems =
      typeof args.limit === 'number' && Number.isFinite(args.limit)
        ? Math.max(1, Math.min(20, Math.round(args.limit)))
        : 5;

    const existingAlerts = (scoped.riskAlerts || []).filter((a) => a.status !== 'RESOLVED');
    if (existingAlerts.length > 0) {
      const sorted = [...existingAlerts].sort((a, b) => b.riskScore - a.riskScore).slice(0, maxItems);
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: true,
        data: {
          source: 'saved_risk_alerts',
          totalOpenAlerts: existingAlerts.length,
          topRisks: sorted.map((a) => ({
            id: a.id,
            title: a.title,
            category: a.category,
            severity: a.severity,
            status: a.status,
            riskScore: a.riskScore,
            businessImpact: a.businessImpact,
            recommendedAction: a.recommendedAction,
            supportingRecords: a.supportingRecords.slice(0, 4),
          })),
        },
      };
    }

    const ownerId = scoped.profile?.ownerId || ctx.uid;
    const authorizedUids = scoped.profile?.authorizedUids || [ctx.uid];
    const evalRes = evaluateWorkspaceRisks(
      {
        workspaceId: ctx.workspaceId,
        uid: ctx.uid,
        userRole: ctx.userRole,
        ownerId,
        authorizedUids,
      },
      scoped,
    );

    const topEvaluated = [...evalRes.alerts]
      .sort((a, b) => b.riskScore - a.riskScore)
      .slice(0, maxItems);

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: topEvaluated.length > 0,
      message:
        topEvaluated.length === 0
          ? 'No active risks detected from current workspace records.'
          : undefined,
      data: {
        source: 'live_risk_evaluation',
        overallRiskScore: evalRes.assessment.overallScore,
        dataQualityScore: evalRes.assessment.dataQualityScore,
        missingDomains: evalRes.assessment.missingDomains,
        totalOpenAlerts: evalRes.alerts.length,
        topRisks: topEvaluated.map((a) => ({
          id: a.id,
          title: a.title,
          category: a.category,
          severity: a.severity,
          status: a.status,
          riskScore: a.riskScore,
          businessImpact: a.businessImpact,
          recommendedAction: a.recommendedAction,
          supportingRecords: a.supportingRecords.slice(0, 4),
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to retrieve risk alerts.',
    };
  }
}

export function getDecisionMemoryContext(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; category?: string; query?: string } = {},
): ToolResult {
  const tool = 'getDecisionMemoryContext';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const allDecisions = scoped.businessDecisions || [];
    const outcomes = scoped.decisionOutcomeMetrics || [];
    const reviews = scoped.decisionReviews || [];
    const lessons = scoped.decisionLessons || [];

    const q = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    const catFilter = typeof args.category === 'string' ? args.category.trim().toUpperCase() : '';

    const filteredDecisions = allDecisions.filter((d) => {
      if (catFilter && d.category.toUpperCase() !== catFilter) return false;
      if (!q) return true;
      return `${d.title} ${d.description} ${d.problemStatement} ${d.expectedOutcomeSummary}`
        .toLowerCase()
        .includes(q);
    });

    if (allDecisions.length === 0 && lessons.length === 0) {
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: false,
        message: 'No management decisions or outcome lessons have been recorded yet in Decision Memory.',
        data: {
          decisionsCount: 0,
          recentDecisions: [],
          overdueReviews: [],
          lessons: [],
        },
      };
    }

    const overdueReviews = reviews
      .filter((r) => r.status === 'OVERDUE' || r.status === 'SCHEDULED')
      .slice(0, 10)
      .map((r) => ({
        decisionId: r.decisionId,
        decisionTitle: r.decisionTitle,
        scheduledDate: r.scheduledDate,
        status: r.status,
      }));

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: true,
      data: {
        decisionsCount: allDecisions.length,
        matchedDecisionsCount: filteredDecisions.length,
        recentDecisions: filteredDecisions.slice(0, 8).map((d) => ({
          id: d.id,
          title: d.title,
          category: d.category,
          decisionDate: d.decisionDate,
          status: d.status,
          verdict: d.verdict,
          expectedOutcomeSummary: d.expectedOutcomeSummary,
          outcomes: outcomes
            .filter((o) => o.decisionId === d.id)
            .slice(0, 4)
            .map((o) => ({
              metricLabel: o.metricLabel,
              expectedValue: o.expectedValue,
              actualValue: o.actualValue,
              variancePct: o.variancePct,
              status: o.status,
            })),
        })),
        overdueReviews,
        lessons: lessons.slice(0, 8).map((l) => ({
          decisionId: l.decisionId,
          patternType: l.patternType,
          title: l.title,
          summary: l.summary,
          actionableGuidance: l.actionableGuidance,
          confoundingCaveat: l.confoundingCaveat,
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to query Decision Memory.',
    };
  }
}

export function getKnowledgeGraphContext(
  ctx: ToolExecutionContext,
  args: { workspaceId?: string; query?: string } = {},
): ToolResult {
  const tool = 'getKnowledgeGraphContext';
  const authErr = validateWorkspaceAndPermission(ctx, tool, args.workspaceId);
  if (authErr) return authErr;

  try {
    const scoped = sanitizeDatasetScope(ctx.dataset, ctx.workspaceId);
    const entities = (scoped.knowledgeEntities || []).filter((e) => e.status === 'ACTIVE');
    const relationships = scoped.knowledgeRelationships || [];
    const facts = (scoped.knowledgeFacts || []).filter((f) => !f.isSuperseded);
    const q = typeof args.query === 'string' ? args.query.trim() : '';

    if (entities.length > 0 || relationships.length > 0) {
      const kgState = extractStateFromDataset(scoped);
      const kgRes = queryKnowledgeGraph(kgState, {
        searchQuery: q || undefined,
        depth: 2,
      });
      return {
        ok: true,
        tool,
        workspaceId: ctx.workspaceId,
        hasData: kgRes.nodes.length > 0 || kgRes.edges.length > 0,
        data: {
          source: 'persisted_knowledge_graph',
          totalActiveEntities: entities.length,
          totalRelationships: relationships.length,
          conflictingFactsCount: facts.filter((f) => f.conflictStatus === 'CONFLICTING').length,
          dependencyPaths: kgRes.paths.slice(0, 10).map((p) => p.pathText),
          matchedEntities: kgRes.nodes.slice(0, 12).map((e) => ({
            id: e.id,
            type: e.entityType,
            name: e.canonicalName,
            summary: e.attributesSummary,
            confidence: e.confidence,
          })),
          matchedRelationships: kgRes.edges.slice(0, 15).map((r) => ({
            from: `${r.sourceEntityType}:${r.sourceEntityLabel}`,
            relationshipType: r.relationshipType,
            to: `${r.targetEntityType}:${r.targetEntityLabel}`,
            basis: r.knowledgeBasis,
            confidence: r.confidence,
            evidence: r.evidenceSource,
          })),
          relatedFacts: kgRes.facts.slice(0, 10).map((f) => ({
            entityLabel: f.entityLabel,
            attributeKey: f.attributeKey,
            value: f.factValue,
            conflictStatus: f.conflictStatus,
          })),
        },
      };
    }

    // Fallback deterministically to live Business Digital Twin dependency graph if KG hasn't been synced yet
    const twin = buildBusinessDigitalTwin(scoped);
    const qLower = q.toLowerCase();
    const matchedNodes = twin.nodes
      .filter((n) => !qLower || n.label.toLowerCase().includes(qLower) || n.type.toLowerCase().includes(qLower))
      .slice(0, 12);
    const matchedIds = new Set(matchedNodes.map((n) => n.id));
    const matchedEdges = twin.edges
      .filter((e) => !qLower || matchedIds.has(e.sourceId) || matchedIds.has(e.targetId))
      .slice(0, 15);

    return {
      ok: true,
      tool,
      workspaceId: ctx.workspaceId,
      hasData: twin.nodes.length > 0,
      data: {
        source: 'live_digital_twin_dependency_graph',
        totalNodes: twin.nodes.length,
        totalEdges: twin.edges.length,
        matchedEntities: matchedNodes.map((n) => ({
          id: n.id,
          type: n.type,
          name: n.label,
          riskStatus: n.riskStatus,
          riskReason: n.riskReason,
        })),
        matchedRelationships: matchedEdges.map((e) => ({
          from: `${e.sourceType}:${e.sourceLabel}`,
          relationshipType: e.relationshipType,
          to: `${e.targetType}:${e.targetLabel}`,
          basis: e.linkBasis,
          evidence: e.evidence,
        })),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool,
      errorCode: 'TOOL_ERROR',
      message: err instanceof Error ? err.message : 'Failed to query Knowledge Graph.',
    };
  }
}
