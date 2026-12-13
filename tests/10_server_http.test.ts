import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  computeWebhookHmacSignature,
  revokeConnectorCredential,
  storeConnectorCredential,
} from '../server/services/secretVault.ts';

const PORT = 3489;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_VAULT_KEY = 'a'.repeat(64);
const ROUTES = [
  '/api/metrics/compute', '/api/simulate', '/api/forecast', '/api/ai/agent', '/api/ai/assistant',
  '/api/twin/explore', '/api/ai/extract-pdf', '/api/workflows/generate', '/api/workflows/explain',
  '/api/workflows/discover', '/api/workflows/validate', '/api/workflows/simulate', '/api/workflows/execute',
  '/api/workflows/pause', '/api/workflows/resume', '/api/workflows/approve', '/api/workflows/reject',
  '/api/risks/evaluate', '/api/risks/predict', '/api/risks/investigate', '/api/risks/demo-scenario',
  '/api/knowledge/sync', '/api/knowledge/extract', '/api/knowledge/resolve-entity',
  '/api/knowledge/resolve-contradiction', '/api/knowledge/query', '/api/knowledge/ask',
  '/api/voice/transcribe', '/api/voice/tts', '/api/voice/converse', '/api/voice/execute-action',
  '/api/portfolio/verify-access', '/api/portfolio/evaluate', '/api/portfolio/insights', '/api/portfolio/ask',
  '/api/connectors/credentials', '/api/connectors/test', '/api/connectors/disconnect',
  '/api/connectors/preview', '/api/connectors/sync', '/api/connectors/ai-assist', '/api/connectors/oauth/state',
  '/api/decisions/snapshot', '/api/decisions/evaluate-outcome', '/api/decisions/learn',
  '/api/decisions/advisor', '/api/decisions/sync-knowledge', '/api/events/dispatch', '/api/ecosystem/run-e2e-demo',
];

let proc: ChildProcess | null = null;
const postJson = (path: string, body: string, extra: Record<string, string> = {}) =>
  fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body });

describe('Suite 14: Live Express Server HTTP & Security Integration Tests', () => {
  before(async () => {
    process.env.CONNECTOR_VAULT_KEY = TEST_VAULT_KEY;
    storeConnectorCredential('ws_http_test', 'conn_wh_1', { webhookSecret: 'whsec_live_http_test_secret' });
    proc = spawn(process.execPath, ['server.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), CONNECTOR_VAULT_KEY: TEST_VAULT_KEY },
      stdio: 'pipe',
    });
    const t0 = Date.now();
    while (Date.now() - t0 < 10000) {
      try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('Server did not start in time.');
  });

  after(() => {
    revokeConnectorCredential('ws_http_test', 'conn_wh_1');
    if (proc && !proc.killed) proc.kill();
  });

  it('serves /api/health without leaking secrets and serves built SPA index.html', async () => {
    const res = await fetch(`${BASE}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal('apiKey' in body, false);
    const spa = await fetch(`${BASE}/`);
    assert.equal(spa.status, 200);
    assert.match(await spa.text(), /NexusOS/i);
  });

  it('rejects ALL 50 protected API routes with 401 when unauthenticated', async () => {
    assert.equal((await fetch(`${BASE}/api/connectors/catalog`)).status, 401);
    for (const r of ROUTES) {
      const res = await postJson(r, '{}');
      assert.equal(res.status, 401, `Expected 401 on POST ${r}, got ${res.status}`);
    }
  });

  it('rejects fake Bearer tokens (401) and malformed JSON (structured 400)', async () => {
    assert.equal((await postJson('/api/metrics/compute', '{}', { Authorization: 'Bearer not.a.jwt' })).status, 401);
    const badJson = await postJson('/api/metrics/compute', '{"broken": ');
    assert.equal(badJson.status, 400);
    assert.match(((await badJson.json()) as { error?: string }).error || '', /Malformed JSON/i);
  });

  it('enforces HMAC-SHA256 verification and replay deduplication on webhook ingestion', async () => {
    assert.equal((await postJson('/api/connectors/webhook/bad$ws/c1', '{}')).status, 400);
    assert.equal((await postJson('/api/connectors/webhook/ws_unknown/c1', '{}')).status, 401);

    const payload = JSON.stringify({
      eventId: 'wh_evt_1001', targetEntity: 'sales',
      records: [{ id: 'ord_1', date: '2026-11-15', productName: 'Flow Valve', quantity: 4, netRevenue: 1920, cogs: 940 }],
    });
    assert.equal((await postJson('/api/connectors/webhook/ws_http_test/conn_wh_1', payload, { 'X-Nexus-Signature': 'sha256=' + '0'.repeat(64) })).status, 401);

    const sig = computeWebhookHmacSignature(payload, 'whsec_live_http_test_secret');
    const okRes = await postJson('/api/connectors/webhook/ws_http_test/conn_wh_1', payload, { 'X-Nexus-Signature': sig });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { signatureVerified: boolean; status: string; syncResult: { addedRecords: unknown[] } };
    assert.equal(okBody.signatureVerified, true);
    assert.equal(okBody.status, 'PROCESSED');
    assert.equal(okBody.syncResult.addedRecords.length, 1);

    const replay = await postJson('/api/connectors/webhook/ws_http_test/conn_wh_1', payload, { 'X-Nexus-Signature': sig });
    assert.equal(((await replay.json()) as { status: string }).status, 'DUPLICATE_IGNORED');
  });
});
