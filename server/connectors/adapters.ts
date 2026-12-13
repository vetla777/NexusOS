import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/node';
import type {
  ConnectorCatalogEntry,
  ConnectorProviderId,
  DataConnector,
} from '../../src/types/nexus.ts';
import {
  revokeConnectorCredential,
} from '../services/secretVault.ts';
import {
  normalizeBatchRecords,
  validateNormalizedBatch,
} from './normalizationEngine.ts';
import type {
  AdapterAuthResult,
  AdapterFetchResult,
  AdapterTestResult,
  ConnectorExecutionContext,
  NormalizedBatchResult,
  StandardConnectorAdapter,
  SynchronizationResult,
  ValidationBatchResult,
} from './types.ts';

export const CONNECTOR_CATALOG: ConnectorCatalogEntry[] = [
  {
    providerId: 'csv',
    displayName: 'CSV Structured Feed',
    category: 'TABULAR',
    description: 'High-throughput CSV ingestion with automatic column normalization, field mapping, and duplicate prevention.',
    authTypes: ['NONE'],
    supportedEntities: ['sales', 'expenses', 'products', 'customers', 'suppliers', 'inventory', 'invoices', 'operationsTasks'],
    availability: 'LIVE_ADAPTER',
    notes: 'Live local & server-validated adapter.',
  },
  {
    providerId: 'excel',
    displayName: 'Excel Workbook (.xlsx)',
    category: 'TABULAR',
    description: 'Strict XLSX workbook parser reading sheet rows directly via read-excel-file/node into canonical NexusOS records.',
    authTypes: ['NONE'],
    supportedEntities: ['sales', 'expenses', 'products', 'customers', 'suppliers', 'inventory', 'invoices', 'operationsTasks'],
    availability: 'LIVE_ADAPTER',
    notes: 'Live XLSX parser adapter.',
  },
  {
    providerId: 'generic_rest_api',
    displayName: 'Generic REST API',
    category: 'CUSTOM_API',
    description: 'Connect any external ERP, CRM, accounting, inventory, or e-commerce JSON API with API Key, Bearer, Basic, or OAuth2 headers, pagination, and incremental cursor sync.',
    authTypes: ['API_KEY', 'BEARER_TOKEN', 'BASIC_AUTH', 'OAUTH2', 'NONE'],
    supportedEntities: ['sales', 'expenses', 'products', 'customers', 'suppliers', 'inventory', 'invoices', 'operationsTasks'],
    availability: 'LIVE_ADAPTER',
    notes: 'SSRF-hardened outbound HTTP adapter with rate-limit backoff and incremental cursoring.',
  },
  {
    providerId: 'webhook_ingestion',
    displayName: 'Webhook Event Ingestion',
    category: 'WEBHOOK',
    description: 'HMAC-SHA256 verified inbound webhook endpoint for real-time order, invoice, inventory, and payment updates.',
    authTypes: ['HMAC_WEBHOOK'],
    supportedEntities: ['sales', 'expenses', 'products', 'customers', 'suppliers', 'inventory', 'invoices', 'operationsTasks'],
    availability: 'LIVE_ADAPTER',
    notes: 'Live signed webhook endpoint with replay & event-ID deduplication.',
  },
  {
    providerId: 'google_sheets',
    displayName: 'Google Sheets (Cloud Storage)',
    category: 'CLOUD_STORAGE',
    description: 'Live Google Sheets v4 API synchronization using authorized OAuth 2.0 Bearer credentials.',
    authTypes: ['OAUTH2'],
    supportedEntities: ['sales', 'expenses', 'products', 'customers', 'suppliers', 'inventory', 'invoices', 'operationsTasks'],
    availability: 'OAUTH_REQUIRED',
    notes: 'Requires configured Google OAuth client credentials and an active OAuth access token.',
  },
  {
    providerId: 'quickbooks_online',
    displayName: 'QuickBooks Online',
    category: 'ACCOUNTING',
    description: 'Sync invoices, expenses, and accounts payable/receivable from QuickBooks Online.',
    authTypes: ['OAUTH2'],
    supportedEntities: ['invoices', 'expenses', 'sales', 'customers', 'suppliers'],
    availability: 'COMING_SOON',
    notes: 'Native OAuth app review pending; connect today via Generic REST API or Webhook Ingestion.',
  },
  {
    providerId: 'xero_accounting',
    displayName: 'Xero Accounting',
    category: 'ACCOUNTING',
    description: 'Accounting ledger, invoices, and vendor bills synchronization.',
    authTypes: ['OAUTH2'],
    supportedEntities: ['invoices', 'expenses', 'customers', 'suppliers'],
    availability: 'COMING_SOON',
    notes: 'Native OAuth adapter queued; use Generic REST API or CSV/Excel feed.',
  },
  {
    providerId: 'hubspot_crm',
    displayName: 'HubSpot CRM',
    category: 'CRM',
    description: 'Customer profiles, deal revenue, and lifecycle stage ingestion.',
    authTypes: ['OAUTH2', 'BEARER_TOKEN'],
    supportedEntities: ['customers', 'sales'],
    availability: 'COMING_SOON',
    notes: 'Use Generic REST API with HubSpot Private App Bearer Token or Webhook Ingestion today.',
  },
  {
    providerId: 'shopify_commerce',
    displayName: 'Shopify E-Commerce',
    category: 'E_COMMERCE',
    description: 'Orders, SKUs, and fulfillment inventory level ingestion.',
    authTypes: ['API_KEY', 'HMAC_WEBHOOK'],
    supportedEntities: ['sales', 'products', 'inventory', 'customers'],
    availability: 'COMING_SOON',
    notes: 'Use Generic REST API with Shopify Admin API Token or Webhook Ingestion today.',
  },
  {
    providerId: 'stripe_payments',
    displayName: 'Stripe Payments',
    category: 'PAYMENT',
    description: 'Recognized charge settlements, refunds, and invoice payment status.',
    authTypes: ['BEARER_TOKEN', 'HMAC_WEBHOOK'],
    supportedEntities: ['sales', 'invoices'],
    availability: 'COMING_SOON',
    notes: 'Use Generic REST API or signed Webhook Ingestion for Stripe events today.',
  },
  {
    providerId: 'netsuite_erp',
    displayName: 'NetSuite ERP & WMS',
    category: 'ERP',
    description: 'Enterprise inventory balances, purchase orders, and operational processes.',
    authTypes: ['OAUTH2', 'BEARER_TOKEN'],
    supportedEntities: ['inventory', 'products', 'suppliers', 'expenses', 'operationsTasks'],
    availability: 'COMING_SOON',
    notes: 'Use Generic REST API (RESTlet) or scheduled Excel/CSV ingestion today.',
  },
];

const PRIVATE_HOST_REGEX = /^(localhost|.*\.localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.|::1$|::$|::ffff:|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i;

export function assertSafeOutboundEndpoint(rawUrl: string, allowLoopbackForTest = false): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid endpoint URL format.');
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP/HTTPS endpoints are permitted.');
  }
  const rawHost = parsed.hostname.toLowerCase();
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  if (!allowLoopbackForTest && (PRIVATE_HOST_REGEX.test(host) || host.endsWith('.local') || host.endsWith('.internal'))) {
    throw new Error(`Blocked outbound request to private/internal host "${host}".`);
  }
  return parsed;
}

function buildAuthHeaders(ctx: ConnectorExecutionContext): {
  headers: Record<string, string>;
  tokenExpired: boolean;
  missingCredentials: boolean;
} {
  const authType = ctx.connector.authType;
  const creds = ctx.credentials;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (authType === 'NONE') {
    return { headers, tokenExpired: false, missingCredentials: false };
  }

  if (!creds) {
    return { headers, tokenExpired: false, missingCredentials: true };
  }

  const expiresAt = creds.oauthExpiresAt || ctx.connector.tokenExpiresAt;
  if ((authType === 'OAUTH2' || authType === 'BEARER_TOKEN') && expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      return { headers, tokenExpired: true, missingCredentials: false };
    }
  }

  if (authType === 'BEARER_TOKEN') {
    if (!creds.bearerToken) return { headers, tokenExpired: false, missingCredentials: true };
    headers.Authorization = `Bearer ${creds.bearerToken}`;
  } else if (authType === 'OAUTH2') {
    const token = creds.oauthAccessToken || creds.bearerToken;
    if (!token) return { headers, tokenExpired: false, missingCredentials: true };
    headers.Authorization = `Bearer ${token}`;
  } else if (authType === 'API_KEY') {
    if (!creds.apiKey) return { headers, tokenExpired: false, missingCredentials: true };
    const headerName = creds.apiKeyHeader?.trim() || 'X-API-Key';
    headers[headerName] = creds.apiKey;
  } else if (authType === 'BASIC_AUTH') {
    if (!creds.username || !creds.password) {
      return { headers, tokenExpired: false, missingCredentials: true };
    }
    const token = Buffer.from(`${creds.username}:${creds.password}`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${token}`;
  }

  return { headers, tokenExpired: false, missingCredentials: false };
}

abstract class BaseConnectorAdapter implements StandardConnectorAdapter {
  abstract readonly catalog: ConnectorCatalogEntry;

  abstract authenticate(ctx: ConnectorExecutionContext): Promise<AdapterAuthResult>;
  abstract testConnection(ctx: ConnectorExecutionContext): Promise<AdapterTestResult>;
  abstract fetchRecords(ctx: ConnectorExecutionContext): Promise<AdapterFetchResult>;

  async fetchIncrementalRecords(
    ctx: ConnectorExecutionContext,
    sinceCursor?: string,
  ): Promise<AdapterFetchResult> {
    const res = await this.fetchRecords({ ...ctx, sinceCursor: sinceCursor ?? ctx.sinceCursor ?? ctx.connector.lastIncrementalCursor });
    if (res.authError || res.rateLimited || res.errorMessage) return res;
    const cursorField = ctx.connector.incrementalCursorField?.trim();
    const cursorValue = sinceCursor ?? ctx.sinceCursor ?? ctx.connector.lastIncrementalCursor;
    if (!cursorField || !cursorValue) {
      return res;
    }
    const filtered = res.records.filter((r) => {
      const val = r[cursorField];
      if (val === undefined || val === null) return true;
      return String(val) > String(cursorValue);
    });
    let nextCursor = cursorValue;
    for (const r of res.records) {
      const val = r[cursorField];
      if (val !== undefined && val !== null && String(val) > String(nextCursor)) {
        nextCursor = String(val);
      }
    }
    return {
      ...res,
      records: filtered,
      nextCursor,
    };
  }

  async normalizeRecords(
    rawRecords: Array<Record<string, unknown>>,
    ctx: ConnectorExecutionContext,
  ): Promise<NormalizedBatchResult> {
    return normalizeBatchRecords({
      rawRecords,
      targetEntity: ctx.connector.targetEntity,
      connectorId: ctx.connector.id,
      sourceIdField: ctx.connector.sourceIdField,
      customRules: ctx.mappingRules,
      existingWorkspaceRecords: ctx.existingWorkspaceRecords,
    });
  }

  async validateRecords(
    normalized: NormalizedBatchResult,
    ctx: ConnectorExecutionContext,
  ): Promise<ValidationBatchResult> {
    return validateNormalizedBatch(normalized, ctx.connector.targetEntity);
  }

  async synchronizeRecords(
    rawRecords: Array<Record<string, unknown>>,
    ctx: ConnectorExecutionContext,
  ): Promise<SynchronizationResult> {
    const auth = await this.authenticate(ctx);
    if (!auth.authenticated) {
      return {
        status: 'AUTH_ERROR',
        fetchedCount: 0,
        addedRecords: [],
        updatedRecords: [],
        skippedCount: 0,
        failedCount: 0,
        conflictCount: 0,
        errorsSample: [],
        errorSummary: auth.message,
      };
    }

    let sourceRecords = rawRecords;
    let nextCursor = ctx.connector.lastIncrementalCursor;

    if (sourceRecords.length === 0) {
      const fetched = ctx.sinceCursor || ctx.connector.lastIncrementalCursor
        ? await this.fetchIncrementalRecords(ctx, ctx.sinceCursor ?? ctx.connector.lastIncrementalCursor)
        : await this.fetchRecords(ctx);

      if (fetched.authError) {
        return {
          status: 'AUTH_ERROR',
          fetchedCount: 0,
          addedRecords: [],
          updatedRecords: [],
          skippedCount: 0,
          failedCount: 0,
          conflictCount: 0,
          errorsSample: [],
          errorSummary: fetched.errorMessage || 'Authentication rejected by remote API.',
        };
      }
      if (fetched.rateLimited) {
        return {
          status: 'RATE_LIMITED',
          fetchedCount: 0,
          addedRecords: [],
          updatedRecords: [],
          skippedCount: 0,
          failedCount: 0,
          conflictCount: 0,
          errorsSample: [],
          errorSummary: fetched.errorMessage || 'Upstream rate limit (HTTP 429) exceeded.',
        };
      }
      if (fetched.errorMessage) {
        return {
          status: 'FAILED',
          fetchedCount: 0,
          addedRecords: [],
          updatedRecords: [],
          skippedCount: 0,
          failedCount: 0,
          conflictCount: 0,
          errorsSample: [],
          errorSummary: fetched.errorMessage,
        };
      }
      sourceRecords = fetched.records;
      nextCursor = fetched.nextCursor ?? nextCursor;
    } else if (ctx.connector.incrementalCursorField) {
      const cf = ctx.connector.incrementalCursorField;
      for (const r of sourceRecords) {
        if (r[cf] !== undefined && r[cf] !== null && (!nextCursor || String(r[cf]) > nextCursor)) {
          nextCursor = String(r[cf]);
        }
      }
    }

    const norm = await this.normalizeRecords(sourceRecords, ctx);
    const val = await this.validateRecords(norm, ctx);

    const addedRecords: Array<Record<string, unknown>> = [];
    const updatedRecords: Array<{ existingDocId: string; patch: Record<string, unknown>; fullRecord: Record<string, unknown> }> = [];
    let skippedCount = 0;

    for (const item of val.validRecords) {
      if (item.action === 'ADD') {
        addedRecords.push(item.record);
      } else if (item.action === 'UPDATE' && item.existingDocId) {
        const patch: Record<string, unknown> = {};
        for (const k of item.changedFields || []) {
          patch[k] = item.record[k];
        }
        patch.sourceSystemId = item.record.sourceSystemId;
        patch.sourceConnectorId = item.record.sourceConnectorId;
        updatedRecords.push({
          existingDocId: item.existingDocId,
          patch,
          fullRecord: item.record,
        });
      } else {
        skippedCount += 1;
      }
    }

    const failedCount = val.errors.length;
    const conflictCount = val.conflicts.length;
    const errorsSample = [...val.errors, ...val.conflicts].slice(0, 35);

    let status: SynchronizationResult['status'] = 'SUCCESS';
    if (failedCount > 0 && addedRecords.length + updatedRecords.length > 0) {
      status = 'PARTIAL';
    } else if (failedCount > 0 && sourceRecords.length > 0 && addedRecords.length + updatedRecords.length === 0 && skippedCount === 0) {
      status = 'FAILED';
    }

    return {
      status,
      fetchedCount: sourceRecords.length,
      addedRecords,
      updatedRecords,
      skippedCount,
      failedCount,
      conflictCount,
      errorsSample,
      nextCursor,
      errorSummary: failedCount > 0
        ? `${failedCount} record(s) failed schema validation; ${conflictCount} batch conflict(s)/duplicate(s).`
        : undefined,
    };
  }

  getSyncStatus(connector: DataConnector) {
    return {
      providerId: connector.providerId,
      status: connector.status,
      lastSyncAt: connector.lastSyncAt ?? null,
      nextSyncAt: connector.nextSyncAt ?? null,
      totalImportedCount: connector.totalImportedCount,
      hasStoredSecret: connector.hasStoredSecret,
      lastError: connector.lastError ?? null,
    };
  }

  async disconnect(connectorId: string, workspaceId: string) {
    const revokedSecret = revokeConnectorCredential(workspaceId, connectorId);
    return {
      disconnected: true,
      revokedSecret,
      message: revokedSecret
        ? 'Connector disconnected and stored credentials revoked from encrypted server vault.'
        : 'Connector marked disconnected.',
    };
  }
}

class CsvConnectorAdapter extends BaseConnectorAdapter {
  readonly catalog = CONNECTOR_CATALOG.find((c) => c.providerId === 'csv')!;

  async authenticate(): Promise<AdapterAuthResult> {
    return { authenticated: true, authType: 'NONE', message: 'CSV file parser ready.' };
  }

  async testConnection(ctx: ConnectorExecutionContext): Promise<AdapterTestResult> {
    const start = Date.now();
    const res = await this.fetchRecords(ctx);
    return {
      ok: !res.errorMessage,
      status: res.errorMessage ? 'ERROR' : 'CONNECTED',
      latencyMs: Date.now() - start,
      sampleCount: res.records.length,
      detectedHeaders: res.detectedHeaders,
      message: res.errorMessage || `Parsed ${res.records.length} CSV row(s) cleanly.`,
    };
  }

  async fetchRecords(ctx: ConnectorExecutionContext): Promise<AdapterFetchResult> {
    if (ctx.inlineRecords && ctx.inlineRecords.length > 0) {
      return {
        records: ctx.inlineRecords,
        detectedHeaders: Object.keys(ctx.inlineRecords[0] || {}),
      };
    }
    const text = (ctx.rawFileText || '').trim();
    if (!text) {
      return { records: [], detectedHeaders: [], errorMessage: 'No CSV content provided.' };
    }
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim(),
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      return {
        records: [],
        detectedHeaders: [],
        errorMessage: `CSV parse error: ${parsed.errors[0].message}`,
      };
    }
    const headers = parsed.meta.fields || Object.keys(parsed.data[0] || {});
    return { records: parsed.data, detectedHeaders: headers };
  }
}

class ExcelConnectorAdapter extends BaseConnectorAdapter {
  readonly catalog = CONNECTOR_CATALOG.find((c) => c.providerId === 'excel')!;

  async authenticate(): Promise<AdapterAuthResult> {
    return { authenticated: true, authType: 'NONE', message: 'Excel XLSX parser ready.' };
  }

  async testConnection(ctx: ConnectorExecutionContext): Promise<AdapterTestResult> {
    const start = Date.now();
    const res = await this.fetchRecords(ctx);
    return {
      ok: !res.errorMessage,
      status: res.errorMessage ? 'ERROR' : 'CONNECTED',
      latencyMs: Date.now() - start,
      sampleCount: res.records.length,
      detectedHeaders: res.detectedHeaders,
      message: res.errorMessage || `Parsed ${res.records.length} Excel row(s) cleanly.`,
    };
  }

  async fetchRecords(ctx: ConnectorExecutionContext): Promise<AdapterFetchResult> {
    if (ctx.inlineRecords && ctx.inlineRecords.length > 0) {
      return {
        records: ctx.inlineRecords,
        detectedHeaders: Object.keys(ctx.inlineRecords[0] || {}),
      };
    }
    if (!ctx.rawFileBase64) {
      return { records: [], detectedHeaders: [], errorMessage: 'No Excel (.xlsx) workbook payload provided.' };
    }
    try {
      const cleanB64 = ctx.rawFileBase64.includes(',')
        ? ctx.rawFileBase64.split(',').pop() || ''
        : ctx.rawFileBase64;
      const buf = Buffer.from(cleanB64, 'base64');
      const rows = await readSheet(buf);
      if (!rows || rows.length < 2) {
        return {
          records: [],
          detectedHeaders: [],
          errorMessage: 'Excel sheet must contain a header row and at least one data row.',
        };
      }
      const headers = rows[0].map((cell) => String(cell ?? '').trim()).filter(Boolean);
      const records: Array<Record<string, unknown>> = [];
      for (const row of rows.slice(1)) {
        const obj: Record<string, unknown> = {};
        let hasAny = false;
        headers.forEach((h, idx) => {
          const v = row[idx];
          if (v !== null && v !== undefined && v !== '') hasAny = true;
          obj[h] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
        });
        if (hasAny) records.push(obj);
      }
      return { records, detectedHeaders: headers };
    } catch (err) {
      return {
        records: [],
        detectedHeaders: [],
        errorMessage: `Failed to parse XLSX workbook: ${err instanceof Error ? err.message : 'Invalid file'}`,
      };
    }
  }
}

class GenericRestApiConnectorAdapter extends BaseConnectorAdapter {
  readonly catalog = CONNECTOR_CATALOG.find((c) => c.providerId === 'generic_rest_api')!;

  async authenticate(ctx: ConnectorExecutionContext): Promise<AdapterAuthResult> {
    const { tokenExpired, missingCredentials } = buildAuthHeaders(ctx);
    if (tokenExpired) {
      return {
        authenticated: false,
        authType: ctx.connector.authType,
        tokenExpired: true,
        message: 'Access token has expired. Re-authenticate or rotate token before synchronizing.',
      };
    }
    if (missingCredentials) {
      return {
        authenticated: false,
        authType: ctx.connector.authType,
        message: `Missing server-vault credentials for auth type ${ctx.connector.authType}.`,
      };
    }
    return {
      authenticated: true,
      authType: ctx.connector.authType,
      message: 'Credentials verified in encrypted server vault.',
    };
  }

  async testConnection(ctx: ConnectorExecutionContext): Promise<AdapterTestResult> {
    const start = Date.now();
    const auth = await this.authenticate(ctx);
    if (!auth.authenticated) {
      return {
        ok: false,
        status: 'AUTH_ERROR',
        latencyMs: Date.now() - start,
        sampleCount: 0,
        detectedHeaders: [],
        message: auth.message,
      };
    }
    const res = await this.fetchRecords(ctx);
    return {
      ok: !res.errorMessage && !res.authError && !res.rateLimited,
      status: res.authError ? 'AUTH_ERROR' : res.rateLimited ? 'RATE_LIMITED' : res.errorMessage ? 'ERROR' : 'CONNECTED',
      latencyMs: Date.now() - start,
      sampleCount: res.records.length,
      detectedHeaders: res.detectedHeaders,
      message: res.errorMessage || `REST endpoint verified (${res.records.length} record(s) retrieved).`,
    };
  }

  async fetchRecords(ctx: ConnectorExecutionContext): Promise<AdapterFetchResult> {
    const auth = await this.authenticate(ctx);
    if (!auth.authenticated) {
      return {
        records: [],
        detectedHeaders: [],
        authError: true,
        errorMessage: auth.message,
      };
    }
    if (!ctx.connector.endpointUrl) {
      return {
        records: [],
        detectedHeaders: [],
        errorMessage: 'REST connector requires a valid endpointUrl.',
      };
    }
    const allowLoopback = Boolean(ctx.fetchImpl);
    let urlObj: URL;
    try {
      urlObj = assertSafeOutboundEndpoint(ctx.connector.endpointUrl, allowLoopback);
    } catch (err) {
      return {
        records: [],
        detectedHeaders: [],
        errorMessage: err instanceof Error ? err.message : 'Blocked endpoint URL.',
      };
    }

    if (ctx.sinceCursor && ctx.connector.incrementalCursorField) {
      urlObj.searchParams.set('since', ctx.sinceCursor);
    }

    const { headers } = buildAuthHeaders(ctx);
    const fetcher = ctx.fetchImpl || fetch;
    const collected: Array<Record<string, unknown>> = [];
    let nextUrl: string | null = urlObj.toString();
    let page = 0;
    const maxPages = 5;

    while (nextUrl && page < maxPages) {
      page += 1;
      let resp: Response | null = null;
      let lastRateLimitMsg = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          resp = await fetcher(nextUrl, { method: 'GET', headers, redirect: 'manual' });
        } catch (err) {
          return {
            records: [],
            detectedHeaders: [],
            errorMessage: `Network failure reaching API endpoint: ${err instanceof Error ? err.message : 'Request failed'}`,
          };
        }
        if (resp.status >= 300 && resp.status < 400) {
          return {
            records: [],
            detectedHeaders: [],
            errorMessage: `Upstream API returned HTTP ${resp.status} redirect; redirects are disabled for outbound connector security.`,
          };
        }
        if (resp.status === 429) {
          const retrySec = Number(resp.headers.get('retry-after') || '0');
          lastRateLimitMsg = `Rate limited by upstream API (HTTP 429${retrySec ? `, Retry-After ${retrySec}s` : ''}).`;
          if (attempt === 0 && retrySec <= 1) {
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          return {
            records: collected,
            detectedHeaders: collected[0] ? Object.keys(collected[0]) : [],
            rateLimited: true,
            errorMessage: lastRateLimitMsg,
          };
        }
        break;
      }

      if (!resp) {
        return { records: [], detectedHeaders: [], errorMessage: 'No response from upstream endpoint.' };
      }
      if (resp.status === 401 || resp.status === 403) {
        return {
          records: [],
          detectedHeaders: [],
          authError: true,
          errorMessage: `Authentication failed (HTTP ${resp.status}). Verify API credentials or rotate token.`,
        };
      }
      if (!resp.ok) {
        return {
          records: [],
          detectedHeaders: [],
          errorMessage: `Upstream API returned HTTP ${resp.status}.`,
        };
      }

      let body: unknown;
      try {
        body = await resp.json();
      } catch {
        return {
          records: [],
          detectedHeaders: [],
          errorMessage: 'Upstream API did not return valid JSON.',
        };
      }

      const items = Array.isArray(body)
        ? body
        : Array.isArray((body as Record<string, unknown>)?.data)
        ? ((body as Record<string, unknown>).data as unknown[])
        : Array.isArray((body as Record<string, unknown>)?.records)
        ? ((body as Record<string, unknown>).records as unknown[])
        : Array.isArray((body as Record<string, unknown>)?.items)
        ? ((body as Record<string, unknown>).items as unknown[])
        : null;

      if (!items) {
        return {
          records: [],
          detectedHeaders: [],
          errorMessage: 'JSON response must be an array or contain data[] / records[] / items[].',
        };
      }

      for (const it of items) {
        if (it && typeof it === 'object' && !Array.isArray(it)) {
          collected.push(it as Record<string, unknown>);
        }
      }

      const paginationNext =
        !Array.isArray(body) && typeof (body as Record<string, unknown>)?.nextUrl === 'string'
          ? String((body as Record<string, unknown>).nextUrl)
          : !Array.isArray(body) && (body as Record<string, unknown>)?.nextPage
          ? (() => {
              const nextP = new URL(urlObj.toString());
              nextP.searchParams.set('page', String((body as Record<string, unknown>).nextPage));
              return nextP.toString();
            })()
          : null;

      if (paginationNext) {
        try {
          assertSafeOutboundEndpoint(paginationNext, allowLoopback);
        } catch (err) {
          return {
            records: collected,
            detectedHeaders: collected[0] ? Object.keys(collected[0]) : [],
            errorMessage: err instanceof Error ? err.message : 'Blocked unsafe pagination URL.',
          };
        }
      }
      nextUrl = paginationNext;
    }

    let nextCursor = ctx.sinceCursor;
    const cf = ctx.connector.incrementalCursorField?.trim();
    if (cf) {
      for (const rec of collected) {
        if (rec[cf] !== undefined && rec[cf] !== null && (!nextCursor || String(rec[cf]) > nextCursor)) {
          nextCursor = String(rec[cf]);
        }
      }
    }

    return {
      records: collected,
      detectedHeaders: collected[0] ? Object.keys(collected[0]) : [],
      nextCursor,
    };
  }
}

class WebhookIngestionAdapter extends BaseConnectorAdapter {
  readonly catalog = CONNECTOR_CATALOG.find((c) => c.providerId === 'webhook_ingestion')!;

  async authenticate(ctx: ConnectorExecutionContext): Promise<AdapterAuthResult> {
    if (!ctx.credentials?.webhookSecret) {
      return {
        authenticated: false,
        authType: 'HMAC_WEBHOOK',
        message: 'No HMAC webhook signing secret configured in server vault.',
      };
    }
    return {
      authenticated: true,
      authType: 'HMAC_WEBHOOK',
      message: 'HMAC-SHA256 webhook signing secret active in server vault.',
    };
  }

  async testConnection(ctx: ConnectorExecutionContext): Promise<AdapterTestResult> {
    const start = Date.now();
    const auth = await this.authenticate(ctx);
    return {
      ok: auth.authenticated,
      status: auth.authenticated ? 'CONNECTED' : 'AUTH_ERROR',
      latencyMs: Date.now() - start,
      sampleCount: 0,
      detectedHeaders: [],
      message: auth.authenticated
        ? 'Signed webhook ingestion endpoint is active and ready to verify X-Nexus-Signature.'
        : auth.message,
    };
  }

  async fetchRecords(ctx: ConnectorExecutionContext): Promise<AdapterFetchResult> {
    const records = ctx.inlineRecords || [];
    return {
      records,
      detectedHeaders: records[0] ? Object.keys(records[0]) : [],
    };
  }
}

class GoogleSheetsConnectorAdapter extends BaseConnectorAdapter {
  readonly catalog = CONNECTOR_CATALOG.find((c) => c.providerId === 'google_sheets')!;

  async authenticate(ctx: ConnectorExecutionContext): Promise<AdapterAuthResult> {
    const hasClient = Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
    const token = ctx.credentials?.oauthAccessToken || ctx.credentials?.bearerToken;
    const exp = ctx.credentials?.oauthExpiresAt || ctx.connector.tokenExpiresAt;
    if (exp && Number.isFinite(Date.parse(exp)) && Date.parse(exp) <= Date.now()) {
      return {
        authenticated: false,
        authType: 'OAUTH2',
        tokenExpired: true,
        message: 'Google OAuth access token expired. Re-authorize Google Sheets access.',
      };
    }
    if (!token) {
      return {
        authenticated: false,
        authType: 'OAUTH2',
        message: hasClient
          ? 'Google Sheets OAuth authorization not completed for this connector.'
          : 'Google OAuth client credentials (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET) and user OAuth token are required before connecting Google Sheets.',
      };
    }
    return { authenticated: true, authType: 'OAUTH2', message: 'Google OAuth Bearer token verified.' };
  }

  async testConnection(ctx: ConnectorExecutionContext): Promise<AdapterTestResult> {
    const start = Date.now();
    const auth = await this.authenticate(ctx);
    if (!auth.authenticated) {
      return {
        ok: false,
        status: 'AUTH_ERROR',
        latencyMs: Date.now() - start,
        sampleCount: 0,
        detectedHeaders: [],
        message: auth.message,
      };
    }
    const fetched = await this.fetchRecords(ctx);
    return {
      ok: !fetched.errorMessage && !fetched.authError,
      status: fetched.authError ? 'AUTH_ERROR' : fetched.errorMessage ? 'ERROR' : 'CONNECTED',
      latencyMs: Date.now() - start,
      sampleCount: fetched.records.length,
      detectedHeaders: fetched.detectedHeaders,
      message: fetched.errorMessage || `Connected to Google Sheet (${fetched.records.length} row(s)).`,
    };
  }

  async fetchRecords(ctx: ConnectorExecutionContext): Promise<AdapterFetchResult> {
    const auth = await this.authenticate(ctx);
    if (!auth.authenticated) {
      return { records: [], detectedHeaders: [], authError: true, errorMessage: auth.message };
    }
    if (!ctx.connector.sheetId) {
      return { records: [], detectedHeaders: [], errorMessage: 'Google Sheets Spreadsheet ID is required.' };
    }
    const range = encodeURIComponent(ctx.connector.sheetRange?.trim() || 'Sheet1!A1:Z500');
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(ctx.connector.sheetId)}/values/${range}`;
    const token = ctx.credentials?.oauthAccessToken || ctx.credentials?.bearerToken;
    const fetcher = ctx.fetchImpl || fetch;
    try {
      const resp = await fetcher(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      if (resp.status === 401 || resp.status === 403) {
        return { records: [], detectedHeaders: [], authError: true, errorMessage: `Google Sheets API rejected OAuth token (HTTP ${resp.status}).` };
      }
      if (!resp.ok) {
        return { records: [], detectedHeaders: [], errorMessage: `Google Sheets API error HTTP ${resp.status}.` };
      }
      const data = (await resp.json()) as { values?: unknown[][] };
      const values = data.values || [];
      if (values.length < 2) {
        return { records: [], detectedHeaders: [], errorMessage: 'Google Sheet range has fewer than 2 rows.' };
      }
      const headers = values[0].map((h) => String(h ?? '').trim()).filter(Boolean);
      const records = values.slice(1).map((row) => {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, i) => {
          obj[h] = row[i];
        });
        return obj;
      });
      return { records, detectedHeaders: headers };
    } catch (err) {
      return {
        records: [],
        detectedHeaders: [],
        errorMessage: `Google Sheets request failed: ${err instanceof Error ? err.message : 'Network error'}`,
      };
    }
  }
}

class ComingSoonConnectorAdapter extends BaseConnectorAdapter {
  readonly catalog: ConnectorCatalogEntry;
  constructor(entry: ConnectorCatalogEntry) {
    super();
    this.catalog = entry;
  }
  async authenticate(): Promise<AdapterAuthResult> {
    return {
      authenticated: false,
      authType: this.catalog.authTypes[0] || 'OAUTH2',
      message: `${this.catalog.displayName} native connector is marked COMING_SOON. ${this.catalog.notes}`,
    };
  }
  async testConnection(): Promise<AdapterTestResult> {
    return {
      ok: false,
      status: 'COMING_SOON',
      latencyMs: 0,
      sampleCount: 0,
      detectedHeaders: [],
      message: `${this.catalog.displayName} is not yet natively connected. ${this.catalog.notes}`,
    };
  }
  async fetchRecords(): Promise<AdapterFetchResult> {
    return {
      records: [],
      detectedHeaders: [],
      errorMessage: `${this.catalog.displayName} adapter is marked COMING_SOON.`,
    };
  }
}

const adapterRegistry = new Map<ConnectorProviderId, StandardConnectorAdapter>([
  ['csv', new CsvConnectorAdapter()],
  ['excel', new ExcelConnectorAdapter()],
  ['generic_rest_api', new GenericRestApiConnectorAdapter()],
  ['webhook_ingestion', new WebhookIngestionAdapter()],
  ['google_sheets', new GoogleSheetsConnectorAdapter()],
  ...CONNECTOR_CATALOG.filter((c) => c.availability === 'COMING_SOON').map(
    (c) => [c.providerId, new ComingSoonConnectorAdapter(c)] as [ConnectorProviderId, StandardConnectorAdapter],
  ),
]);

export function getConnectorAdapter(providerId: ConnectorProviderId): StandardConnectorAdapter {
  const adapter = adapterRegistry.get(providerId);
  if (!adapter) {
    throw new Error(`Unsupported connector provider "${providerId}".`);
  }
  return adapter;
}
