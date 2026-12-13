import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemoDataset } from './helpers.ts';
import type { BusinessDecision, DecisionAssumption, DecisionOutcomeMetric, DecisionReview } from '../src/types/nexus.ts';
import { computeWorkspaceMetrics } from '../server/engines/metricsEngine.ts';
import {
  analyzeDecisionLessons,
  buildDecisionKnowledgeGraphEntries,
  buildFollowUpReminders,
  captureDecisionSnapshot,
  evaluateDecisionOutcome,
  findSimilarDecisions,
} from '../server/engines/decisionMemoryEngine.ts';

describe('Suite 12: Business Decision Memory Engine', () => {
  it('captures consistent snapshots, evaluates positive/negative/cost outcomes, lessons, reminders, and KG sync', () => {
    const ds = makeDemoDataset('ws_dec', 'u1');
    const m = computeWorkspaceMetrics(ds);
    const snap = captureDecisionSnapshot({
      snapshotId: 'snap_1', workspaceId: 'ws_dec', ownerId: 'u1', authorizedUids: ['u1'],
      decisionId: 'dec_1', snapshotVersion: 1, capturedBy: 'u1', dataset: ds,
    });
    assert.equal(snap.metrics.overdueReceivables, m.kpis.overdueReceivables);

    const negTarget: DecisionOutcomeMetric = {
      id: 'm1', workspaceId: 'ws_dec', ownerId: 'u1', authorizedUids: ['u1'], decisionId: 'dec_1',
      metricKey: 'OPERATING_PROFIT', metricLabel: 'Op Profit', unit: 'CURRENCY',
      expectedValue: -10000, baselineValue: -20000, actualValue: null, varianceAbsolute: null,
      variancePct: null, status: 'AWAITING_ACTUAL', sourceNote: '', recordedBy: 'u1',
    };
    assert.equal(evaluateDecisionOutcome({ metric: negTarget, actualValueInput: -10200 }).status, 'ON_TARGET');
    assert.equal(evaluateDecisionOutcome({ metric: negTarget, actualValueInput: -5000 }).status, 'EXCEEDED');
    assert.equal(evaluateDecisionOutcome({ metric: negTarget, actualValueInput: -12000 }).status, 'BELOW_TARGET');
    assert.equal(evaluateDecisionOutcome({ metric: { ...negTarget, metricKey: 'OPERATING_EXPENSES', expectedValue: 50000 }, actualValueInput: 45000 }).status, 'EXCEEDED');

    const decBase: BusinessDecision = {
      id: 'd1', workspaceId: 'ws_d', ownerId: 'u1', authorizedUids: ['u1'], title: 'Switch Alloy Vendor',
      category: 'SUPPLIER', description: 'Dual source', problemStatement: 'Delays', expectedOutcomeSummary: 'Better OTD',
      decisionDate: '2026-10-01', decisionOwnerUid: 'u1', decisionOwnerLabel: 'COO', businessUnit: 'Supply Chain',
      status: 'REVIEWED', verdict: 'SUCCESSFUL', followUpDate: '2026-11-01', nextReviewDate: '2026-11-01', retentionPolicyDays: 1825, version: 2,
      linkedEntityRefs: [], linkedRiskAlertIds: [], linkedScenarioIds: [], linkedRecommendationIds: [], linkedPreviousDecisionIds: [], createdBy: 'u1',
    };
    const decs: BusinessDecision[] = [
      decBase,
      { ...decBase, id: 'd2', title: 'Backup Seal Vendor', status: 'APPROVED', followUpDate: '2026-11-20', linkedPreviousDecisionIds: ['d1'] },
    ];
    const assumptions: DecisionAssumption[] = [{
      id: 'a1', workspaceId: 'ws_d', ownerId: 'u1', authorizedUids: ['u1'], decisionId: 'd1',
      statement: 'Flat freight', category: 'COST', confidenceLevel: 'MEDIUM', validationStatus: 'INVALIDATED', createdBy: 'u1',
    }];
    const reviews: DecisionReview[] = [{
      id: 'r1', workspaceId: 'ws_d', ownerId: 'u1', authorizedUids: ['u1'], decisionId: 'd1', decisionTitle: 'Switch Alloy Vendor',
      reviewerUid: 'u1', reviewerLabel: 'COO', scheduledDate: '2026-11-01', completedDate: '2026-11-02', status: 'COMPLETED',
      verdict: 'SUCCESSFUL', assessmentNotes: 'Good', unexpectedConsequences: 'Needed extra racks', confoundingFactorsNote: 'Seasonality', createdBy: 'u1',
    }];
    const lessons = analyzeDecisionLessons({ workspaceId: 'ws_d', ownerId: 'u1', authorizedUids: ['u1'], createdBy: 'u1', decisions: decs, assumptions, outcomes: [], reviews });
    assert.ok(lessons.some((l) => l.patternType === 'REPEATED_SUCCESS'));
    assert.ok(lessons.some((l) => l.patternType === 'INCORRECT_ASSUMPTION'));
    assert.ok(lessons.some((l) => l.patternType === 'UNEXPECTED_CONSEQUENCE'));
    assert.equal(buildFollowUpReminders(decs, reviews, [], '2026-12-01')[0].urgency, 'OVERDUE');
    assert.ok(findSimilarDecisions({ queryText: 'alloy vendor', category: 'SUPPLIER', decisions: decs, outcomes: [] }).length >= 1);
    assert.equal(buildDecisionKnowledgeGraphEntries({ workspaceId: 'ws_d', ownerId: 'u1', authorizedUids: ['u1'], decisions: decs, existingEntities: [] }).relationships.length, 1);
  });
});
