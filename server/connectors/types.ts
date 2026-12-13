import type {
  ConnectorAuthType,
  ConnectorCatalogEntry,
  ConnectorMappingRule,
  ConnectorProviderId,
  ConnectorSyncErrorItem,
  ConnectorTargetEntity,
  DataConnector,
} from '../../src/types/nexus.ts';
import type { StoredConnectorSecretPayload } from '../services/secretVault.ts';

export interface ConnectorExecutionContext {
  connector: DataConnector;
  credentials?: StoredConnectorSecretPayload | null;
  mappingRules?: ConnectorMappingRule[];
  existingWorkspaceRecords?: Array<Record<string, unknown>>;
  rawFileText?: string;
  rawFileBase64?: string;
  inlineRecords?: Array<Record<string, unknown>>;
  sinceCursor?: string;
  fetchImpl?: typeof fetch;
}

export interface AdapterAuthResult {
  authenticated: boolean;
  authType: ConnectorAuthType;
  tokenExpired?: boolean;
  message: string;
}

export interface AdapterTestResult {
  ok: boolean;
  status: 'CONNECTED' | 'AUTH_ERROR' | 'ERROR' | 'COMING_SOON' | 'RATE_LIMITED';
  latencyMs: number;
  sampleCount: number;
  detectedHeaders: string[];
  message: string;
}

export interface AdapterFetchResult {
  records: Array<Record<string, unknown>>;
  detectedHeaders: string[];
  nextCursor?: string;
  rateLimited?: boolean;
  authError?: boolean;
  errorMessage?: string;
}

export interface NormalizedRecordAction {
  record: Record<string, unknown>;
  sourceSystemId: string;
  action: 'ADD' | 'UPDATE' | 'SKIP';
  existingDocId?: string;
  changedFields?: string[];
}

export interface NormalizedBatchResult {
  normalized: NormalizedRecordAction[];
  detectedHeaders: string[];
  conflicts: ConnectorSyncErrorItem[];
}

export interface ValidationBatchResult {
  validRecords: NormalizedRecordAction[];
  errors: ConnectorSyncErrorItem[];
  conflicts: ConnectorSyncErrorItem[];
}

export interface SynchronizationResult {
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'AUTH_ERROR' | 'RATE_LIMITED';
  fetchedCount: number;
  addedRecords: Array<Record<string, unknown>>;
  updatedRecords: Array<{ existingDocId: string; patch: Record<string, unknown>; fullRecord: Record<string, unknown> }>;
  skippedCount: number;
  failedCount: number;
  conflictCount: number;
  errorsSample: ConnectorSyncErrorItem[];
  nextCursor?: string;
  errorSummary?: string;
}

export interface StandardConnectorAdapter {
  readonly catalog: ConnectorCatalogEntry;
  authenticate(ctx: ConnectorExecutionContext): Promise<AdapterAuthResult>;
  testConnection(ctx: ConnectorExecutionContext): Promise<AdapterTestResult>;
  fetchRecords(ctx: ConnectorExecutionContext): Promise<AdapterFetchResult>;
  fetchIncrementalRecords(ctx: ConnectorExecutionContext, sinceCursor?: string): Promise<AdapterFetchResult>;
  normalizeRecords(
    rawRecords: Array<Record<string, unknown>>,
    ctx: ConnectorExecutionContext,
  ): Promise<NormalizedBatchResult>;
  validateRecords(
    normalized: NormalizedBatchResult,
    ctx: ConnectorExecutionContext,
  ): Promise<ValidationBatchResult>;
  synchronizeRecords(
    rawRecords: Array<Record<string, unknown>>,
    ctx: ConnectorExecutionContext,
  ): Promise<SynchronizationResult>;
  getSyncStatus(connector: DataConnector): {
    providerId: ConnectorProviderId;
    status: DataConnector['status'];
    lastSyncAt: string | null;
    nextSyncAt: string | null;
    totalImportedCount: number;
    hasStoredSecret: boolean;
    lastError: string | null;
  };
  disconnect(connectorId: string, workspaceId: string): Promise<{
    disconnected: boolean;
    revokedSecret: boolean;
    message: string;
  }>;
}

export type TargetEntityFieldSpec = {
  field: string;
  label: string;
  type: 'STRING' | 'NUMBER' | 'BOOLEAN' | 'DATE';
  required: boolean;
  aliases: string[];
};

export const TARGET_ENTITY_FIELDS: Record<ConnectorTargetEntity, TargetEntityFieldSpec[]> = {
  sales: [
    { field: 'date', label: 'Transaction Date', type: 'DATE', required: true, aliases: ['date', 'order_date', 'sale_date', 'tx_date', 'created_at', 'invoice_date'] },
    { field: 'productName', label: 'Product Name', type: 'STRING', required: true, aliases: ['productname', 'product_name', 'product', 'item_name', 'item', 'sku_name'] },
    { field: 'customerName', label: 'Customer Name', type: 'STRING', required: false, aliases: ['customername', 'customer_name', 'customer', 'client', 'account_name'] },
    { field: 'region', label: 'Region', type: 'STRING', required: false, aliases: ['region', 'territory', 'country', 'market', 'area'] },
    { field: 'quantity', label: 'Quantity', type: 'NUMBER', required: true, aliases: ['quantity', 'qty', 'units', 'units_sold', 'count'] },
    { field: 'netRevenue', label: 'Net Revenue', type: 'NUMBER', required: true, aliases: ['netrevenue', 'net_revenue', 'revenue', 'total', 'total_amount', 'amount', 'sales_amount'] },
    { field: 'cogs', label: 'COGS', type: 'NUMBER', required: true, aliases: ['cogs', 'cost_of_goods', 'total_cost', 'cost'] },
    { field: 'paymentStatus', label: 'Payment Status', type: 'STRING', required: false, aliases: ['paymentstatus', 'payment_status', 'status', 'paid_status'] },
  ],
  expenses: [
    { field: 'date', label: 'Expense Date', type: 'DATE', required: true, aliases: ['date', 'expense_date', 'tx_date', 'posted_at'] },
    { field: 'category', label: 'Category', type: 'STRING', required: true, aliases: ['category', 'expense_category', 'account', 'type'] },
    { field: 'vendor', label: 'Vendor', type: 'STRING', required: false, aliases: ['vendor', 'supplier', 'payee', 'merchant'] },
    { field: 'amount', label: 'Amount', type: 'NUMBER', required: true, aliases: ['amount', 'total', 'expense_amount', 'cost', 'spend'] },
    { field: 'isCashPaid', label: 'Cash Paid', type: 'BOOLEAN', required: true, aliases: ['iscashpaid', 'is_cash_paid', 'cash_paid', 'paid', 'settled'] },
    { field: 'location', label: 'Location', type: 'STRING', required: false, aliases: ['location', 'branch', 'office', 'warehouse'] },
    { field: 'notes', label: 'Notes', type: 'STRING', required: false, aliases: ['notes', 'memo', 'description', 'details'] },
  ],
  products: [
    { field: 'sku', label: 'SKU', type: 'STRING', required: true, aliases: ['sku', 'product_code', 'item_code', 'code', 'part_number'] },
    { field: 'name', label: 'Product Name', type: 'STRING', required: true, aliases: ['name', 'product_name', 'title', 'item_name'] },
    { field: 'category', label: 'Category', type: 'STRING', required: false, aliases: ['category', 'product_category', 'group', 'department'] },
    { field: 'unitPrice', label: 'Selling Price', type: 'NUMBER', required: true, aliases: ['unitprice', 'unit_price', 'item_price', 'selling_price', 'sellingprice', 'price', 'retail_price'] },
    { field: 'unitCost', label: 'Unit Cost', type: 'NUMBER', required: true, aliases: ['unitcost', 'unit_cost', 'cost_per_unit', 'cost', 'purchase_cost'] },
  ],
  customers: [
    { field: 'name', label: 'Customer Name', type: 'STRING', required: true, aliases: ['name', 'customer_name', 'company', 'account_name', 'full_name'] },
    { field: 'email', label: 'Email', type: 'STRING', required: false, aliases: ['email', 'customer_email', 'contact_email'] },
    { field: 'segment', label: 'Segment', type: 'STRING', required: true, aliases: ['segment', 'tier', 'customer_segment', 'type'] },
    { field: 'region', label: 'Region', type: 'STRING', required: true, aliases: ['region', 'country', 'territory', 'city', 'location'] },
    { field: 'feedbackSentiment', label: 'Sentiment', type: 'STRING', required: false, aliases: ['feedbacksentiment', 'sentiment', 'nps_band'] },
  ],
  suppliers: [
    { field: 'name', label: 'Supplier Name', type: 'STRING', required: true, aliases: ['name', 'supplier_name', 'vendor_name', 'company'] },
    { field: 'category', label: 'Category', type: 'STRING', required: false, aliases: ['category', 'supply_category', 'material_type'] },
    { field: 'avgLeadTimeDays', label: 'Avg Lead Time (Days)', type: 'NUMBER', required: true, aliases: ['avgleadtimedays', 'avg_lead_time_days', 'lead_time_days', 'lead_time'] },
    { field: 'onTimeRate', label: 'On-Time Rate (0-1)', type: 'NUMBER', required: true, aliases: ['ontimerate', 'on_time_rate', 'otd_rate', 'reliability'] },
    { field: 'missedDeliveries', label: 'Missed Deliveries', type: 'NUMBER', required: false, aliases: ['misseddeliveries', 'missed_deliveries', 'late_count'] },
    { field: 'region', label: 'Region', type: 'STRING', required: false, aliases: ['region', 'country', 'origin'] },
  ],
  inventory: [
    { field: 'sku', label: 'SKU', type: 'STRING', required: true, aliases: ['sku', 'item_sku', 'product_code', 'code'] },
    { field: 'productName', label: 'Product Name', type: 'STRING', required: true, aliases: ['productname', 'product_name', 'item_name', 'name'] },
    { field: 'warehouse', label: 'Warehouse', type: 'STRING', required: true, aliases: ['warehouse', 'location', 'facility', 'depot'] },
    { field: 'quantityOnHand', label: 'Quantity On Hand', type: 'NUMBER', required: true, aliases: ['quantityonhand', 'quantity_on_hand', 'qty_on_hand', 'stock', 'on_hand', 'quantity'] },
    { field: 'reorderThreshold', label: 'Reorder Threshold', type: 'NUMBER', required: true, aliases: ['reorderthreshold', 'reorder_threshold', 'reorder_point', 'min_stock'] },
    { field: 'unitCost', label: 'Unit Cost', type: 'NUMBER', required: true, aliases: ['unitcost', 'unit_cost', 'cost', 'valuation_cost'] },
    { field: 'daysInStock', label: 'Days In Stock', type: 'NUMBER', required: false, aliases: ['daysinstock', 'days_in_stock', 'age_days'] },
  ],
  invoices: [
    { field: 'invoiceNumber', label: 'Invoice Number', type: 'STRING', required: true, aliases: ['invoicenumber', 'invoice_number', 'inv_no', 'number', 'doc_number'] },
    { field: 'type', label: 'Invoice Type', type: 'STRING', required: true, aliases: ['type', 'invoice_type', 'direction'] },
    { field: 'counterparty', label: 'Counterparty', type: 'STRING', required: true, aliases: ['counterparty', 'customer', 'vendor', 'client', 'party'] },
    { field: 'issueDate', label: 'Issue Date', type: 'DATE', required: false, aliases: ['issuedate', 'issue_date', 'date'] },
    { field: 'dueDate', label: 'Due Date', type: 'DATE', required: true, aliases: ['duedate', 'due_date', 'maturity_date'] },
    { field: 'amount', label: 'Amount', type: 'NUMBER', required: true, aliases: ['amount', 'total_amount', 'invoice_amount', 'total'] },
    { field: 'paidAmount', label: 'Paid Amount', type: 'NUMBER', required: true, aliases: ['paidamount', 'paid_amount', 'amount_paid', 'settled_amount'] },
    { field: 'status', label: 'Status', type: 'STRING', required: true, aliases: ['status', 'invoice_status', 'payment_status'] },
  ],
  operationsTasks: [
    { field: 'processName', label: 'Process Name', type: 'STRING', required: true, aliases: ['processname', 'process_name', 'task_name', 'title', 'workflow'] },
    { field: 'department', label: 'Department', type: 'STRING', required: true, aliases: ['department', 'team', 'unit'] },
    { field: 'assignee', label: 'Assignee', type: 'STRING', required: false, aliases: ['assignee', 'owner', 'operator'] },
    { field: 'dueDate', label: 'Due Date', type: 'DATE', required: false, aliases: ['duedate', 'due_date', 'deadline'] },
    { field: 'cycleTimeHours', label: 'Cycle Time (Hours)', type: 'NUMBER', required: false, aliases: ['cycletimehours', 'cycle_time_hours', 'duration_hours'] },
    { field: 'costImpact', label: 'Cost Impact', type: 'NUMBER', required: false, aliases: ['costimpact', 'cost_impact', 'cost'] },
    { field: 'failureCount', label: 'Failure Count', type: 'NUMBER', required: false, aliases: ['failurecount', 'failure_count', 'failures'] },
    { field: 'isRepetitive', label: 'Repetitive', type: 'BOOLEAN', required: false, aliases: ['isrepetitive', 'is_repetitive', 'recurring'] },
    { field: 'status', label: 'Status', type: 'STRING', required: true, aliases: ['status', 'task_status', 'state'] },
  ],
};
