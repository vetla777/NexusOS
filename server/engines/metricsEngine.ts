import type { WorkspaceDataset } from '../../src/types/nexus.ts';

export interface WorkspaceMetricsSummary {
  hasData: boolean;
  recordCounts: {
    sales: number;
    expenses: number;
    products: number;
    customers: number;
    suppliers: number;
    inventory: number;
    invoices: number;
    purchaseOrders: number;
    operationsTasks: number;
  };
  kpis: {
    totalRevenue: number;
    totalDiscountsAndReturns: number;
    totalCogs: number;
    grossProfit: number;
    grossMarginPct: number;
    operatingExpenses: number;
    employeeExpenses: number;
    operatingProfit: number;
    cashBalance: number | null;
    cashInflows: number;
    cashOutflows: number;
    outstandingReceivables: number;
    outstandingPayables: number;
    overdueReceivables: number;
    totalInventoryValue: number;
    inventoryTurnover: number;
    customerCount: number;
    repeatCustomerRatePct: number;
  };
  monthlySeries: Array<{
    month: string;
    revenue: number;
    cogs: number;
    grossProfit: number;
    expenses: number;
    operatingProfit: number;
    cashFlow: number;
  }>;
  expenseByCategory: Array<{ category: string; amount: number; sharePct: number }>;
  salesByProduct: Array<{
    productName: string;
    units: number;
    revenue: number;
    cogs: number;
    grossProfit: number;
    marginPct: number;
  }>;
  salesByRegion: Array<{ region: string; revenue: number; orders: number }>;
  lowStockItems: Array<{
    sku: string;
    productName: string;
    warehouse: string;
    quantityOnHand: number;
    reorderThreshold: number;
    estimatedDaysCover: number | null;
    recommendedReorderQty: number;
  }>;
  excessOrSlowItems: Array<{
    sku: string;
    productName: string;
    quantityOnHand: number;
    daysInStock: number;
    inventoryValue: number;
  }>;
  supplierPerformance: Array<{
    name: string;
    avgLeadTimeDays: number;
    onTimeRate: number;
    missedDeliveries: number;
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  }>;
  customerInsights: Array<{
    name: string;
    segment: string;
    region: string;
    orderCount: number;
    totalSpend: number;
    daysSinceLastOrder: number | null;
    retentionRisk: 'LOW' | 'MEDIUM' | 'HIGH';
    riskReason: string;
  }>;
  overdueInvoices: Array<{
    invoiceNumber: string;
    type: string;
    counterparty: string;
    dueDate: string;
    outstandingAmount: number;
  }>;
  operationsBottlenecks: Array<{
    processName: string;
    department: string;
    status: string;
    cycleTimeHours: number;
    failureCount: number;
    costImpact: number;
    isRepetitive: boolean;
  }>;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function computeWorkspaceMetrics(
  dataset: WorkspaceDataset,
  referenceDateIso?: string,
): WorkspaceMetricsSummary {
  const sales = dataset.sales || [];
  const expenses = dataset.expenses || [];
  const products = dataset.products || [];
  const customers = dataset.customers || [];
  const suppliers = dataset.suppliers || [];
  const inventory = dataset.inventory || [];
  const invoices = dataset.invoices || [];
  const purchaseOrders = dataset.purchaseOrders || [];
  const operationsTasks = dataset.operationsTasks || [];

  const hasData =
    sales.length > 0 ||
    expenses.length > 0 ||
    products.length > 0 ||
    inventory.length > 0 ||
    invoices.length > 0;

  let totalRevenue = 0;
  let totalDiscountsAndReturns = 0;
  let totalCogs = 0;
  let cashInflows = 0;

  const monthlyMap = new Map<
    string,
    { revenue: number; cogs: number; expenses: number; cashIn: number; cashOut: number }
  >();
  const productMap = new Map<string, { units: number; revenue: number; cogs: number }>();
  const regionMap = new Map<string, { revenue: number; orders: number }>();
  const customerOrderMap = new Map<string, { count: number; spend: number; lastDate: string }>();

  for (const s of sales) {
    const rev = Number(s.netRevenue) || 0;
    const cogs = Number(s.cogs) || 0;
    const disc = Number(s.discount) || 0;
    const ret = Number(s.returns) || 0;
    const qty = Number(s.quantity) || 0;

    totalRevenue += rev;
    totalDiscountsAndReturns += disc + ret;
    totalCogs += cogs;
    if (s.paymentStatus === 'PAID') {
      cashInflows += rev;
    }

    const month = (s.date || '').slice(0, 7) || 'Unknown';
    const mEntry = monthlyMap.get(month) || { revenue: 0, cogs: 0, expenses: 0, cashIn: 0, cashOut: 0 };
    mEntry.revenue += rev;
    mEntry.cogs += cogs;
    if (s.paymentStatus === 'PAID') mEntry.cashIn += rev;
    monthlyMap.set(month, mEntry);

    const pKey = s.productName || 'Unspecified Product';
    const pEntry = productMap.get(pKey) || { units: 0, revenue: 0, cogs: 0 };
    pEntry.units += qty;
    pEntry.revenue += rev;
    pEntry.cogs += cogs;
    productMap.set(pKey, pEntry);

    const rKey = s.region || 'Unassigned';
    const rEntry = regionMap.get(rKey) || { revenue: 0, orders: 0 };
    rEntry.revenue += rev;
    rEntry.orders += 1;
    regionMap.set(rKey, rEntry);

    if (s.customerName) {
      const cEntry = customerOrderMap.get(s.customerName) || {
        count: 0,
        spend: 0,
        lastDate: s.date || '',
      };
      cEntry.count += 1;
      cEntry.spend += rev;
      if ((s.date || '') > cEntry.lastDate) {
        cEntry.lastDate = s.date || '';
      }
      customerOrderMap.set(s.customerName, cEntry);
    }
  }

  let operatingExpenses = 0;
  let employeeExpenses = 0;
  let cashOutflows = 0;
  const expenseCatMap = new Map<string, number>();

  for (const e of expenses) {
    const amt = Number(e.amount) || 0;
    operatingExpenses += amt;
    if (/payroll|salary|salaries|employee|wages|benefits/i.test(e.category || '')) {
      employeeExpenses += amt;
    }
    if (e.isCashPaid) {
      cashOutflows += amt;
    }

    const month = (e.date || '').slice(0, 7) || 'Unknown';
    const mEntry = monthlyMap.get(month) || { revenue: 0, cogs: 0, expenses: 0, cashIn: 0, cashOut: 0 };
    mEntry.expenses += amt;
    if (e.isCashPaid) mEntry.cashOut += amt;
    monthlyMap.set(month, mEntry);

    const cat = e.category || 'Uncategorized';
    expenseCatMap.set(cat, (expenseCatMap.get(cat) || 0) + amt);
  }

  // Include paid invoices into cash inflows/outflows when payment status is explicitly tracked
  let outstandingReceivables = 0;
  let outstandingPayables = 0;
  let overdueReceivables = 0;
  const overdueInvoices: WorkspaceMetricsSummary['overdueInvoices'] = [];

  for (const inv of invoices) {
    const outstanding = Math.max(0, (Number(inv.amount) || 0) - (Number(inv.paidAmount) || 0));
    if (inv.type === 'RECEIVABLE') {
      outstandingReceivables += outstanding;
      if (inv.status === 'OVERDUE' && outstanding > 0) {
        overdueReceivables += outstanding;
        overdueInvoices.push({
          invoiceNumber: inv.invoiceNumber,
          type: inv.type,
          counterparty: inv.counterparty,
          dueDate: inv.dueDate,
          outstandingAmount: round2(outstanding),
        });
      }
    } else if (inv.type === 'PAYABLE') {
      outstandingPayables += outstanding;
      if (inv.status === 'OVERDUE' && outstanding > 0) {
        overdueInvoices.push({
          invoiceNumber: inv.invoiceNumber,
          type: inv.type,
          counterparty: inv.counterparty,
          dueDate: inv.dueDate,
          outstandingAmount: round2(outstanding),
        });
      }
    }
  }

  const hasExplicitCashData =
    sales.some((s) => s.paymentStatus === 'PAID') || expenses.some((e) => e.isCashPaid);
  const cashBalance = hasExplicitCashData ? round2(cashInflows - cashOutflows) : null;

  const grossProfit = totalRevenue - totalCogs;
  const grossMarginPct = totalRevenue > 0 ? round2((grossProfit / totalRevenue) * 100) : 0;
  const operatingProfit = grossProfit - operatingExpenses;

  let totalInventoryValue = 0;
  for (const item of inventory) {
    totalInventoryValue += (Number(item.quantityOnHand) || 0) * (Number(item.unitCost) || 0);
  }
  const inventoryTurnover = totalInventoryValue > 0 ? round2(totalCogs / totalInventoryValue) : 0;

  // Compute daily sales velocity per productName/sku for days cover estimation
  const allSaleDates = sales.map((s) => s.date).filter(Boolean).sort();
  const minDateMs = allSaleDates.length > 0 ? Date.parse(allSaleDates[0]) : NaN;
  const maxDateMs = allSaleDates.length > 0 ? Date.parse(allSaleDates[allSaleDates.length - 1]) : NaN;
  const spanDays =
    Number.isFinite(minDateMs) && Number.isFinite(maxDateMs)
      ? Math.max(30, Math.round((maxDateMs - minDateMs) / 86400000) + 1)
      : 30;

  const lowStockItems: WorkspaceMetricsSummary['lowStockItems'] = [];
  const excessOrSlowItems: WorkspaceMetricsSummary['excessOrSlowItems'] = [];

  for (const item of inventory) {
    const pStats = productMap.get(item.productName);
    const dailyDemand = pStats ? pStats.units / spanDays : 0;
    const estimatedDaysCover = dailyDemand > 0 ? round2(item.quantityOnHand / dailyDemand) : null;

    if (item.quantityOnHand <= item.reorderThreshold) {
      const targetCoverUnits = Math.max(item.reorderThreshold * 2, Math.ceil(dailyDemand * 30));
      lowStockItems.push({
        sku: item.sku,
        productName: item.productName,
        warehouse: item.warehouse,
        quantityOnHand: item.quantityOnHand,
        reorderThreshold: item.reorderThreshold,
        estimatedDaysCover,
        recommendedReorderQty: Math.max(0, targetCoverUnits - item.quantityOnHand),
      });
    }

    if ((item.daysInStock || 0) >= 75 && item.quantityOnHand > item.reorderThreshold * 2) {
      excessOrSlowItems.push({
        sku: item.sku,
        productName: item.productName,
        quantityOnHand: item.quantityOnHand,
        daysInStock: item.daysInStock || 0,
        inventoryValue: round2(item.quantityOnHand * item.unitCost),
      });
    }
  }

  const supplierPerformance: WorkspaceMetricsSummary['supplierPerformance'] = suppliers.map((sup) => {
    const missed = Number(sup.missedDeliveries) || 0;
    const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
      sup.onTimeRate < 80 || missed >= 3 ? 'HIGH' : sup.onTimeRate < 92 || missed >= 1 ? 'MEDIUM' : 'LOW';
    return {
      name: sup.name,
      avgLeadTimeDays: sup.avgLeadTimeDays,
      onTimeRate: sup.onTimeRate,
      missedDeliveries: missed,
      riskLevel,
    };
  });

  const refDateMs = referenceDateIso
    ? Date.parse(referenceDateIso)
    : Number.isFinite(maxDateMs)
      ? maxDateMs
      : Date.now();

  let repeatCount = 0;
  const customerInsights: WorkspaceMetricsSummary['customerInsights'] = customers.map((cust) => {
    const orders = customerOrderMap.get(cust.name);
    const orderCount = orders?.count || 0;
    const totalSpend = round2(orders?.spend || 0);
    if (orderCount >= 2) repeatCount += 1;

    const lastOrderMs = orders?.lastDate ? Date.parse(orders.lastDate) : NaN;
    const daysSinceLastOrder = Number.isFinite(lastOrderMs)
      ? Math.max(0, Math.round((refDateMs - lastOrderMs) / 86400000))
      : null;

    let retentionRisk: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';
    let riskReason = 'Active repeat cadence';

    if (orderCount === 0) {
      retentionRisk = 'MEDIUM';
      riskReason = 'No recorded orders in active dataset';
    } else if ((daysSinceLastOrder ?? 0) > 60 || cust.feedbackSentiment === 'Negative') {
      retentionRisk = 'HIGH';
      riskReason =
        cust.feedbackSentiment === 'Negative'
          ? `Negative feedback recorded (${daysSinceLastOrder ?? 'N/A'} days since last order)`
          : `${daysSinceLastOrder} days since last purchase`;
    } else if ((daysSinceLastOrder ?? 0) > 35 || orderCount === 1) {
      retentionRisk = 'MEDIUM';
      riskReason =
        orderCount === 1
          ? 'Single purchase only; no repeat order recorded yet'
          : `${daysSinceLastOrder} days since last purchase`;
    }

    return {
      name: cust.name,
      segment: cust.segment,
      region: cust.region,
      orderCount,
      totalSpend,
      daysSinceLastOrder,
      retentionRisk,
      riskReason,
    };
  });

  const customerCount = customers.length || customerOrderMap.size;
  const repeatCustomerRatePct = customerCount > 0 ? round2((repeatCount / customerCount) * 100) : 0;

  const monthlySeries = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => {
      const gp = v.revenue - v.cogs;
      return {
        month,
        revenue: round2(v.revenue),
        cogs: round2(v.cogs),
        grossProfit: round2(gp),
        expenses: round2(v.expenses),
        operatingProfit: round2(gp - v.expenses),
        cashFlow: round2(v.cashIn - v.cashOut),
      };
    });

  const expenseByCategory = Array.from(expenseCatMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([category, amount]) => ({
      category,
      amount: round2(amount),
      sharePct: operatingExpenses > 0 ? round2((amount / operatingExpenses) * 100) : 0,
    }));

  const salesByProduct = Array.from(productMap.entries())
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .map(([productName, v]) => {
      const gp = v.revenue - v.cogs;
      return {
        productName,
        units: v.units,
        revenue: round2(v.revenue),
        cogs: round2(v.cogs),
        grossProfit: round2(gp),
        marginPct: v.revenue > 0 ? round2((gp / v.revenue) * 100) : 0,
      };
    });

  const salesByRegion = Array.from(regionMap.entries())
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .map(([region, v]) => ({
      region,
      revenue: round2(v.revenue),
      orders: v.orders,
    }));

  const operationsBottlenecks = operationsTasks
    .filter((t) => t.status === 'DELAYED' || t.status === 'BLOCKED' || (t.failureCount || 0) > 0)
    .map((t) => ({
      processName: t.processName,
      department: t.department,
      status: t.status,
      cycleTimeHours: t.cycleTimeHours || 0,
      failureCount: t.failureCount || 0,
      costImpact: t.costImpact || 0,
      isRepetitive: Boolean(t.isRepetitive),
    }));

  return {
    hasData,
    recordCounts: {
      sales: sales.length,
      expenses: expenses.length,
      products: products.length,
      customers: customers.length,
      suppliers: suppliers.length,
      inventory: inventory.length,
      invoices: invoices.length,
      purchaseOrders: purchaseOrders.length,
      operationsTasks: operationsTasks.length,
    },
    kpis: {
      totalRevenue: round2(totalRevenue),
      totalDiscountsAndReturns: round2(totalDiscountsAndReturns),
      totalCogs: round2(totalCogs),
      grossProfit: round2(grossProfit),
      grossMarginPct,
      operatingExpenses: round2(operatingExpenses),
      employeeExpenses: round2(employeeExpenses),
      operatingProfit: round2(operatingProfit),
      cashBalance,
      cashInflows: round2(cashInflows),
      cashOutflows: round2(cashOutflows),
      outstandingReceivables: round2(outstandingReceivables),
      outstandingPayables: round2(outstandingPayables),
      overdueReceivables: round2(overdueReceivables),
      totalInventoryValue: round2(totalInventoryValue),
      inventoryTurnover,
      customerCount,
      repeatCustomerRatePct,
    },
    monthlySeries,
    expenseByCategory,
    salesByProduct,
    salesByRegion,
    lowStockItems,
    excessOrSlowItems,
    supplierPerformance,
    customerInsights,
    overdueInvoices,
    operationsBottlenecks,
  };
}
