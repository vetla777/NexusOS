import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemoDataset } from './helpers.ts';
import { evaluatePortfolioMetrics, PortfolioEngineError, resolveFxRate } from '../server/engines/portfolioEngine.ts';
import { isWorkspacePermittedInPortfolio } from '../server/middleware/portfolioAuth.ts';

describe('Suite 10: Multi-Company Portfolio Engine & Auth Rules', () => {
  it('handles FX conversion, period exclusion, cross-company insights, and RBAC', () => {
    assert.equal(resolveFxRate('USD', 'USD', {}), 1);
    assert.equal(resolveFxRate('EUR', 'USD', { EUR: 1.1 }), 1.1);
    assert.equal(resolveFxRate('JPY', 'USD', { EUR: 1.1 }), null);

    const dsUsd = makeDemoDataset('ws_us', 'u1');
    const dsEur = makeDemoDataset('ws_eu', 'u1');
    dsEur.profile!.currency = 'EUR';
    const dsUk = makeDemoDataset('ws_uk', 'u1');
    dsUk.profile!.currency = 'GBP';
    dsUk.profile!.reportingPeriod = 'Quarterly';

    const out = evaluatePortfolioMetrics(
      { id: 'pf_1', name: 'Global', baseCurrency: 'USD', reportingPeriod: 'Monthly', exchangeRates: { USD: 1, EUR: 1.1 }, fxMethodologyNote: 'Spot' },
      [
        { workspaceId: 'ws_us', workspaceName: 'US Co', currency: 'USD', reportingPeriod: 'Monthly', employeeCount: 50, dataset: dsUsd },
        { workspaceId: 'ws_eu', workspaceName: 'EU Co', currency: 'EUR', reportingPeriod: 'Monthly', employeeCount: 40, dataset: dsEur },
        { workspaceId: 'ws_uk', workspaceName: 'UK Co', currency: 'GBP', reportingPeriod: 'Quarterly', employeeCount: 30, dataset: dsUk },
      ], 'PER_EMPLOYEE', 'u1',
    );
    assert.deepEqual(out.consolidatedReport.includedWorkspaceIds, ['ws_us', 'ws_eu']);
    assert.equal(out.consolidatedReport.excludedWorkspaces[0].workspaceId, 'ws_uk');
    assert.ok(out.insights.length >= 2 && out.insights.every((i) => i.causationCaveat.length > 20));

    const bad = makeDemoDataset('ws_us', 'u1');
    bad.sales[0].workspaceId = 'ws_eu';
    assert.throws(
      () => evaluatePortfolioMetrics(
        { id: 'pf_1', name: 'P', baseCurrency: 'USD', reportingPeriod: 'Monthly', exchangeRates: { USD: 1 }, fxMethodologyNote: 'Spot' },
        [{ workspaceId: 'ws_us', workspaceName: 'US', dataset: bad }],
      ),
      PortfolioEngineError,
    );

    assert.equal(isWorkspacePermittedInPortfolio({ portfolioId: 'pf_1', uid: 'u1', role: 'PORTFOLIO_OWNER', assignedWorkspaceIds: [], status: 'ACTIVE' }, { portfolioId: 'pf_1', workspaceId: 'ws_us', status: 'ACTIVE', allowedUids: ['u1'] }), true);
    assert.equal(isWorkspacePermittedInPortfolio({ portfolioId: 'pf_1', uid: 'u2', role: 'COMPANY_ANALYST', assignedWorkspaceIds: ['ws_us'], status: 'ACTIVE' }, { portfolioId: 'pf_1', workspaceId: 'ws_eu', status: 'ACTIVE', allowedUids: ['u2'] }), false);
    assert.equal(isWorkspacePermittedInPortfolio({ portfolioId: 'pf_1', uid: 'u1', role: 'PORTFOLIO_OWNER', assignedWorkspaceIds: [], status: 'ACTIVE' }, { portfolioId: 'pf_1', workspaceId: 'ws_us', status: 'REVOKED', allowedUids: ['u1'] }), false);
  });
});
