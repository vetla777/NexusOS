import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemoDataset, makeEmptyDataset } from './helpers.ts';
import {
  generateBusinessReport,
  getCustomerRetention,
  getDecisionMemoryContext,
  getExpenseBreakdown,
  getFinancialSummary,
  getInventorySummary,
  getKnowledgeGraphContext,
  getOperationsBottlenecks,
  getOutstandingInvoices,
  getProductDemand,
  getRevenueTrend,
  getRiskAlerts,
  getSupplierPerformance,
  runBusinessSimulation,
  type ToolExecutionContext,
} from '../server/services/businessTools.ts';
import {
  buildSyntheticRiskDemoScenario,
  computeEwma,
  computeIqrBounds,
  computeMean,
  computeOlsSlope,
  computeStdDev,
  computeZScore,
  evaluateWorkspaceRisks,
  RiskEngineError,
  runRiskPredictions,
  type RiskActorContext,
} from '../server/engines/riskEngine.ts';

describe('Suite 6: Business Tools, RBAC & Tenant Isolation', () => {
  it('executes all 14 tools and blocks cross-workspace spoofing, invalid args, and VIEWER simulations', () => {
    const ds = makeDemoDataset('ws_alpha', 'u_owner');
    ds.sales.push({ ...ds.sales[0], id: 'sale_leaked', workspaceId: 'ws_victim', netRevenue: 9_999_999 });
    const ctx: ToolExecutionContext = { workspaceId: 'ws_alpha', uid: 'u_owner', userRole: 'OWNER', dataset: ds };

    const fin = getFinancialSummary(ctx, { period: 'all' });
    assert.equal(fin.ok, true);
    if (fin.ok) assert.ok((fin.data.kpis as { totalRevenue: number }).totalRevenue < 1_000_000);

    for (const r of [
      getRevenueTrend(ctx, { period: 'latest' }), getExpenseBreakdown(ctx, { period: '2026-11' }),
      getInventorySummary(ctx, {}), getProductDemand(ctx, { productId: 'VLV-400' }),
      getCustomerRetention(ctx, {}), getSupplierPerformance(ctx, {}), getOutstandingInvoices(ctx, {}),
      runBusinessSimulation(ctx, { scenarioParameters: { priceChangePct: 5 } }),
      getOperationsBottlenecks(ctx, {}), generateBusinessReport(ctx, {}),
      getRiskAlerts(ctx, { limit: 3 }), getDecisionMemoryContext(ctx, {}), getKnowledgeGraphContext(ctx, { query: 'Nordic' }),
    ]) assert.equal(r.ok, true);

    const spoof = getFinancialSummary(ctx, { workspaceId: 'ws_beta' });
    assert.equal(!spoof.ok && spoof.errorCode, 'UNAUTHORIZED_WORKSPACE');
    const badPeriod = getFinancialSummary(ctx, { period: 'bad' });
    assert.equal(!badPeriod.ok && badPeriod.errorCode, 'INVALID_ARGUMENTS');
    const notFound = getProductDemand(ctx, { productId: 'NO_SUCH_SKU' });
    assert.equal(!notFound.ok && notFound.errorCode, 'NOT_FOUND');
    const viewer = runBusinessSimulation({ ...ctx, userRole: 'VIEWER' }, { scenarioParameters: { priceChangePct: 5 } });
    assert.equal(!viewer.ok && viewer.errorCode, 'PERMISSION_DENIED');
  });
});

describe('Suite 8: Predictive Risk Intelligence Engine', () => {
  it('verifies statistical primitives, deduplication, predictions, and workspace isolation', () => {
    assert.equal(computeMean([10, 20, 30]), 20);
    assert.ok(Math.abs(computeStdDev([10, 20, 30]) - 10) < 0.001);
    assert.equal(computeZScore(30, 20, 10), 1);
    assert.equal(computeZScore(20, 20, 0), 0);
    assert.equal(computeEwma([10, 20], 0.5)[1], 15);
    assert.ok(100 > computeIqrBounds([10, 12, 13, 14, 15, 16, 100]).upperFence);
    assert.ok(computeOlsSlope([100, 110, 120]).slope > 9.9);

    const ds = makeDemoDataset('ws_risk', 'u1');
    const ctx: RiskActorContext = { workspaceId: 'ws_risk', uid: 'u1', userRole: 'ANALYST', ownerId: 'u1', authorizedUids: ['u1'] };
    const run1 = evaluateWorkspaceRisks(ctx, ds);
    assert.ok(run1.alerts.length >= 4);
    const run2 = evaluateWorkspaceRisks(ctx, { ...ds, riskAlerts: run1.alerts });
    assert.equal(run2.newAlerts.length, 0);
    assert.ok(run2.updatedAlerts.length >= 4);

    const poisoned = makeDemoDataset('ws_risk', 'u1');
    poisoned.expenses.push({ ...poisoned.expenses[0], id: 'bad_exp', workspaceId: 'ws_foreign' });
    assert.throws(() => evaluateWorkspaceRisks(ctx, poisoned), (e: unknown) => e instanceof RiskEngineError && e.code === 'WORKSPACE_MISMATCH');

    assert.equal(runRiskPredictions(ds, 3).predictions.length, 5);
    assert.ok(runRiskPredictions(makeEmptyDataset(), 3).predictions.every((p) => p.likelihoodLabel === 'INSUFFICIENT_DATA'));
    assert.equal(buildSyntheticRiskDemoScenario(ctx).isSyntheticDemo, true);
  });
});
