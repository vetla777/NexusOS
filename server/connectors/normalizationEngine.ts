import type {
  ConnectorMappingRule,
  ConnectorSyncErrorItem,
  ConnectorTargetEntity,
  MappingTransformType,
} from '../../src/types/nexus.ts';
import {
  TARGET_ENTITY_FIELDS,
  type NormalizedBatchResult,
  type NormalizedRecordAction,
  type ValidationBatchResult,
} from './types.ts';

function cleanKey(k: string): string {
  return k.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeDateIso(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date
    const utc = new Date(Math.round((raw - 25569) * 86400 * 1000));
    if (!Number.isNaN(utc.getTime())) return utc.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const d = new Date(s.slice(0, 10));
    return Number.isNaN(d.getTime()) ? null : s.slice(0, 10);
  }
  const slashMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const yr = Number(slashMatch[3]);
    // Support DD/MM/YYYY when first component > 12, else MM/DD/YYYY
    const month = p1 > 12 ? p2 : p1;
    const day = p1 > 12 ? p1 : p2;
    const d = new Date(Date.UTC(yr, month - 1, day));
    if (!Number.isNaN(d.getTime()) && d.getUTCMonth() === month - 1) {
      return d.toISOString().slice(0, 10);
    }
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

export function normalizeNumeric(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[$€£¥,\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function normalizeBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'paid', 'cash'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'unpaid', 'credit'].includes(s)) return false;
  return null;
}

export function normalizeCurrencyCode(raw: unknown, fallback = 'USD'): string {
  const s = String(raw ?? '').trim();
  if (!s) return fallback;
  if (s === '$') return 'USD';
  if (s === '€') return 'EUR';
  if (s === '£') return 'GBP';
  const upper = s.toUpperCase().replace(/[^A-Z]/g, '');
  if (upper.length >= 3) return upper.slice(0, 3);
  return fallback;
}

export function normalizeUnit(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return 'EA';
  if (['pc', 'pcs', 'piece', 'pieces', 'ea', 'each', 'unit', 'units'].includes(s)) return 'EA';
  if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(s)) return 'KG';
  if (['box', 'boxes', 'case', 'cases', 'ctn'].includes(s)) return 'CASE';
  return s.toUpperCase().slice(0, 16);
}

export function normalizeTransactionType(
  raw: unknown,
  targetEntity: ConnectorTargetEntity,
  field: string,
): string {
  const s = String(raw ?? '').trim().toUpperCase();
  if (targetEntity === 'sales' && field === 'paymentStatus') {
    if (['PAID', 'SETTLED', 'COMPLETE', 'COMPLETED'].includes(s)) return 'PAID';
    if (['PARTIAL', 'PARTIALLY_PAID'].includes(s)) return 'PARTIAL';
    return 'PENDING';
  }
  if (targetEntity === 'invoices' && field === 'type') {
    if (['PAYABLE', 'AP', 'BILL', 'VENDOR_BILL'].includes(s)) return 'PAYABLE';
    return 'RECEIVABLE';
  }
  if (targetEntity === 'invoices' && field === 'status') {
    if (['PAID', 'SETTLED'].includes(s)) return 'PAID';
    if (['OVERDUE', 'PAST_DUE', 'LATE'].includes(s)) return 'OVERDUE';
    if (['PARTIAL', 'PARTIALLY_PAID'].includes(s)) return 'PARTIAL';
    return 'OPEN';
  }
  if (targetEntity === 'operationsTasks' && field === 'status') {
    if (['COMPLETED', 'DONE', 'CLOSED'].includes(s)) return 'COMPLETED';
    if (['DELAYED', 'LATE'].includes(s)) return 'DELAYED';
    if (['BLOCKED', 'FAILED', 'ERROR'].includes(s)) return 'BLOCKED';
    return 'ON_TRACK';
  }
  return s;
}

export function inferMappingRules(
  headers: string[],
  targetEntity: ConnectorTargetEntity,
): ConnectorMappingRule[] {
  const specs = TARGET_ENTITY_FIELDS[targetEntity];
  const headerByClean = new Map<string, string>();
  for (const h of headers) {
    headerByClean.set(cleanKey(h), h);
  }

  const rules: ConnectorMappingRule[] = [];
  for (const spec of specs) {
    let matchedSource = '';
    if (headerByClean.has(cleanKey(spec.field))) {
      matchedSource = headerByClean.get(cleanKey(spec.field))!;
    } else {
      for (const alias of spec.aliases) {
        if (headerByClean.has(cleanKey(alias))) {
          matchedSource = headerByClean.get(cleanKey(alias))!;
          break;
        }
      }
    }

    let transform: MappingTransformType = 'STRING';
    if (spec.type === 'NUMBER') transform = 'NUMBER';
    else if (spec.type === 'BOOLEAN') transform = 'BOOLEAN';
    else if (spec.type === 'DATE') transform = 'DATE_ISO';
    else if (
      (targetEntity === 'sales' && spec.field === 'paymentStatus') ||
      (targetEntity === 'invoices' && (spec.field === 'type' || spec.field === 'status')) ||
      (targetEntity === 'operationsTasks' && spec.field === 'status')
    ) {
      transform = 'TX_TYPE';
    }

    if (matchedSource || spec.required) {
      rules.push({
        sourceField: matchedSource || spec.field,
        targetField: spec.field,
        transform,
        required: spec.required,
        ...(spec.field === 'isCashPaid' && !matchedSource ? { defaultValue: 'true' } : {}),
        ...(spec.field === 'status' && targetEntity === 'invoices' && !matchedSource ? { defaultValue: 'OPEN' } : {}),
        ...(spec.field === 'status' && targetEntity === 'operationsTasks' && !matchedSource ? { defaultValue: 'ON_TRACK' } : {}),
        ...(spec.field === 'type' && targetEntity === 'invoices' && !matchedSource ? { defaultValue: 'RECEIVABLE' } : {}),
      });
    }
  }
  return rules;
}

function applyTransform(
  rawValue: unknown,
  transform: MappingTransformType,
  targetEntity: ConnectorTargetEntity,
  targetField: string,
  defaultValue?: string,
): unknown {
  const isEmpty = rawValue === undefined || rawValue === null || String(rawValue).trim() === '';
  const effective = isEmpty && defaultValue !== undefined ? defaultValue : rawValue;
  if (effective === undefined || effective === null || String(effective).trim() === '') {
    return undefined;
  }

  switch (transform) {
    case 'NUMBER':
      return normalizeNumeric(effective);
    case 'BOOLEAN':
      return normalizeBoolean(effective);
    case 'DATE_ISO':
      return normalizeDateIso(effective);
    case 'CURRENCY_UPPER':
      return normalizeCurrencyCode(effective);
    case 'UNIT_STANDARD':
      return normalizeUnit(effective);
    case 'TX_TYPE':
      return normalizeTransactionType(effective, targetEntity, targetField);
    case 'STRING':
      return String(effective).trim();
    case 'DIRECT':
    default:
      return effective;
  }
}

function deriveNaturalSourceId(
  raw: Record<string, unknown>,
  mapped: Record<string, unknown>,
  targetEntity: ConnectorTargetEntity,
  sourceIdField: string,
  rowIndex: number,
): string {
  const candidates = [
    sourceIdField ? raw[sourceIdField] : undefined,
    raw.sourceSystemId,
    raw.externalId,
    raw.external_id,
    raw.id,
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== null && String(c).trim() !== '') {
      return String(c).trim().slice(0, 140);
    }
  }
  if (targetEntity === 'products' && mapped.sku) return `sku:${String(mapped.sku).trim()}`;
  if (targetEntity === 'inventory' && mapped.sku) {
    return `inv:${String(mapped.sku).trim()}:${String(mapped.warehouse || 'MAIN').trim()}`;
  }
  if (targetEntity === 'invoices' && mapped.invoiceNumber) return `invno:${String(mapped.invoiceNumber).trim()}`;
  if (targetEntity === 'customers' && (mapped.email || mapped.name)) {
    return `cust:${String(mapped.email || mapped.name).trim().toLowerCase()}`;
  }
  if (targetEntity === 'suppliers' && mapped.name) {
    return `sup:${String(mapped.name).trim().toLowerCase()}`;
  }
  return `row:${targetEntity}:${rowIndex + 1}:${JSON.stringify(mapped).slice(0, 60)}`;
}

function findMatchingExistingDoc(
  mapped: Record<string, unknown>,
  sourceSystemId: string,
  targetEntity: ConnectorTargetEntity,
  existingRecords: Array<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  const bySourceId = existingRecords.find(
    (rec) => rec.sourceSystemId && String(rec.sourceSystemId) === sourceSystemId,
  );
  if (bySourceId) return bySourceId;

  if (targetEntity === 'products' && mapped.sku) {
    const sku = String(mapped.sku).trim().toLowerCase();
    return existingRecords.find((r) => String(r.sku || '').trim().toLowerCase() === sku);
  }
  if (targetEntity === 'inventory' && mapped.sku) {
    const sku = String(mapped.sku).trim().toLowerCase();
    const wh = String(mapped.warehouse || '').trim().toLowerCase();
    return existingRecords.find(
      (r) =>
        String(r.sku || '').trim().toLowerCase() === sku &&
        String(r.warehouse || '').trim().toLowerCase() === wh,
    );
  }
  if (targetEntity === 'invoices' && mapped.invoiceNumber) {
    const invNo = String(mapped.invoiceNumber).trim().toLowerCase();
    return existingRecords.find((r) => String(r.invoiceNumber || '').trim().toLowerCase() === invNo);
  }
  if (targetEntity === 'customers' && (mapped.email || mapped.name)) {
    const email = String(mapped.email || '').trim().toLowerCase();
    const name = String(mapped.name || '').trim().toLowerCase();
    return existingRecords.find((r) =>
      email
        ? String(r.email || '').trim().toLowerCase() === email
        : String(r.name || '').trim().toLowerCase() === name,
    );
  }
  if (targetEntity === 'suppliers' && mapped.name) {
    const name = String(mapped.name).trim().toLowerCase();
    return existingRecords.find((r) => String(r.name || '').trim().toLowerCase() === name);
  }
  return undefined;
}

const COMPARE_IGNORED_KEYS = new Set([
  'id',
  'workspaceId',
  'ownerId',
  'authorizedUids',
  'createdAt',
  'updatedAt',
  'importId',
  'sourceSystemId',
  'sourceConnectorId',
]);

export function normalizeBatchRecords(params: {
  rawRecords: Array<Record<string, unknown>>;
  targetEntity: ConnectorTargetEntity;
  connectorId: string;
  sourceIdField: string;
  customRules?: ConnectorMappingRule[];
  existingWorkspaceRecords?: Array<Record<string, unknown>>;
}): NormalizedBatchResult {
  const { rawRecords, targetEntity, connectorId, sourceIdField, customRules, existingWorkspaceRecords = [] } = params;
  const headerSet = new Set<string>();
  for (const row of rawRecords.slice(0, 25)) {
    for (const k of Object.keys(row)) headerSet.add(k);
  }
  const detectedHeaders = Array.from(headerSet);
  const rules =
    customRules && customRules.length > 0
      ? customRules
      : inferMappingRules(detectedHeaders, targetEntity);

  const normalized: NormalizedRecordAction[] = [];
  const conflicts: ConnectorSyncErrorItem[] = [];
  const seenBatchSourceIds = new Map<string, number>();

  rawRecords.forEach((rawRow, idx) => {
    const mapped: Record<string, unknown> = {};
    // Lookup helper supporting exact or case-insensitive header keys
    const rawKeyLookup = new Map<string, unknown>();
    for (const [k, v] of Object.entries(rawRow)) {
      rawKeyLookup.set(k, v);
      rawKeyLookup.set(cleanKey(k), v);
    }

    for (const rule of rules) {
      const rawVal =
        rawKeyLookup.get(rule.sourceField) ?? rawKeyLookup.get(cleanKey(rule.sourceField));
      const transformed = applyTransform(
        rawVal,
        rule.transform,
        targetEntity,
        rule.targetField,
        rule.defaultValue,
      );
      if (transformed !== undefined && transformed !== null) {
        mapped[rule.targetField] = transformed;
      }
    }

    // Standardize optional default fields for invoices / suppliers / products / sales
    if (targetEntity === 'sales') {
      if (mapped.netRevenue !== undefined && mapped.cogs === undefined) {
        mapped.cogs = 0;
      }
    }
    if (targetEntity === 'invoices') {
      if (mapped.paidAmount === undefined) mapped.paidAmount = 0;
      if (mapped.type === undefined) mapped.type = 'RECEIVABLE';
      if (mapped.status === undefined) mapped.status = 'OPEN';
    }
    if (targetEntity === 'expenses' && mapped.isCashPaid === undefined) {
      mapped.isCashPaid = true;
    }

    const sourceSystemId = deriveNaturalSourceId(
      rawRow,
      mapped,
      targetEntity,
      sourceIdField,
      idx,
    );
    mapped.sourceSystemId = sourceSystemId;
    mapped.sourceConnectorId = connectorId;

    if (seenBatchSourceIds.has(sourceSystemId)) {
      conflicts.push({
        rowIndex: idx + 1,
        sourceSystemId,
        reason: `Duplicate sourceSystemId "${sourceSystemId}" in batch (already seen at row ${seenBatchSourceIds.get(sourceSystemId)! + 1}); skipped without silent overwrite.`,
        severity: 'DUPLICATE',
      });
      normalized.push({
        record: mapped,
        sourceSystemId,
        action: 'SKIP',
      });
      return;
    }
    seenBatchSourceIds.set(sourceSystemId, idx);

    const existing = findMatchingExistingDoc(
      mapped,
      sourceSystemId,
      targetEntity,
      existingWorkspaceRecords,
    );

    if (!existing) {
      normalized.push({
        record: mapped,
        sourceSystemId,
        action: 'ADD',
      });
    } else {
      const changedFields: string[] = [];
      for (const [k, v] of Object.entries(mapped)) {
        if (COMPARE_IGNORED_KEYS.has(k)) continue;
        if (existing[k] !== v) {
          changedFields.push(k);
        }
      }
      if (changedFields.length === 0) {
        normalized.push({
          record: mapped,
          sourceSystemId,
          action: 'SKIP',
          existingDocId: String(existing.id),
        });
      } else {
        normalized.push({
          record: mapped,
          sourceSystemId,
          action: 'UPDATE',
          existingDocId: String(existing.id),
          changedFields,
        });
      }
    }
  });

  return { normalized, detectedHeaders, conflicts };
}

export function validateNormalizedBatch(
  batch: NormalizedBatchResult,
  targetEntity: ConnectorTargetEntity,
): ValidationBatchResult {
  const specs = TARGET_ENTITY_FIELDS[targetEntity];
  const validRecords: NormalizedRecordAction[] = [];
  const errors: ConnectorSyncErrorItem[] = [];
  const conflicts: ConnectorSyncErrorItem[] = [...batch.conflicts];

  batch.normalized.forEach((item, idx) => {
    const rec = item.record;
    const rowNum = idx + 1;
    let rowFailed = false;

    for (const spec of specs) {
      const val = rec[spec.field];
      if (spec.required && (val === undefined || val === null || val === '')) {
        errors.push({
          rowIndex: rowNum,
          sourceSystemId: item.sourceSystemId,
          field: spec.field,
          reason: `Missing required field "${spec.label}" (${spec.field}).`,
          severity: 'ERROR',
        });
        rowFailed = true;
        continue;
      }
      if (val !== undefined && val !== null) {
        if (spec.type === 'NUMBER' && (typeof val !== 'number' || !Number.isFinite(val))) {
          errors.push({
            rowIndex: rowNum,
            sourceSystemId: item.sourceSystemId,
            field: spec.field,
            reason: `Field "${spec.label}" must be a valid finite number.`,
            severity: 'ERROR',
          });
          rowFailed = true;
        } else if (spec.type === 'DATE' && !/^\d{4}-\d{2}-\d{2}$/.test(String(val))) {
          errors.push({
            rowIndex: rowNum,
            sourceSystemId: item.sourceSystemId,
            field: spec.field,
            reason: `Field "${spec.label}" could not be normalized to ISO YYYY-MM-DD date.`,
            severity: 'ERROR',
          });
          rowFailed = true;
        }
      }
    }

    // Domain sanity checks
    if (targetEntity === 'products') {
      if (typeof rec.unitPrice === 'number' && rec.unitPrice < 0) {
        errors.push({ rowIndex: rowNum, sourceSystemId: item.sourceSystemId, field: 'unitPrice', reason: 'Selling price cannot be negative.', severity: 'ERROR' });
        rowFailed = true;
      }
      if (typeof rec.unitCost === 'number' && rec.unitCost < 0) {
        errors.push({ rowIndex: rowNum, sourceSystemId: item.sourceSystemId, field: 'unitCost', reason: 'Unit cost cannot be negative.', severity: 'ERROR' });
        rowFailed = true;
      }
    }
    if (targetEntity === 'suppliers' && typeof rec.onTimeRate === 'number') {
      if (rec.onTimeRate < 0 || rec.onTimeRate > 100) {
        errors.push({ rowIndex: rowNum, sourceSystemId: item.sourceSystemId, field: 'onTimeRate', reason: 'onTimeRate must be between 0 and 100 (or 0-1 decimal ratio).', severity: 'ERROR' });
        rowFailed = true;
      } else if (rec.onTimeRate > 0 && rec.onTimeRate <= 1) {
        rec.onTimeRate = Number((rec.onTimeRate * 100).toFixed(2));
      }
    }

    if (!rowFailed) {
      validRecords.push(item);
    }
  });

  return { validRecords, errors, conflicts };
}
