import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemoDataset, makeEmptyDataset } from './helpers.ts';
import {
  recommendMappings,
  sanitizeCsvCell,
  validateAndTransformImportRows,
  type TargetDataset,
} from '../src/lib/importValidator.ts';
import { analyzeDependencyImpact, buildBusinessDigitalTwin } from '../src/lib/digitalTwinEngine.ts';

describe('Suite 4: Data Import Validator & CSV Formula Injection Defense', () => {
  it('validates & deduplicates all 8 datasets and rejects invalid rows', () => {
    const ds = makeDemoDataset();
    const cases: Array<{ target: TargetDataset; rows: Array<Record<string, unknown>> }> = [
      { target: 'sales', rows: [
        { order_date: '2026-12-01', product: 'Valve X', qty: '10', revenue: '$4,800', cost: '2000', customer: 'Acme' },
        { order_date: '2026-12-01', product: 'Valve X', qty: '10', revenue: '$4,800', cost: '2000', customer: 'Acme' },
      ] },
      { target: 'expenses', rows: [{ expense_date: '2026-12-02', expense_category: 'Cloud', spend: '1250.50', vendor: 'GCP', cash_paid: 'yes' }] },
      { target: 'products', rows: [
        { code: 'NEW-001', product_name: 'New Sensor', selling_price: '199', unit_cost: '80' },
        { code: 'VLV-400', product_name: 'Dup SKU', selling_price: '480', unit_cost: '235' },
      ] },
      { target: 'customers', rows: [{ company: 'Beta Corp', tier: 'Enterprise', territory: 'West', contact_email: 'ops@beta.example' }] },
      { target: 'suppliers', rows: [{ vendor: 'Omega Foundry', lead_time: '12', otd: '94' }] },
      { target: 'inventory', rows: [{ product_code: 'NEW-001', item: 'New Sensor', hub: 'Austin', stock: '75', min_stock: '25', cost: '80' }] },
      { target: 'invoices', rows: [{ invoice_no: 'INV-9999', invoice_type: 'receivable', party: 'Beta Corp', due: '2026-12-30', total: '5000', paid: '1000', status: 'partial' }] },
      { target: 'operationsTasks', rows: [{ process: 'Daily Cycle Count', team: 'Warehouse', status: 'on_track', hours: '3' }] },
    ];
    for (const c of cases) {
      const res = validateAndTransformImportRows(c.rows, recommendMappings(Object.keys(c.rows[0]), c.target), c.target, ds, 'skip');
      assert.equal(res.errors.length, 0, `${c.target}: ${res.errors.join('; ')}`);
      assert.equal(res.valid.length, 1);
    }

    const bad = validateAndTransformImportRows(
      [
        { invoiceNumber: 'I1', type: 'BAD', counterparty: 'A', dueDate: '2026-12-01', amount: '100', paidAmount: '0', status: 'OPEN' },
        { invoiceNumber: 'I2', type: 'RECEIVABLE', counterparty: 'A', dueDate: 'nope', amount: '100', paidAmount: '0', status: 'OPEN' },
        { invoiceNumber: 'I3', type: 'RECEIVABLE', counterparty: 'A', dueDate: '2026-12-01', amount: '100', paidAmount: '150', status: 'OPEN' },
        { invoiceNumber: 'I4', type: 'RECEIVABLE', counterparty: 'A', dueDate: '2026-12-01', amount: '-50', paidAmount: '0', status: 'OPEN' },
      ],
      { invoiceNumber: 'invoiceNumber', type: 'type', counterparty: 'counterparty', dueDate: 'dueDate', amount: 'amount', paidAmount: 'paidAmount', status: 'status' },
      'invoices', makeEmptyDataset(), 'skip',
    );
    assert.equal(bad.valid.length, 0);
    assert.equal(bad.errors.length, 4);
  });

  it('neutralizes CSV formula injection while preserving valid negative currency figures', () => {
    assert.equal(sanitizeCsvCell('=CMD|"calc"!A0'), '"\'=CMD|""calc""!A0"');
    assert.equal(sanitizeCsvCell('+SUM(A1:A5)'), '"\'+SUM(A1:A5)"');
    assert.equal(sanitizeCsvCell('@SUM(1+1)'), '"\'@SUM(1+1)"');
    assert.equal(sanitizeCsvCell('-1+1'), '"\'-1+1"');
    assert.equal(sanitizeCsvCell('-cmd|calc'), '"\'-cmd|calc"');
    assert.equal(sanitizeCsvCell('-$1,200.00'), '"-$1,200.00"');
    assert.equal(sanitizeCsvCell('-450.25'), '"-450.25"');
  });
});

describe('Suite 5: Business Digital Twin Engine', () => {
  it('builds Digital Twin graph with strict correlation separation and multi-hop impact', () => {
    const graph = buildBusinessDigitalTwin(makeDemoDataset());
    assert.ok(graph.nodes.length >= 25 && graph.edges.length >= 30);
    const corr = graph.edges.filter((e) => e.linkBasis === 'CORRELATION_HYPOTHESIS');
    assert.ok(corr.length > 0 && corr.every((e) => e.isProvenCausal === false));
    assert.equal(graph.temporal.insufficientHistory, false);
    const impact = analyzeDependencyImpact(graph, 'Supplier:sup_nordic', 5);
    assert.ok(impact && impact.downstreamNodes.length >= 3 && impact.affectedSummary.exposedMonthlyOrTotalRevenue > 0);
    assert.equal(buildBusinessDigitalTwin(makeEmptyDataset()).nodes.length, 0);
  });
});
