import type {
  SimulationParameters,
  SimulationSnapshot,
  WorkspaceDataset,
} from '../../src/types/nexus.ts';
import { computeWorkspaceMetrics } from '../engines/metricsEngine.ts';

export class SimulationValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'SimulationValidationError';
  }
}

export interface SensitivityCase {
  label: string;
  volumeChangePct: number;
  projectedRevenue: number;
  projectedGrossProfit: number;
  projectedOperatingProfit: number;
  operatingProfitDelta: number;
}

export interface SimulationResult {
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
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function pctDelta(projected: number, baseline: number): number | null {
  if (baseline === 0) return null;
  return round2(((projected - baseline) / Math.abs(baseline)) * 100);
}

function assertBoundedNumber(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
  fieldName: string,
): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new SimulationValidationError(`Invalid numeric value for "${fieldName}".`);
  }
  if (n < min || n > max) {
    throw new SimulationValidationError(
      `"${fieldName}" (${n}) must be between ${min} and ${max}.`,
    );
  }
  return n;
}

export function validateAndNormalizeParameters(
  raw: Partial<SimulationParameters> | undefined | null,
): Required<SimulationParameters> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SimulationValidationError('Simulation parameters object is required.');
  }

  return {
    priceChangePct: assertBoundedNumber(raw.priceChangePct, 0, -99, 500, 'priceChangePct'),
    volumeChangePct: assertBoundedNumber(raw.volumeChangePct, 0, -100, 1000, 'volumeChangePct'),
    demandElasticity: assertBoundedNumber(raw.demandElasticity, 0, -10, 5, 'demandElasticity'),
    unitCostChangePct: assertBoundedNumber(raw.unitCostChangePct, 0, -95, 500, 'unitCostChangePct'),
    opexChangePct: assertBoundedNumber(raw.opexChangePct, 0, -95, 500, 'opexChangePct'),
    marketingExpenseChangePct: assertBoundedNumber(
      raw.marketingExpenseChangePct,
      0,
      -100,
      1000,
      'marketingExpenseChangePct',
    ),
    employeeExpenseChangePct: assertBoundedNumber(
      raw.employeeExpenseChangePct,
      0,
      -95,
      500,
      'employeeExpenseChangePct',
    ),
    inventoryPurchaseChangePct: assertBoundedNumber(
      raw.inventoryPurchaseChangePct,
      0,
      -95,
      500,
      'inventoryPurchaseChangePct',
    ),
    inventoryReorderQtyChangePct: assertBoundedNumber(
      raw.inventoryReorderQtyChangePct,
      0,
      -90,
      500,
      'inventoryReorderQtyChangePct',
    ),
    supplierLeadTimeDeltaDays: assertBoundedNumber(
      raw.supplierLeadTimeDeltaDays,
      0,
      -60,
      365,
      'supplierLeadTimeDeltaDays',
    ),
    expansionCost: assertBoundedNumber(raw.expansionCost, 0, 0, 1_000_000_000, 'expansionCost'),
    newProductMonthlyRevenue: assertBoundedNumber(
      raw.newProductMonthlyRevenue,
      0,
      0,
      1_000_000_000,
      'newProductMonthlyRevenue',
    ),
    newProductMarginPct: assertBoundedNumber(
      raw.newProductMarginPct,
      45,
      0,
      98,
      'newProductMarginPct',
    ),
    newLocationMonthlyRevenue: assertBoundedNumber(
      raw.newLocationMonthlyRevenue,
      0,
      0,
      1_000_000_000,
      'newLocationMonthlyRevenue',
    ),
    newLocationMonthlyOpex: assertBoundedNumber(
      raw.newLocationMonthlyOpex,
      0,
      0,
      1_000_000_000,
      'newLocationMonthlyOpex',
    ),
  };
}

export function runDeterministicSimulation(
  dataset: WorkspaceDataset,
  rawParams: Partial<SimulationParameters>,
): SimulationResult {
  const params = validateAndNormalizeParameters(rawParams);
  const metrics = computeWorkspaceMetrics(dataset);
  const monthsCount = Math.max(1, metrics.monthlySeries.length);

  // 1. Retrieve & normalize monthly baseline metrics strictly from workspace dataset
  const baseRevenue = metrics.kpis.totalRevenue / monthsCount;
  const baseCogs = metrics.kpis.totalCogs / monthsCount;
  const baseGrossProfit = baseRevenue - baseCogs;
  const baseGrossMarginPct = baseRevenue > 0 ? round2((baseGrossProfit / baseRevenue) * 100) : 0;

  const totalUnitsSold = (dataset.sales || []).reduce((acc, s) => acc + (Number(s.quantity) || 0), 0);
  const baseUnitsSold = totalUnitsSold / monthsCount;
  const baseOrdersCount = (dataset.sales || []).length / monthsCount;

  // Split operating expenses into Employee, Marketing, and Remaining General Opex
  const totalMarketingExp = (dataset.expenses || [])
    .filter((e) => /marketing|ads|advertising|campaign|promo|growth|seo/i.test(e.category || ''))
    .reduce((acc, e) => acc + (Number(e.amount) || 0), 0);

  const baseOpex = metrics.kpis.operatingExpenses / monthsCount;
  const baseEmpExp = metrics.kpis.employeeExpenses / monthsCount;
  const baseMarketingExp = totalMarketingExp / monthsCount;
  const baseOtherOpex = Math.max(0, baseOpex - baseEmpExp - baseMarketingExp);
  const baseOperatingProfit = baseGrossProfit - baseOpex;
  const baseInventoryValue = metrics.kpis.totalInventoryValue;
  const baseWorkingCapital = Math.max(
    0,
    metrics.kpis.outstandingReceivables + baseInventoryValue - metrics.kpis.outstandingPayables,
  );
  const baseCashPosition =
    metrics.kpis.cashBalance !== null ? round2(metrics.kpis.cashBalance / monthsCount) : null;

  const baseline: SimulationSnapshot = {
    revenue: round2(baseRevenue),
    cogs: round2(baseCogs),
    grossProfit: round2(baseGrossProfit),
    grossMarginPct: baseGrossMarginPct,
    operatingExpenses: round2(baseOpex),
    marketingExpenses: round2(baseMarketingExp),
    employeeExpenses: round2(baseEmpExp),
    expansionCost: 0,
    operatingProfit: round2(baseOperatingProfit),
    inventoryValue: round2(baseInventoryValue),
    workingCapitalNeed: round2(baseWorkingCapital),
    unitsSold: round2(baseUnitsSold),
    customerDemandOrders: round2(baseOrdersCount),
    cashPosition: baseCashPosition,
    stockoutRiskCount: metrics.lowStockItems.length,
  };

  // 2. Apply deterministic simulation formulas
  const priceFactor = 1 + params.priceChangePct / 100;
  const elasticityVolumeEffectPct = params.priceChangePct * params.demandElasticity;
  const effectiveVolumeFactor = Math.max(
    0,
    1 + (params.volumeChangePct + elasticityVolumeEffectPct) / 100,
  );
  const unitCostFactor = 1 + params.unitCostChangePct / 100;

  const coreProjectedRevenue = baseRevenue * priceFactor * effectiveVolumeFactor;
  const coreProjectedCogs = baseCogs * unitCostFactor * effectiveVolumeFactor;

  const newProductCogs = params.newProductMonthlyRevenue * (1 - params.newProductMarginPct / 100);
  const baseCogsRatio = baseRevenue > 0 ? baseCogs / baseRevenue : 0;
  const newLocationCogs = params.newLocationMonthlyRevenue * baseCogsRatio * unitCostFactor;

  const projectedRevenue =
    coreProjectedRevenue + params.newProductMonthlyRevenue + params.newLocationMonthlyRevenue;
  const projectedCogs = coreProjectedCogs + newProductCogs + newLocationCogs;
  const projectedGrossProfit = projectedRevenue - projectedCogs;
  const projectedGrossMarginPct =
    projectedRevenue > 0 ? round2((projectedGrossProfit / projectedRevenue) * 100) : 0;

  const projectedEmpExp = baseEmpExp * (1 + params.employeeExpenseChangePct / 100);
  const projectedMarketingExp = baseMarketingExp * (1 + params.marketingExpenseChangePct / 100);
  const projectedOtherOpex = baseOtherOpex * (1 + params.opexChangePct / 100);
  const projectedExpansionCost = params.expansionCost + params.newLocationMonthlyOpex;
  const projectedOpex =
    projectedEmpExp + projectedMarketingExp + projectedOtherOpex + projectedExpansionCost;
  const projectedOperatingProfit = projectedGrossProfit - projectedOpex;

  const projectedUnitsSold = baseUnitsSold * effectiveVolumeFactor;
  const projectedOrders = baseOrdersCount * effectiveVolumeFactor;

  // Inventory & Reorder Quantity mechanics
  const invPurchaseFactor = 1 + params.inventoryPurchaseChangePct / 100;
  const reorderQtyFactor = 1 + params.inventoryReorderQtyChangePct / 100;
  const combinedStockFactor = Math.max(0.05, invPurchaseFactor * (0.5 + 0.5 * reorderQtyFactor));
  const projectedInventoryValue = Math.max(0, baseInventoryValue * combinedStockFactor);

  // Stockout-risk estimation combining volume velocity, lead time delta, and stock/reorder changes
  let projectedStockoutRisk = 0;
  for (const item of dataset.inventory || []) {
    const adjustedQty = item.quantityOnHand * combinedStockFactor;
    const demandMultiplier = Math.max(0.2, effectiveVolumeFactor);
    const leadMultiplier = 1 + Math.max(0, params.supplierLeadTimeDeltaDays) * 0.05;
    const effectiveThreshold = item.reorderThreshold * demandMultiplier * leadMultiplier;
    if (adjustedQty <= effectiveThreshold) {
      projectedStockoutRisk += 1;
    }
  }

  const projectedWorkingCapital = Math.max(
    0,
    metrics.kpis.outstandingReceivables * (baseRevenue > 0 ? projectedRevenue / baseRevenue : 1) +
      projectedInventoryValue +
      params.expansionCost -
      metrics.kpis.outstandingPayables,
  );

  // Cash flow impact only computed when actual cash records exist
  const inventoryCashDelta = projectedInventoryValue - baseInventoryValue;
  const projectedCashPosition =
    baseCashPosition !== null
      ? round2(baseCashPosition + (projectedOperatingProfit - baseOperatingProfit) - inventoryCashDelta)
      : null;

  const projected: SimulationSnapshot = {
    revenue: round2(projectedRevenue),
    cogs: round2(projectedCogs),
    grossProfit: round2(projectedGrossProfit),
    grossMarginPct: projectedGrossMarginPct,
    operatingExpenses: round2(projectedOpex),
    marketingExpenses: round2(projectedMarketingExp),
    employeeExpenses: round2(projectedEmpExp),
    expansionCost: round2(projectedExpansionCost),
    operatingProfit: round2(projectedOperatingProfit),
    inventoryValue: round2(projectedInventoryValue),
    workingCapitalNeed: round2(projectedWorkingCapital),
    unitsSold: round2(projectedUnitsSold),
    customerDemandOrders: round2(projectedOrders),
    cashPosition: projectedCashPosition,
    stockoutRiskCount: projectedStockoutRisk,
  };

  // 3. Identify explicit assumptions & missing assumptions transparently
  const assumptions: string[] = [
    `Baseline is normalized to a monthly average across ${monthsCount} recorded month(s) of workspace transactions.`,
  ];
  const missingAssumptions: string[] = [];

  if (params.priceChangePct !== 0 && params.demandElasticity === 0 && params.volumeChangePct === 0) {
    assumptions.push(
      `Constant-volume assumption active: price change of ${params.priceChangePct > 0 ? '+' : ''}${params.priceChangePct}% assumes unit volume remains unchanged (0% shift).`,
    );
    missingAssumptions.push(
      'Demand elasticity is unavailable / set to 0.0: a price increase does not guarantee customer demand will remain constant in reality. Test alternative volume assumptions below.',
    );
  } else if (params.priceChangePct !== 0 && params.demandElasticity !== 0) {
    assumptions.push(
      `Demand elasticity of ${params.demandElasticity} applied to ${params.priceChangePct}% price shift (${round2(elasticityVolumeEffectPct)}% implied volume delta + ${params.volumeChangePct}% explicit volume delta).`,
    );
  }

  if (params.marketingExpenseChangePct !== 0 && params.volumeChangePct === 0) {
    missingAssumptions.push(
      `Marketing spend change (${params.marketingExpenseChangePct > 0 ? '+' : ''}${params.marketingExpenseChangePct}%) adjusts expenses directly without assuming automatic conversion lift; add an explicit sales volume % if modeling campaign lift.`,
    );
  }
  if (params.marketingExpenseChangePct !== 0 && baseMarketingExp === 0) {
    missingAssumptions.push(
      'Workspace has zero historical Marketing expense records; percentage marketing expense scaling produced 0 currency impact.',
    );
  }
  if (params.unitCostChangePct !== 0) {
    assumptions.push(
      `Unit cost adjustment of ${params.unitCostChangePct > 0 ? '+' : ''}${params.unitCostChangePct}% scales COGS proportionally with unit volume.`,
    );
  }
  if (params.expansionCost > 0 || params.newLocationMonthlyOpex > 0) {
    assumptions.push(
      `Business expansion & new location costs (+${round2(projectedExpansionCost)}/mo) are added directly to operating expenses and working capital need.`,
    );
  }
  if (params.supplierLeadTimeDeltaDays !== 0 || params.inventoryReorderQtyChangePct !== 0) {
    assumptions.push(
      `Inventory sensitivity applies lead-time delta (${params.supplierLeadTimeDeltaDays}d), purchase change (${params.inventoryPurchaseChangePct}%), and reorder qty change (${params.inventoryReorderQtyChangePct}%).`,
    );
  }
  if (baseCashPosition === null) {
    missingAssumptions.push(
      'Cash position baseline is unavailable because workspace sales/expenses lack explicit cash settlement indicators.',
    );
  }

  const limitations: string[] = [
    'Deterministic linear financial model; tax brackets, competitor pricing responses, and supplier volume rebates are not modeled.',
    ...missingAssumptions,
  ];
  if (!metrics.hasData) {
    limitations.push('Workspace currently has no imported sales or expense records; baseline values are 0.');
  }
  if (metrics.monthlySeries.length < 3) {
    limitations.push('Fewer than 3 historical months exist; seasonality and demand elasticity cannot be empirically estimated.');
  }

  // 4. Generate alternative volume sensitivity scenarios for quick comparison
  const volumeTests = [-15, -10, -5, 0, 10];
  const sensitivityCases: SensitivityCase[] = volumeTests.map((volPct) => {
    const vFactor = Math.max(0, 1 + volPct / 100);
    const rev = baseRevenue * priceFactor * vFactor + params.newProductMonthlyRevenue + params.newLocationMonthlyRevenue;
    const cogs = baseCogs * unitCostFactor * vFactor + newProductCogs + newLocationCogs;
    const gp = rev - cogs;
    const opProfit = gp - projectedOpex;
    return {
      label: volPct === 0 ? 'Unchanged Volume (0%)' : `Volume ${volPct > 0 ? '+' : ''}${volPct}%`,
      volumeChangePct: volPct,
      projectedRevenue: round2(rev),
      projectedGrossProfit: round2(gp),
      projectedOperatingProfit: round2(opProfit),
      operatingProfitDelta: round2(opProfit - baseOperatingProfit),
    };
  });

  // 5. Rank largest individual variable drivers deterministically
  const driverEffects = [
    {
      variable: 'Selling Price',
      impactAmount: round2(baseRevenue * (priceFactor - 1)),
      note: `${params.priceChangePct}% price shift on baseline revenue`,
    },
    {
      variable: 'Sales Volume & Elasticity',
      impactAmount: round2((baseRevenue - baseCogs) * (effectiveVolumeFactor - 1)),
      note: `${round2((effectiveVolumeFactor - 1) * 100)}% effective unit volume shift`,
    },
    {
      variable: 'Cost Per Unit (COGS)',
      impactAmount: round2(-(baseCogs * effectiveVolumeFactor * (unitCostFactor - 1))),
      note: `${params.unitCostChangePct}% unit cost shift`,
    },
    {
      variable: 'Operating, Marketing & Payroll Expenses',
      impactAmount: round2(-(projectedEmpExp + projectedMarketingExp + projectedOtherOpex - baseOpex)),
      note: 'Combined payroll, marketing, and general opex shift',
    },
    {
      variable: 'Business Expansion Costs',
      impactAmount: round2(-projectedExpansionCost),
      note: 'Added expansion & new location operating cost',
    },
  ]
    .filter((d) => Math.abs(d.impactAmount) > 0.01)
    .sort((a, b) => Math.abs(b.impactAmount) - Math.abs(a.impactAmount));

  return {
    normalizedParameters: params,
    baseline,
    projected,
    deltas: {
      revenueDelta: round2(projected.revenue - baseline.revenue),
      revenueDeltaPct: pctDelta(projected.revenue, baseline.revenue),
      cogsDelta: round2(projected.cogs - baseline.cogs),
      cogsDeltaPct: pctDelta(projected.cogs, baseline.cogs),
      grossProfitDelta: round2(projected.grossProfit - baseline.grossProfit),
      grossProfitDeltaPct: pctDelta(projected.grossProfit, baseline.grossProfit),
      operatingExpensesDelta: round2(projected.operatingExpenses - baseline.operatingExpenses),
      operatingExpensesDeltaPct: pctDelta(projected.operatingExpenses, baseline.operatingExpenses),
      marketingExpensesDelta: round2((projected.marketingExpenses || 0) - (baseline.marketingExpenses || 0)),
      employeeExpensesDelta: round2(projected.employeeExpenses - baseline.employeeExpenses),
      operatingProfitDelta: round2(projected.operatingProfit - baseline.operatingProfit),
      operatingProfitDeltaPct: pctDelta(projected.operatingProfit, baseline.operatingProfit),
      inventoryValueDelta: round2(projected.inventoryValue - baseline.inventoryValue),
      inventoryValueDeltaPct: pctDelta(projected.inventoryValue, baseline.inventoryValue),
      workingCapitalNeedDelta: round2(projected.workingCapitalNeed - baseline.workingCapitalNeed),
      unitsSoldDelta: round2((projected.unitsSold || 0) - (baseline.unitsSold || 0)),
      unitsSoldDeltaPct: pctDelta(projected.unitsSold || 0, baseline.unitsSold || 0),
      cashPositionDelta:
        typeof projected.cashPosition === 'number' && typeof baseline.cashPosition === 'number'
          ? round2(projected.cashPosition - baseline.cashPosition)
          : null,
      cashPositionDeltaPct:
        typeof projected.cashPosition === 'number' && typeof baseline.cashPosition === 'number'
          ? pctDelta(projected.cashPosition, baseline.cashPosition)
          : null,
    },
    assumptions,
    missingAssumptions,
    limitations,
    sensitivityCases,
    largestDrivers: driverEffects,
  };
}
