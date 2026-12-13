import type { WorkspaceDataset } from '../types/nexus';

export type TargetDataset =
  | 'sales'
  | 'expenses'
  | 'products'
  | 'customers'
  | 'suppliers'
  | 'inventory'
  | 'invoices'
  | 'operationsTasks';

export interface SchemaField {
  key: string;
  label: string;
  required: boolean;
  type: 'string' | 'number' | 'boolean';
  aliases: string[];
  maxLen?: number;
  minNumber?: number;
  maxNumber?: number;
  allowedValues?: string[];
  isDate?: boolean;
}

export const DATASET_SCHEMAS: Record<TargetDataset, SchemaField[]> = {
  sales: [
    { key: 'date', label: 'Sale Date (YYYY-MM-DD)', required: true, type: 'string', aliases: ['date', 'sale_date', 'order_date', 'transaction_date'], maxLen: 32, isDate: true },
    { key: 'productName', label: 'Product Name', required: true, type: 'string', aliases: ['product', 'product_name', 'item', 'sku_name'], maxLen: 200 },
    { key: 'quantity', label: 'Quantity', required: true, type: 'number', aliases: ['qty', 'quantity', 'units'], minNumber: 0 },
    { key: 'netRevenue', label: 'Net Revenue', required: true, type: 'number', aliases: ['net_revenue', 'revenue', 'total', 'amount', 'sales'], minNumber: 0 },
    { key: 'cogs', label: 'COGS (Cost of Goods Sold)', required: true, type: 'number', aliases: ['cogs', 'cost', 'cost_of_goods'], minNumber: 0 },
    { key: 'customerName', label: 'Customer Name', required: false, type: 'string', aliases: ['customer', 'customer_name', 'client'], maxLen: 200 },
    { key: 'region', label: 'Region', required: false, type: 'string', aliases: ['region', 'territory', 'location', 'country'], maxLen: 100 },
    { key: 'discount', label: 'Discount', required: false, type: 'number', aliases: ['discount', 'discounts'], minNumber: 0 },
    { key: 'returns', label: 'Returns', required: false, type: 'number', aliases: ['returns', 'refund'], minNumber: 0 },
    { key: 'paymentStatus', label: 'Payment Status (PAID/PENDING/PARTIAL)', required: false, type: 'string', aliases: ['payment_status', 'status', 'paid'], maxLen: 16, allowedValues: ['PAID', 'PENDING', 'PARTIAL'] },
  ],
  expenses: [
    { key: 'date', label: 'Expense Date (YYYY-MM-DD)', required: true, type: 'string', aliases: ['date', 'expense_date'], maxLen: 32, isDate: true },
    { key: 'category', label: 'Category', required: true, type: 'string', aliases: ['category', 'type', 'expense_category'], maxLen: 100 },
    { key: 'amount', label: 'Amount', required: true, type: 'number', aliases: ['amount', 'total', 'cost', 'spend'], minNumber: 0 },
    { key: 'vendor', label: 'Vendor', required: false, type: 'string', aliases: ['vendor', 'payee', 'supplier'], maxLen: 200 },
    { key: 'isCashPaid', label: 'Cash Paid (true/false)', required: false, type: 'boolean', aliases: ['cash_paid', 'is_cash_paid', 'paid'] },
    { key: 'location', label: 'Location', required: false, type: 'string', aliases: ['location', 'branch', 'department'], maxLen: 100 },
    { key: 'notes', label: 'Notes', required: false, type: 'string', aliases: ['notes', 'description', 'memo'], maxLen: 500 },
  ],
  products: [
    { key: 'sku', label: 'SKU Code', required: true, type: 'string', aliases: ['sku', 'code', 'product_code'], maxLen: 64 },
    { key: 'name', label: 'Product Name', required: true, type: 'string', aliases: ['name', 'product_name', 'title'], maxLen: 200 },
    { key: 'unitPrice', label: 'Unit Price', required: true, type: 'number', aliases: ['price', 'unit_price', 'selling_price'], minNumber: 0 },
    { key: 'unitCost', label: 'Unit Cost', required: true, type: 'number', aliases: ['cost', 'unit_cost'], minNumber: 0 },
    { key: 'category', label: 'Category', required: false, type: 'string', aliases: ['category', 'group'], maxLen: 100 },
  ],
  customers: [
    { key: 'name', label: 'Customer Name', required: true, type: 'string', aliases: ['name', 'customer_name', 'company'], maxLen: 200 },
    { key: 'segment', label: 'Segment', required: true, type: 'string', aliases: ['segment', 'tier'], maxLen: 80 },
    { key: 'region', label: 'Region', required: true, type: 'string', aliases: ['region', 'location', 'territory'], maxLen: 100 },
    { key: 'email', label: 'Email', required: false, type: 'string', aliases: ['email', 'contact_email'], maxLen: 256 },
    { key: 'feedbackSentiment', label: 'Feedback Sentiment', required: false, type: 'string', aliases: ['sentiment', 'feedback_sentiment'], maxLen: 32 },
  ],
  suppliers: [
    { key: 'name', label: 'Supplier Name', required: true, type: 'string', aliases: ['name', 'supplier_name', 'vendor'], maxLen: 200 },
    { key: 'avgLeadTimeDays', label: 'Avg Lead Time (Days)', required: true, type: 'number', aliases: ['lead_time', 'avg_lead_time_days', 'days'], minNumber: 0 },
    { key: 'onTimeRate', label: 'On-Time Rate (%)', required: true, type: 'number', aliases: ['on_time_rate', 'reliability', 'otd'], minNumber: 0, maxNumber: 100 },
    { key: 'missedDeliveries', label: 'Missed Deliveries', required: false, type: 'number', aliases: ['missed_deliveries', 'delays'], minNumber: 0 },
    { key: 'category', label: 'Category', required: false, type: 'string', aliases: ['category', 'materials'], maxLen: 100 },
  ],
  inventory: [
    { key: 'sku', label: 'SKU', required: true, type: 'string', aliases: ['sku', 'product_code'], maxLen: 64 },
    { key: 'productName', label: 'Product Name', required: true, type: 'string', aliases: ['product_name', 'name', 'item'], maxLen: 200 },
    { key: 'warehouse', label: 'Warehouse', required: true, type: 'string', aliases: ['warehouse', 'location', 'hub'], maxLen: 100 },
    { key: 'quantityOnHand', label: 'Quantity On Hand', required: true, type: 'number', aliases: ['quantity_on_hand', 'qty', 'stock', 'quantity'], minNumber: 0 },
    { key: 'reorderThreshold', label: 'Reorder Threshold', required: true, type: 'number', aliases: ['reorder_threshold', 'min_stock', 'threshold'], minNumber: 0 },
    { key: 'unitCost', label: 'Unit Cost', required: true, type: 'number', aliases: ['unit_cost', 'cost'], minNumber: 0 },
    { key: 'daysInStock', label: 'Days In Stock', required: false, type: 'number', aliases: ['days_in_stock', 'aging_days'], minNumber: 0 },
  ],
  invoices: [
    { key: 'invoiceNumber', label: 'Invoice Number', required: true, type: 'string', aliases: ['invoice_number', 'invoice_no', 'number'], maxLen: 64 },
    { key: 'type', label: 'Type (RECEIVABLE/PAYABLE)', required: true, type: 'string', aliases: ['type', 'invoice_type'], maxLen: 16, allowedValues: ['RECEIVABLE', 'PAYABLE'] },
    { key: 'counterparty', label: 'Counterparty', required: true, type: 'string', aliases: ['counterparty', 'customer', 'vendor', 'party'], maxLen: 200 },
    { key: 'dueDate', label: 'Due Date (YYYY-MM-DD)', required: true, type: 'string', aliases: ['due_date', 'due'], maxLen: 32, isDate: true },
    { key: 'amount', label: 'Total Amount', required: true, type: 'number', aliases: ['amount', 'total'], minNumber: 0 },
    { key: 'paidAmount', label: 'Paid Amount', required: true, type: 'number', aliases: ['paid_amount', 'paid'], minNumber: 0 },
    { key: 'status', label: 'Status (PAID/OPEN/OVERDUE/PARTIAL)', required: true, type: 'string', aliases: ['status'], maxLen: 16, allowedValues: ['PAID', 'OPEN', 'OVERDUE', 'PARTIAL'] },
  ],
  operationsTasks: [
    { key: 'processName', label: 'Process Name', required: true, type: 'string', aliases: ['process_name', 'task', 'process'], maxLen: 160 },
    { key: 'department', label: 'Department', required: true, type: 'string', aliases: ['department', 'team'], maxLen: 80 },
    { key: 'status', label: 'Status (ON_TRACK/DELAYED/BLOCKED/COMPLETED)', required: true, type: 'string', aliases: ['status'], maxLen: 16, allowedValues: ['ON_TRACK', 'DELAYED', 'BLOCKED', 'COMPLETED'] },
    { key: 'cycleTimeHours', label: 'Cycle Time (Hours)', required: false, type: 'number', aliases: ['cycle_time', 'cycle_time_hours', 'hours'], minNumber: 0 },
    { key: 'costImpact', label: 'Cost Impact', required: false, type: 'number', aliases: ['cost_impact', 'cost'], minNumber: 0 },
    { key: 'failureCount', label: 'Failure Count', required: false, type: 'number', aliases: ['failure_count', 'failures'], minNumber: 0 },
  ],
};

export function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

export function recommendMappings(headers: string[], dataset: TargetDataset): Record<string, string> {
  const schema = DATASET_SCHEMAS[dataset];
  const map: Record<string, string> = {};
  for (const field of schema) {
    const match = headers.find((h) => {
      const norm = normalizeHeader(h);
      return norm === field.key.toLowerCase() || field.aliases.includes(norm);
    });
    if (match) map[field.key] = match;
  }
  return map;
}

function buildExistingKeySet(targetDataset: TargetDataset, dataset: WorkspaceDataset): Set<string> {
  const keys = new Set<string>();
  switch (targetDataset) {
    case 'sales':
      dataset.sales.forEach((s) =>
        keys.add(`${s.date}|${s.productName.trim().toLowerCase()}|${s.netRevenue}|${(s.customerName || '').trim().toLowerCase()}`),
      );
      break;
    case 'expenses':
      dataset.expenses.forEach((e) =>
        keys.add(`${e.date}|${e.category.trim().toLowerCase()}|${e.amount}|${(e.vendor || '').trim().toLowerCase()}`),
      );
      break;
    case 'products':
      dataset.products.forEach((p) => keys.add(p.sku.trim().toLowerCase()));
      break;
    case 'invoices':
      dataset.invoices.forEach((i) => keys.add(i.invoiceNumber.trim().toLowerCase()));
      break;
    case 'customers':
      dataset.customers.forEach((c) =>
        keys.add(`${c.name.trim().toLowerCase()}|${(c.email || c.region).trim().toLowerCase()}`),
      );
      break;
    case 'suppliers':
      dataset.suppliers.forEach((s) => keys.add(s.name.trim().toLowerCase()));
      break;
    case 'inventory':
      dataset.inventory.forEach((i) =>
        keys.add(`${i.sku.trim().toLowerCase()}|${i.warehouse.trim().toLowerCase()}`),
      );
      break;
    case 'operationsTasks':
      dataset.operationsTasks.forEach((t) =>
        keys.add(`${t.processName.trim().toLowerCase()}|${t.department.trim().toLowerCase()}`),
      );
      break;
  }
  return keys;
}

function computeRowSignature(targetDataset: TargetDataset, mapped: Record<string, unknown>): string {
  switch (targetDataset) {
    case 'sales':
      return `${mapped.date}|${String(mapped.productName || '').trim().toLowerCase()}|${mapped.netRevenue}|${String(mapped.customerName || '').trim().toLowerCase()}`;
    case 'expenses':
      return `${mapped.date}|${String(mapped.category || '').trim().toLowerCase()}|${mapped.amount}|${String(mapped.vendor || '').trim().toLowerCase()}`;
    case 'products':
      return String(mapped.sku || '').trim().toLowerCase();
    case 'invoices':
      return String(mapped.invoiceNumber || '').trim().toLowerCase();
    case 'customers':
      return `${String(mapped.name || '').trim().toLowerCase()}|${String(mapped.email || mapped.region || '').trim().toLowerCase()}`;
    case 'suppliers':
      return String(mapped.name || '').trim().toLowerCase();
    case 'inventory':
      return `${String(mapped.sku || '').trim().toLowerCase()}|${String(mapped.warehouse || '').trim().toLowerCase()}`;
    case 'operationsTasks':
      return `${String(mapped.processName || '').trim().toLowerCase()}|${String(mapped.department || '').trim().toLowerCase()}`;
  }
}

export function validateAndTransformImportRows(
  rawRows: Array<Record<string, unknown>>,
  mappings: Record<string, string>,
  targetDataset: TargetDataset,
  dataset: WorkspaceDataset,
  duplicatePolicy: 'skip' | 'overwrite_confirmed',
): { valid: Array<Record<string, unknown>>; duplicates: number; errors: string[] } {
  if (rawRows.length === 0) {
    return { valid: [], duplicates: 0, errors: [] };
  }

  const schema = DATASET_SCHEMAS[targetDataset];
  const existingKeys = buildExistingKeySet(targetDataset, dataset);
  const seenInFile = new Set<string>();
  const valid: Array<Record<string, unknown>> = [];
  const errors: string[] = [];
  let duplicates = 0;

  rawRows.forEach((row, idx) => {
    const mapped: Record<string, unknown> = {};
    let rowFailed = false;

    for (const field of schema) {
      const sourceCol = mappings[field.key];
      const rawVal = sourceCol ? row[sourceCol] : undefined;
      const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();

      if (field.required && strVal === '') {
        errors.push(`Row ${idx + 1}: Missing required field "${field.label}".`);
        rowFailed = true;
        break;
      }

      if (strVal !== '') {
        if (field.type === 'number') {
          const num = Number(strVal.replace(/[$,%\s,]/g, ''));
          if (!Number.isFinite(num)) {
            errors.push(`Row ${idx + 1}: Invalid numeric value "${strVal}" for ${field.label}.`);
            rowFailed = true;
            break;
          }
          if (field.minNumber !== undefined && num < field.minNumber) {
            errors.push(`Row ${idx + 1}: ${field.label} cannot be less than ${field.minNumber}.`);
            rowFailed = true;
            break;
          }
          if (field.maxNumber !== undefined && num > field.maxNumber) {
            errors.push(`Row ${idx + 1}: ${field.label} cannot exceed ${field.maxNumber}.`);
            rowFailed = true;
            break;
          }
          mapped[field.key] = num;
        } else if (field.type === 'boolean') {
          const s = strVal.toLowerCase();
          if (!['true', 'false', 'yes', 'no', '1', '0'].includes(s)) {
            errors.push(`Row ${idx + 1}: Invalid boolean value "${strVal}" for ${field.label}.`);
            rowFailed = true;
            break;
          }
          mapped[field.key] = s === 'true' || s === 'yes' || s === '1';
        } else {
          let cleanStr = strVal;
          if (field.isDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanStr)) {
            const parsedDate = new Date(cleanStr);
            if (Number.isNaN(parsedDate.getTime())) {
              errors.push(`Row ${idx + 1}: Invalid date "${strVal}" for ${field.label} (expected YYYY-MM-DD).`);
              rowFailed = true;
              break;
            }
            cleanStr = parsedDate.toISOString().slice(0, 10);
          }
          if (field.allowedValues) {
            const upper = cleanStr.toUpperCase();
            if (!field.allowedValues.includes(upper)) {
              errors.push(
                `Row ${idx + 1}: Invalid ${field.key} "${strVal}". Allowed: ${field.allowedValues.join(', ')}.`,
              );
              rowFailed = true;
              break;
            }
            cleanStr = upper;
          }
          mapped[field.key] = field.maxLen ? cleanStr.slice(0, field.maxLen) : cleanStr;
        }
      }
    }

    if (rowFailed) return;

    // Cross-field consistency checks & Firestore rule defaults
    if (targetDataset === 'expenses' && mapped.isCashPaid === undefined) {
      mapped.isCashPaid = true;
    }
    if (targetDataset === 'sales' && !mapped.paymentStatus) {
      mapped.paymentStatus = 'PAID';
    }
    if (targetDataset === 'invoices' && Number(mapped.paidAmount) > Number(mapped.amount)) {
      errors.push(`Row ${idx + 1}: Paid amount (${mapped.paidAmount}) cannot exceed invoice total (${mapped.amount}).`);
      return;
    }

    const sig = computeRowSignature(targetDataset, mapped);
    if (sig && (existingKeys.has(sig) || seenInFile.has(sig))) {
      duplicates += 1;
      if (duplicatePolicy === 'skip') return;
    }
    if (sig) seenInFile.add(sig);

    valid.push(mapped);
  });

  return { valid, duplicates, errors };
}

/** Neutralize spreadsheet formula injection characters (=, +, -, @, tab, CR) on CSV export. */
export function sanitizeCsvCell(value: string): string {
  const str = String(value ?? '');
  const trimmedStart = str.trimStart();
  const isPureNegativeNumber = /^-\s*[$€£¥₹]?\s*\d[\d,]*(?:\.\d+)?\s*%?$/.test(trimmedStart);
  const dangerousStart = /^[=+@\t\r]/.test(trimmedStart) || (trimmedStart.startsWith('-') && !isPureNegativeNumber);
  const safe = dangerousStart ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}
