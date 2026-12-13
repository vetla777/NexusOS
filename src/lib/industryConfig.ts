import type { IndustryType } from '../types/nexus';

export interface IndustryKpiFocus {
  primaryLabel: string;
  keyMetrics: string[];
  recommendedDatasets: string[];
  marginBenchmarkNote: string;
}

export const INDUSTRY_CONFIG: Record<IndustryType, IndustryKpiFocus> = {
  Retail: {
    primaryLabel: 'Store & Merchandising Performance',
    keyMetrics: ['Total Revenue', 'Gross Margin %', 'Inventory Turnover', 'Repeat Customer Rate'],
    recommendedDatasets: ['Sales', 'Inventory', 'Products', 'Customers'],
    marginBenchmarkNote: 'Retail focus: SKU stockouts, markdown impact, and store-level basket repeat rates.',
  },
  'E-commerce': {
    primaryLabel: 'Digital Commerce & Fulfillment',
    keyMetrics: ['Total Revenue', 'Discounts & Returns', 'Customer Retention', 'Inventory Cover'],
    recommendedDatasets: ['Sales', 'Customers', 'Inventory', 'Expenses'],
    marginBenchmarkNote: 'E-commerce focus: return deductions, marketing spend ratio, and repeat purchase cadence.',
  },
  Manufacturing: {
    primaryLabel: 'Production Cost & Supply Continuity',
    keyMetrics: ['Gross Profit', 'Total Inventory Value', 'Operating Profit', 'Supplier On-Time Rate'],
    recommendedDatasets: ['Sales', 'Inventory', 'Suppliers', 'Purchase Orders', 'Expenses'],
    marginBenchmarkNote: 'Manufacturing focus: raw material COGS, supplier lead-time risk, and factory overhead.',
  },
  Healthcare: {
    primaryLabel: 'Service Margin & Supply Readiness',
    keyMetrics: ['Total Revenue', 'Operating Expenses', 'Receivables', 'Inventory Readiness'],
    recommendedDatasets: ['Invoices', 'Expenses', 'Inventory', 'Operations Tasks'],
    marginBenchmarkNote: 'Healthcare focus: reimbursement receivables, staffing cost share, and critical stock thresholds.',
  },
  Logistics: {
    primaryLabel: 'Fleet Utilization & Delivery SLAs',
    keyMetrics: ['Operating Profit', 'On-Time Delivery Rate', 'Operating Expenses', 'Receivables'],
    recommendedDatasets: ['Operations Tasks', 'Suppliers', 'Expenses', 'Invoices'],
    marginBenchmarkNote: 'Logistics focus: cycle-time bottlenecks, fuel/carrier opex, and SLA adherence.',
  },
  'Professional services': {
    primaryLabel: 'Utilization, Receivables & Operating Margin',
    keyMetrics: ['Total Revenue', 'Operating Profit', 'Employee Expense Share', 'Overdue Receivables'],
    recommendedDatasets: ['Invoices', 'Expenses', 'Customers', 'Operations Tasks'],
    marginBenchmarkNote: 'Services focus: payroll-to-revenue ratio, invoice collection aging, and client retention.',
  },
  Wholesale: {
    primaryLabel: 'Volume Margin, Working Capital & Turns',
    keyMetrics: ['Total Revenue', 'Gross Margin %', 'Working Capital', 'Inventory Turnover'],
    recommendedDatasets: ['Sales', 'Inventory', 'Invoices', 'Suppliers'],
    marginBenchmarkNote: 'Wholesale focus: bulk discount impact, receivable/payable timing, and warehouse stock turns.',
  },
  Hospitality: {
    primaryLabel: 'Occupancy Revenue & Perishable Cost Control',
    keyMetrics: ['Total Revenue', 'Gross Margin %', 'Operating Expenses', 'Repeat Guests'],
    recommendedDatasets: ['Sales', 'Expenses', 'Inventory', 'Customers'],
    marginBenchmarkNote: 'Hospitality focus: labor & overhead ratios, perishable inventory aging, and repeat guests.',
  },
  Other: {
    primaryLabel: 'Core Financial & Operational Health',
    keyMetrics: ['Total Revenue', 'Gross Profit', 'Operating Profit', 'Cash Balance'],
    recommendedDatasets: ['Sales', 'Expenses', 'Invoices', 'Inventory'],
    marginBenchmarkNote: 'General business focus: revenue, margins, operating expenses, and working capital.',
  },
};

export function formatCurrency(amount: number | null | undefined, currency = 'USD'): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: Math.abs(amount) >= 1000 ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  }
}

export function formatPct(val: number): string {
  return `${val.toFixed(1)}%`;
}
