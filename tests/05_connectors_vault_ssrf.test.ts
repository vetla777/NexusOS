import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DataConnector } from '../src/types/nexus.ts';
import { assertSafeOutboundEndpoint, getConnectorAdapter } from '../server/connectors/adapters.ts';
import { normalizeBatchRecords, validateNormalizedBatch } from '../server/connectors/normalizationEngine.ts';
import {
  computeWebhookHmacSignature,
  createSignedOAuthState,
  getConnectorCredential,
  maskSecret,
  revokeConnectorCredential,
  storeConnectorCredential,
  verifySignedOAuthState,
  verifyWebhookHmacSignature,
} from '../server/services/secretVault.ts';

describe('Suite 11: Connectors, Normalization, Secret Vault & SSRF Hardening', () => {
  it('blocks private IPv4, bracketed IPv6, IPv6-mapped IPv4, CGNAT, local/internal hosts, and non-HTTP schemes', () => {
    const blocked = [
      'http://localhost:3000', 'http://sub.localhost', 'http://127.0.0.1', 'http://10.0.0.1', 'http://192.168.1.1',
      'http://172.16.0.1', 'http://169.254.169.254/latest/meta-data/', 'http://100.64.0.1', 'http://0.0.0.0',
      'http://[::1]:3000', 'http://[::ffff:127.0.0.1]', 'http://[::ffff:169.254.169.254]', 'http://[fd00::1]',
      'http://[fe80::1]', 'http://metadata.google.internal', 'http://printer.local', 'file:///etc/passwd', 'ftp://example.com',
    ];
    for (const u of blocked) {
      assert.throws(() => assertSafeOutboundEndpoint(u, false), `SSRF should block ${u}`);
    }
    assert.equal(assertSafeOutboundEndpoint('https://api.example.com/v1/sales').hostname, 'api.example.com');
  });

  it('encrypts vault secrets, verifies webhook HMAC signatures, and validates signed OAuth state tokens', () => {
    try {
      const stored = storeConnectorCredential('ws_v', 'c_v', { apiKey: 'sk_live_secret123456', webhookSecret: 'whsec_test_999' });
      assert.ok(stored.credentialRefId.startsWith('vault_'));
      assert.equal(getConnectorCredential('ws_v', 'c_v')?.apiKey, 'sk_live_secret123456');
      assert.equal(maskSecret('sk_live_secret123456'), 'sk_••••••456');
      assert.equal(maskSecret('short'), '••••••••');

      const sig = computeWebhookHmacSignature('{"a":1}', 'whsec_test_999');
      assert.equal(verifyWebhookHmacSignature('{"a":1}', sig, 'whsec_test_999'), true);
      assert.equal(verifyWebhookHmacSignature('{"a":2}', sig, 'whsec_test_999'), false);
      assert.equal(verifyWebhookHmacSignature('{"a":1}', 'sha256=deadbeef', 'whsec_test_999'), false);

      const st = createSignedOAuthState({ workspaceId: 'ws_v', connectorId: 'c_v', uid: 'u1', providerId: 'google_sheets' });
      assert.equal(verifySignedOAuthState(st).valid, true);
      assert.equal(verifySignedOAuthState(st + 'x').valid, false);
      assert.equal(verifySignedOAuthState('invalid').valid, false);
    } finally {
      revokeConnectorCredential('ws_v', 'c_v');
      assert.equal(getConnectorCredential('ws_v', 'c_v'), null);
    }
  });

  it('preserves 0-100 supplier onTimeRate scale, normalizes 0-1 decimals, and tests CSV/REST/ComingSoon adapters', async () => {
    const batch = normalizeBatchRecords({
      rawRecords: [
        { id: 's1', name: 'Vendor A', avgLeadTimeDays: '10', onTimeRate: '95' },
        { id: 's2', name: 'Vendor B', avgLeadTimeDays: '7', onTimeRate: '0.92' },
        { id: 's3', name: 'Vendor Bad', avgLeadTimeDays: '7', onTimeRate: '140' },
      ],
      targetEntity: 'suppliers', connectorId: 'c1', sourceIdField: 'id',
    });
    const val = validateNormalizedBatch(batch, 'suppliers');
    assert.equal(val.validRecords.length, 2);
    assert.equal(val.errors.length, 1);
    assert.equal(val.validRecords[0].record.onTimeRate, 95);
    assert.equal(val.validRecords[1].record.onTimeRate, 92);

    const baseConn: DataConnector = {
      id: 'c_csv', workspaceId: 'ws_1', ownerId: 'u1', authorizedUids: ['u1'], name: 'Feed',
      providerId: 'csv', category: 'TABULAR', authType: 'NONE', targetEntity: 'sales', sourceIdField: 'order_id',
      syncMode: 'MANUAL', syncIntervalMinutes: 0, status: 'CONNECTED', hasStoredSecret: false,
      totalImportedCount: 0, lastAddedCount: 0, lastUpdatedCount: 0, lastSkippedCount: 0, createdBy: 'u1',
    };
    const csvRes = await getConnectorAdapter('csv').synchronizeRecords([], {
      connector: baseConn, credentials: null,
      rawFileText: 'order_id,date,productName,quantity,netRevenue,cogs\no1,2026-11-01,Valve,5,2400,1100\no1,2026-11-01,Valve,5,2400,1100\no2,bad,Valve,5,2400,1100',
    });
    assert.equal(csvRes.status, 'PARTIAL');
    assert.equal(csvRes.addedRecords.length, 1);
    assert.equal(csvRes.conflictCount, 1);
    assert.equal(csvRes.failedCount, 1);

    const restConn: DataConnector = {
      ...baseConn, id: 'c_rest', providerId: 'generic_rest_api', category: 'CUSTOM_API',
      authType: 'BEARER_TOKEN', endpointUrl: 'https://api.example.com/v1/sales', hasStoredSecret: true,
    };
    const rest = getConnectorAdapter('generic_rest_api');
    const redir = await rest.fetchRecords({
      connector: restConn, credentials: { bearerToken: 'tok', updatedAt: '' },
      fetchImpl: async () => new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } }),
    });
    assert.match(redir.errorMessage || '', /redirect/i);
    assert.equal((await rest.fetchRecords({ connector: restConn, credentials: { bearerToken: 'tok', updatedAt: '' }, fetchImpl: async () => new Response('', { status: 401 }) })).authError, true);
    assert.equal((await rest.fetchRecords({ connector: restConn, credentials: { bearerToken: 'tok', updatedAt: '' }, fetchImpl: async () => new Response('', { status: 429, headers: { 'retry-after': '10' } }) })).rateLimited, true);
    assert.equal((await getConnectorAdapter('quickbooks_online').testConnection({ connector: { ...restConn, providerId: 'quickbooks_online' }, credentials: null })).status, 'COMING_SOON');
  });
});
