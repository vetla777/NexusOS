import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemoDataset } from './helpers.ts';
import { dispatchBusinessEvent, EventBusError } from '../server/engines/eventBusEngine.ts';
import { runTwelveStepEcosystemDemo } from '../server/engines/ecosystemDemoEngine.ts';
import {
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
  validateAndPrepareVoiceActionExecution,
  VoiceServiceError,
} from '../server/services/voiceAssistantService.ts';
import { classifyGeminiError, getGeminiModel } from '../server/config/gemini.ts';
import { buildGlobalSearchResults, buildUnifiedActivityFeed, buildUnifiedNotifications } from '../src/lib/ecosystemHelpers.ts';

describe('Suite 13: Event Bus, Voice Guardrails, Helpers & 12-Step E2E Demo', () => {
  it('validates event bus dedup, voice RBAC/inputs, Gemini error classification, and full 12-step E2E demo', async () => {
    const ds = makeDemoDataset('ws_e2e', 'u_exec');
    const actor = { workspaceId: 'ws_e2e', uid: 'u_exec', userRole: 'OWNER' as const, ownerId: 'u_exec', authorizedUids: ['u_exec'], actorLabel: 'ceo@nexus.example' };

    const ev = dispatchBusinessEvent(actor, ds, { eventType: 'inventory.stock.updated', sourceEntity: 'inventory', sourceEntityId: 'inv_v400', idempotencyKey: 'k1' });
    assert.equal(ev.duplicatePrevented, false);
    assert.equal(dispatchBusinessEvent(actor, { ...ds, businessEvents: [ev.event] }, { eventType: 'inventory.stock.updated', sourceEntity: 'inventory', sourceEntityId: 'inv_v400', idempotencyKey: 'k1' }).duplicatePrevented, true);
    assert.throws(() => dispatchBusinessEvent(actor, ds, { eventType: 'bad.evt' as never, sourceEntity: 'x', sourceEntityId: '1' }), EventBusError);

    await assert.rejects(() => transcribeAudioWithGemini('abc', 'application/exe'), (e: unknown) => e instanceof VoiceServiceError && e.code === 'UNSUPPORTED_AUDIO_FORMAT');
    await assert.rejects(() => transcribeAudioWithGemini('AAAA', 'audio/webm'), (e: unknown) => e instanceof VoiceServiceError && e.code === 'INVALID_AUDIO_SIZE');
    await assert.rejects(() => synthesizeSpeechWithGemini('   '), (e: unknown) => e instanceof VoiceServiceError && e.code === 'EMPTY_TTS_TEXT');
    assert.throws(() => validateAndPrepareVoiceActionExecution({ workspaceId: 'ws_e2e', uid: 'u', userRole: 'VIEWER', dataset: ds }, { actionId: 'a1', actionType: 'CREATE_OPERATIONS_TASK', title: 'T', expectedResult: 'R', targetCollection: 'operationsTasks', payloadSummary: '', parameters: { processName: 'Audit', department: 'Ops' }, status: 'AWAITING_APPROVAL' }, ds), VoiceServiceError);
    assert.equal(validateAndPrepareVoiceActionExecution({ workspaceId: 'ws_e2e', uid: 'u', userRole: 'ADMIN', dataset: ds }, { actionId: 'a2', actionType: 'SAVE_SCENARIO', title: 'S', expectedResult: 'R', targetCollection: 'scenarios', payloadSummary: '', parameters: { scenarioName: 'Voice Test', priceChangePct: 5, marketingChangePct: 10 }, status: 'AWAITING_APPROVAL' }, ds).collection, 'scenarios');

    assert.equal(classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED')).statusCode, 429);
    assert.equal(classifyGeminiError(new Error('GEMINI_API_KEY is not configured')).statusCode, 503);
    assert.notEqual(getGeminiModel('gemini-1.5-flash'), 'gemini-1.5-flash');

    const demo = await runTwelveStepEcosystemDemo(actor, ds, { runLiveAi: false });
    assert.equal(demo.steps.length, 12);
    assert.ok(demo.steps.every((s) => s.status === 'PASSED'));
    assert.equal(demo.scenariosComparison.length, 3);
    assert.ok(buildGlobalSearchResults(ds, [{ id: 'overview', label: 'Overview' }], 'Nordic').some((h) => h.kind === 'SUPPLIER'));
    assert.ok(buildUnifiedNotifications({ ...ds, riskAlerts: demo.bundleToPersist.riskAlerts }, false).length > 0);
    assert.ok(buildUnifiedActivityFeed({ ...ds, businessEvents: demo.bundleToPersist.businessEvents }).length >= 4);
    await assert.rejects(() => runTwelveStepEcosystemDemo({ ...actor, userRole: 'VIEWER' }, ds, { runLiveAi: false }));
  });
});
