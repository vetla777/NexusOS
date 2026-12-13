import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { getGeminiApiKey } from '../server/config/gemini.ts';

const PORT = 3491;
const BASE = `http://127.0.0.1:${PORT}`;
let proc: ChildProcess | null = null;

function walkTs(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkTs(p));
    else if (/\.(ts|tsx)$/.test(p)) out.push(p);
  }
  return out;
}

describe('Suite 15: Full-App Cross-Layer Wiring, Assets, Env & Runtime Limits', () => {
  before(async () => {
    proc = spawn(process.execPath, ['server.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), GEMINI_API_KEY: '"test-quoted-key-123"', GEMINI_MODEL: 'gemini-2.5-flash' },
      stdio: 'pipe',
    });
    const t0 = Date.now();
    while (Date.now() - t0 < 10000) {
      try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('Server failed to boot.');
  });

  after(() => { if (proc && !proc.killed) proc.kill(); });

  it('verifies 100% of frontend API calls exist in server.ts with matching HTTP methods', () => {
    const srv = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const srvRoutes = new Set([...srv.matchAll(/app\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`));
    assert.ok(srvRoutes.size >= 50);

    const missing: string[] = [];
    let callCount = 0;
    for (const f of walkTs(path.resolve(process.cwd(), 'src'))) {
      const txt = fs.readFileSync(f, 'utf8');
      for (const m of txt.matchAll(/api(Get|Post)\s*(?:<[\s\S]*?>)?\s*\(\s*['"](\/api\/[^'"]+)['"]/g)) {
        callCount++;
        const sig = `${m[1].toUpperCase()} ${m[2]}`;
        if (!srvRoutes.has(sig)) missing.push(`${path.relative(process.cwd(), f)} -> ${sig}`);
      }
    }
    assert.ok(callCount >= 30);
    assert.deepEqual(missing, []);
  });

  it('verifies 100% of frontend Firestore collections have matching rules in firestore.rules', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const ruleCols = new Set([...rules.matchAll(/match\s+\/([a-zA-Z0-9_]+)\/\{/g)].map((m) => m[1]));
    const clientCols = new Set<string>();
    for (const f of walkTs(path.resolve(process.cwd(), 'src'))) {
      const txt = fs.readFileSync(f, 'utf8');
      for (const m of txt.matchAll(/(?:doc|collection)\(\s*db\s*,\s*['"](workspaces|portfolios|users)['"](?:\s*,\s*[^,]+,\s*['"]([a-zA-Z0-9_]+)['"])?/g)) clientCols.add(m[2] || m[1]);
      for (const m of txt.matchAll(/(?:readCol|readSub)<[^>]+>\(\s*['"]([a-zA-Z0-9_]+)['"]/g)) clientCols.add(m[1]);
      for (const m of txt.matchAll(/(?:save|update)WorkspaceDocument\(\s*[^,]+,\s*['"]([a-zA-Z0-9_]+)['"]/g)) clientCols.add(m[1]);
    }
    assert.ok(clientCols.size >= 40);
    assert.deepEqual([...clientCols].filter((c) => !ruleCols.has(c)), []);
  });

  it('verifies GEMINI_API_KEY env loading, quote stripping, GOOGLE_API_KEY fallback, and live /api/health', async () => {
    const health = (await (await fetch(`${BASE}/api/health`)).json()) as { status: string; modelConfigured: boolean; modelName: string };
    assert.equal(health.status, 'ok');
    assert.equal(health.modelConfigured, true);
    assert.equal(health.modelName, 'gemini-2.5-flash');

    const prevG = process.env.GEMINI_API_KEY, prevO = process.env.GOOGLE_API_KEY;
    try {
      process.env.GEMINI_API_KEY = '"AIzaQuotedKey"'; delete process.env.GOOGLE_API_KEY;
      assert.equal(getGeminiApiKey(), 'AIzaQuotedKey');
      delete process.env.GEMINI_API_KEY; process.env.GOOGLE_API_KEY = 'AIzaFallbackKey';
      assert.equal(getGeminiApiKey(), 'AIzaFallbackKey');
    } finally {
      if (prevG === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevG;
      if (prevO === undefined) delete process.env.GOOGLE_API_KEY; else process.env.GOOGLE_API_KEY = prevO;
    }
  });

  it('serves built SPA, deep-link routes, and every JS/CSS asset referenced in dist/index.html', async () => {
    const html = await (await fetch(`${BASE}/`)).text();
    assert.match(html, /id="root"/);
    for (const route of ['/overview', '/workflows', '/risks', '/decisions', '/settings']) {
      const r = await fetch(`${BASE}${route}`);
      assert.equal(r.status, 200);
      assert.match(await r.text(), /id="root"/);
    }
    const assets = [...[...html.matchAll(/src="(\/assets\/[^"]+)"/g)].map((m) => m[1]), ...[...html.matchAll(/href="(\/assets\/[^"]+)"/g)].map((m) => m[1])];
    assert.ok(assets.length >= 2);
    for (const u of assets) {
      const ar = await fetch(`${BASE}${u}`);
      assert.equal(ar.status, 200);
      assert.ok((await ar.text()).length > 100);
    }
  });

  it('enforces 15 MB payload limit (413 JSON) and burst rate limiting (429 + Retry-After)', async () => {
    const r413 = await fetch(`${BASE}/api/connectors/webhook/ws_lim/conn_lim`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"p":"' + 'x'.repeat(16 * 1024 * 1024) + '"}',
    });
    assert.equal(r413.status, 413);
    assert.match(((await r413.json()) as { error?: string }).error || '', /15 MB/i);

    let got429 = false, retryAfter = '';
    for (let i = 0; i < 65; i++) {
      const r = await fetch(`${BASE}/api/connectors/webhook/ws_rl/conn_rl`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (r.status === 429) { got429 = true; retryAfter = r.headers.get('retry-after') || ''; break; }
    }
    assert.equal(got429, true);
    assert.ok(Number(retryAfter) >= 1);
  });
});
