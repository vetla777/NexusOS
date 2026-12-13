import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemoDataset, makeEmptyDataset } from './helpers.ts';
import { computeWorkspaceMetrics } from '../server/engines/metricsEngine.ts';
import { calcPctDelta, computeDashboardComparison, resolveDateWindow } from '../src/lib/clientMetrics.ts';
import { runDeterministicSimulation, SimulationValidationError } from '../server/engines/simulationEngine.ts';
import { runStatisticalForecast } from '../server/engines/forecastEngine.ts';

describe('Suite 1: Core Metrics Engine & Client Date Windows', () => {
  it('handles empty dataset without NaN or exceptions', () => {
    const res = computeWorkspaceMetrics(makeEmptyDataset());
    assert.equal(res.hasData, false);
    assert.equal(res.kpis.totalRevenue, 0);
    assert.equal(res.kpis.grossMarginPct, 0);
    assert.equal(res.kpis.cashBalance, null);
    assert.equal(res.monthlySeries.length, 0);
  });

  it('computes accurate KPIs, low-stock items, supplier risks, and overdue AR on demo dataset', () => {
    const m = computeWorkspaceMetrics(makeDemoDataset(), '2026-11-30');
    assert.equal(m.hasData, true);
    assert.equal(m.recordCounts.sales, 13);
    assert.ok(m.kpis.totalRevenue > 500_000);
    assert.equal(m.kpis.grossProfit, Number((m.kpis.totalRevenue - m.kpis.totalCogs).toFixed(2)));
    assert.equal(m.kpis.operatingProfit, Number((m.kpis.grossProfit - m.kpis.operatingExpenses).toFixed(2)));
    assert.equal(m.kpis.overdueReceivables, 58780);
    assert.equal(m.kpis.outstandingReceivables, 84780);
    assert.equal(m.kpis.outstandingPayables, 50000);
    assert.equal(m.lowStockItems.length, 3);
    assert.equal(m.excessOrSlowItems.length, 1);
    assert.equal(m.supplierPerformance.find((s) => s.name.includes('Nordic'))?.riskLevel, 'HIGH');
    assert.equal(m.operationsBottlenecks.length, 3);
  });

  it('computes date comparison presets and zero/negative pct deltas', () => {
    const ds = makeDemoDataset();
    for (const preset of ['today', '7d', '30d', '90d', '12m'] as const) {
      const cmp = computeDashboardComparison(ds, preset);
      assert.ok(cmp.window.startDate <= cmp.window.endDate);
    }
    const custom = resolveDateWindow(ds, 'custom', '2026-09-01', '2026-10-31');
    assert.equal(custom.startDate, '2026-09-01');
    assert.equal(calcPctDelta(0, 0), 0);
    assert.equal(calcPctDelta(100, 0), null);
    assert.equal(calcPctDelta(-50, -100), 50);
  });
});

describe('Suite 2: Deterministic What-If Simulator', () => {
  it('computes price, elasticity, cost, expansion, and stockout projections', () => {
    const res = runDeterministicSimulation(makeDemoDataset(), {
      priceChangePct: 10, demandElasticity: -0.5, unitCostChangePct: 4,
      opexChangePct: 5, marketingExpenseChangePct: 20, employeeExpenseChangePct: 3,
      expansionCost: 5000, supplierLeadTimeDeltaDays: 10, inventoryPurchaseChangePct: -15,
    });
    assert.ok(res.projected.revenue > res.baseline.revenue);
    assert.ok(res.projected.unitsSold! < res.baseline.unitsSold!);
    assert.equal(res.sensitivityCases.length, 5);
    assert.ok(res.projected.stockoutRiskCount >= res.baseline.stockoutRiskCount);
  });

  it('flags missing elasticity, rejects out-of-bounds params, and handles empty dataset', () => {
    const ds = makeDemoDataset();
    assert.ok(runDeterministicSimulation(ds, { priceChangePct: 8 }).missingAssumptions.some((a) => /elasticity/i.test(a)));
    assert.throws(() => runDeterministicSimulation(ds, { priceChangePct: -100 }), SimulationValidationError);
    assert.throws(() => runDeterministicSimulation(ds, { priceChangePct: 600 }), SimulationValidationError);
    assert.throws(() => runDeterministicSimulation(ds, { expansionCost: -50 }), SimulationValidationError);
    assert.throws(() => runDeterministicSimulation(ds, { opexChangePct: Number.NaN }), SimulationValidationError);
    assert.equal(runDeterministicSimulation(makeEmptyDataset(), { priceChangePct: 5 }).deltas.revenueDeltaPct, null);
  });
});

describe('Suite 3: Statistical Forecasting Engine', () => {
  it('covers 0 obs, <3 MA fallback, 6-month OLS blend, and 14-month seasonal decomposition', () => {
    assert.equal(runStatisticalForecast(makeEmptyDataset(), 'revenue', 3, 'auto').insufficientData, true);
    const shortDs = makeDemoDataset();
    shortDs.sales = shortDs.sales.slice(0, 2);
    shortDs.expenses = shortDs.expenses.slice(0, 2);
    assert.match(runStatisticalForecast(shortDs, 'revenue', 3, 'seasonal').method, /Moving Average/i);

    const ds = makeDemoDataset();
    for (const metric of ['revenue', 'operatingExpenses', 'demandUnits', 'cashRequirement'] as const) {
      const res = runStatisticalForecast(ds, metric, 24, 'auto');
      assert.equal(res.horizonMonths, 12);
      const fut = res.series.filter((p) => p.isForecast);
      assert.equal(fut.length, 12);
      assert.ok(fut.every((p) => p.forecast! >= 0 && p.lowerBound! <= p.forecast! && p.forecast! <= p.upperBound!));
    }

    const ds14 = makeEmptyDataset();
    for (let i = 0; i < 14; i++) {
      const yr = 2025 + Math.floor(i / 12);
      const mo = String((i % 12) + 1).padStart(2, '0');
      ds14.sales.push({
        id: `s_${i}`, workspaceId: 'ws_14m', ownerId: 'u1', authorizedUids: ['u1'],
        date: `${yr}-${mo}-15`, productName: 'Valve', quantity: 100 + i * 5,
        netRevenue: 10000 + i * 400 + (i % 3) * 800, cogs: 5000, paymentStatus: 'PAID',
      });
    }
    const seasonal = runStatisticalForecast(ds14, 'revenue', 4, 'auto');
    assert.equal(seasonal.seasonalAvailable, true);
    assert.match(seasonal.method, /Seasonal Decomposition/i);
  });
});
