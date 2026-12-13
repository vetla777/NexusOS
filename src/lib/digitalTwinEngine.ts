import type { WorkspaceDataset } from '../types/nexus.ts';

export type TwinEntityType =
  | 'Supplier'
  | 'PurchaseOrder'
  | 'Inventory'
  | 'Product'
  | 'Sale'
  | 'Customer'
  | 'Expense'
  | 'Location'
  | 'Process'
  | 'Employee';

export type LinkBasis = 'STRUCTURAL_RECORD' | 'OBSERVED_METRIC' | 'CORRELATION_HYPOTHESIS';

export interface TwinSourceRecordRef {
  collection: string;
  recordId: string;
  label: string;
  date?: string;
  amountOrQty?: string;
}

export interface TwinEntityHistoryEntry {
  date: string;
  event: string;
  category: 'REVENUE' | 'EXPENSE' | 'INVENTORY' | 'SUPPLY_CHAIN' | 'PROCESS' | 'GOVERNANCE';
  impact: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
}

export interface TwinNode {
  id: string;
  label: string;
  type: TwinEntityType;
  tier: number;
  x: number;
  y: number;
  riskStatus: 'HEALTHY' | 'WATCH' | 'CRITICAL';
  riskReason?: string;
  metrics: Array<{ label: string; value: string }>;
  numericExposure: number;
  sourceRecords: TwinSourceRecordRef[];
  historicalChanges: TwinEntityHistoryEntry[];
}

export interface TwinEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceLabel: string;
  targetLabel: string;
  sourceType: TwinEntityType;
  targetType: TwinEntityType;
  relationshipType: string;
  linkBasis: LinkBasis;
  isProvenCausal: boolean;
  evidence: string;
  sourceRef: string;
  strength: number;
  firstSeenDate?: string;
  lastSeenDate?: string;
}

export interface DependencyPath {
  nodeIds: string[];
  nodeLabels: string[];
  nodeTypes: TwinEntityType[];
  edgeLabels: string[];
  containsCorrelationHypothesis: boolean;
}

export interface DependencyImpactAnalysis {
  focusNode: TwinNode;
  upstreamNodes: TwinNode[];
  downstreamNodes: TwinNode[];
  upstreamChains: DependencyPath[];
  downstreamChains: DependencyPath[];
  affectedSummary: {
    affectedEntitiesCount: number;
    affectedCustomersCount: number;
    affectedProductsCount: number;
    affectedInventoryCount: number;
    affectedProcessesCount: number;
    exposedMonthlyOrTotalRevenue: number;
    containsCorrelationLinks: boolean;
  };
}

export interface TemporalStateSnapshot {
  periodLabel: string;
  revenue: number;
  expenses: number;
  operatingProfit: number;
  unitsSold: number;
  activeProductsCount: number;
  activeCustomersCount: number;
  activeDependenciesCount: number;
}

export interface TemporalDependencyDiffItem {
  key: string;
  sourceLabel: string;
  targetLabel: string;
  relationshipType: string;
  detail: string;
}

export interface TemporalEvent {
  id: string;
  date: string;
  title: string;
  detail: string;
  category: 'REVENUE' | 'EXPENSE' | 'INVENTORY' | 'SUPPLY_CHAIN' | 'PROCESS' | 'GOVERNANCE';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  relatedNodeIds: string[];
  sourceRef: string;
}

export interface TemporalIntelligenceReport {
  insufficientHistory: boolean;
  periodsAvailable: string[];
  previousState: TemporalStateSnapshot | null;
  currentState: TemporalStateSnapshot | null;
  majorChanges: Array<{
    title: string;
    detail: string;
    direction: 'UP' | 'DOWN' | 'ALERT';
  }>;
  newDependencies: TemporalDependencyDiffItem[];
  removedDependencies: TemporalDependencyDiffItem[];
  timelineEvents: TemporalEvent[];
}

export interface BusinessDigitalTwinGraph {
  workspaceId: string;
  currency: string;
  nodes: TwinNode[];
  edges: TwinEdge[];
  entityTypeCounts: Record<TwinEntityType, number>;
  summary: {
    totalNodes: number;
    totalEdges: number;
    structuralEdges: number;
    correlationEdges: number;
    criticalNodesCount: number;
    watchNodesCount: number;
  };
  temporal: TemporalIntelligenceReport;
}

export interface TwinDeterministicQueryResult {
  matchedNodeIds: string[];
  matchedEdgeIds: string[];
  directFacts: string[];
  dependencyChains: string[];
  correlationsAndCaveats: string[];
  supportingReferences: Array<{ type: string; id: string; summary: string }>;
  suggestedActionHint: string;
}

const ALL_ENTITY_TYPES: TwinEntityType[] = [
  'Supplier',
  'PurchaseOrder',
  'Inventory',
  'Product',
  'Sale',
  'Customer',
  'Expense',
  'Location',
  'Process',
  'Employee',
];

const TIER_MAP: Record<TwinEntityType, number> = {
  Supplier: 0,
  Location: 0,
  Employee: 0,
  PurchaseOrder: 1,
  Process: 1,
  Inventory: 2,
  Expense: 2,
  Product: 3,
  Sale: 4,
  Customer: 5,
};

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function fmtMoney(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${currency} ${round2(n).toLocaleString()}`;
  }
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

function inferEntityType(raw: string): TwinEntityType {
  const norm = raw.trim().toLowerCase();
  if (norm.includes('suppl')) return 'Supplier';
  if (norm.includes('purchase') || norm === 'po') return 'PurchaseOrder';
  if (norm.includes('invent')) return 'Inventory';
  if (norm.includes('prod')) return 'Product';
  if (norm.includes('sale') || norm.includes('revenue')) return 'Sale';
  if (norm.includes('cust')) return 'Customer';
  if (norm.includes('expens') || norm.includes('cost') || norm.includes('freight')) return 'Expense';
  if (norm.includes('locat') || norm.includes('wareh') || norm.includes('plant')) return 'Location';
  if (norm.includes('proc') || norm.includes('ops') || norm.includes('task')) return 'Process';
  if (norm.includes('emp') || norm.includes('staff') || norm.includes('assign')) return 'Employee';
  return 'Process';
}

export function buildBusinessDigitalTwin(dataset: WorkspaceDataset): BusinessDigitalTwinGraph {
  const currency = dataset.profile?.currency || 'USD';
  const workspaceId = dataset.profile?.workspaceId || '';

  const nodesMap = new Map<string, TwinNode>();
  const edgesMap = new Map<string, TwinEdge>();

  const ensureNode = (
    id: string,
    label: string,
    type: TwinEntityType,
  ): TwinNode => {
    const existing = nodesMap.get(id);
    if (existing) return existing;
    const node: TwinNode = {
      id,
      label,
      type,
      tier: TIER_MAP[type],
      x: 0,
      y: 0,
      riskStatus: 'HEALTHY',
      metrics: [],
      numericExposure: 0,
      sourceRecords: [],
      historicalChanges: [],
    };
    nodesMap.set(id, node);
    return node;
  };

  const addEdge = (edge: TwinEdge) => {
    const key = `${edge.sourceId}__${edge.relationshipType}__${edge.targetId}`;
    if (!edgesMap.has(key)) {
      edgesMap.set(key, edge);
    }
  };

  const findNodeByLabelOrId = (
    type: TwinEntityType,
    idHint?: string,
    labelHint?: string,
  ): TwinNode | undefined => {
    if (idHint) {
      const prefixed = `${type}:${idHint}`;
      if (nodesMap.has(prefixed)) return nodesMap.get(prefixed);
      for (const n of nodesMap.values()) {
        if (n.type === type && n.sourceRecords.some((r) => r.recordId === idHint)) return n;
      }
    }
    if (labelHint) {
      const targetNorm = normalizeKey(labelHint);
      for (const n of nodesMap.values()) {
        if (
          normalizeKey(n.label) === targetNorm ||
          (n.type === type &&
            (n.label.toLowerCase().includes(labelHint.toLowerCase()) ||
              labelHint.toLowerCase().includes(n.label.toLowerCase())))
        ) {
          return n;
        }
      }
    }
    return undefined;
  };

  // 1. Suppliers
  for (const sup of dataset.suppliers || []) {
    const nodeId = `Supplier:${sup.id}`;
    const node = ensureNode(nodeId, sup.name, 'Supplier');
    const missed = Number(sup.missedDeliveries) || 0;
    node.riskStatus =
      sup.onTimeRate < 80 || missed >= 3 ? 'CRITICAL' : sup.onTimeRate < 92 || missed >= 1 ? 'WATCH' : 'HEALTHY';
    if (node.riskStatus !== 'HEALTHY') {
      node.riskReason = `${sup.onTimeRate}% on-time rate, ${missed} missed deliveries`;
    }
    node.metrics.push(
      { label: 'On-Time Rate', value: `${sup.onTimeRate}%` },
      { label: 'Avg Lead Time', value: `${sup.avgLeadTimeDays}d` },
      { label: 'Missed Deliveries', value: String(missed) },
    );
    if (sup.category) node.metrics.push({ label: 'Category', value: sup.category });
    node.sourceRecords.push({
      collection: 'suppliers',
      recordId: sup.id,
      label: sup.name,
      amountOrQty: `${sup.onTimeRate}% on-time`,
    });
  }

  // 2. Locations (profile operationalLocations + inventory warehouses + expense locations)
  const locationNames = new Set<string>(dataset.profile?.operationalLocations || []);
  for (const inv of dataset.inventory || []) {
    if (inv.warehouse) locationNames.add(inv.warehouse);
  }
  for (const exp of dataset.expenses || []) {
    if (exp.location) locationNames.add(exp.location);
  }
  for (const locName of locationNames) {
    const locId = `Location:${normalizeKey(locName)}`;
    const node = ensureNode(locId, locName, 'Location');
    node.sourceRecords.push({
      collection: 'locations',
      recordId: locId,
      label: locName,
    });
  }

  // 3. Products
  for (const prod of dataset.products || []) {
    const nodeId = `Product:${prod.id}`;
    const node = ensureNode(nodeId, prod.name, 'Product');
    const marginPct =
      prod.unitPrice > 0 ? round2(((prod.unitPrice - prod.unitCost) / prod.unitPrice) * 100) : 0;
    node.metrics.push(
      { label: 'SKU', value: prod.sku },
      { label: 'Unit Price', value: fmtMoney(prod.unitPrice, currency) },
      { label: 'Unit Margin', value: `${marginPct}%` },
    );
    node.sourceRecords.push({
      collection: 'products',
      recordId: prod.id,
      label: `${prod.sku} — ${prod.name}`,
      amountOrQty: fmtMoney(prod.unitPrice, currency),
    });

    // Link Supplier -> Product if supplierId present
    if (prod.supplierId) {
      const supNode = findNodeByLabelOrId('Supplier', prod.supplierId);
      if (supNode) {
        addEdge({
          id: `edge_${supNode.id}_${node.id}`,
          sourceId: supNode.id,
          targetId: node.id,
          sourceLabel: supNode.label,
          targetLabel: node.label,
          sourceType: 'Supplier',
          targetType: 'Product',
          relationshipType: 'SUPPLIES_COMPONENTS_FOR',
          linkBasis: 'STRUCTURAL_RECORD',
          isProvenCausal: true,
          evidence: `Product ${prod.sku} references supplierId ${prod.supplierId} (${supNode.label}).`,
          sourceRef: `products/${prod.id}`,
          strength: 0.85,
        });
      }
    }
  }

  // 4. Inventory + Movements + Location -> Inventory + Inventory -> Product
  for (const inv of dataset.inventory || []) {
    const nodeId = `Inventory:${inv.id}`;
    const label = `${inv.sku} Stock (${inv.warehouse})`;
    const node = ensureNode(nodeId, label, 'Inventory');
    const invVal = round2((inv.quantityOnHand || 0) * (inv.unitCost || 0));
    node.numericExposure = invVal;
    const isLow = inv.quantityOnHand <= inv.reorderThreshold;
    const isSlow = (inv.daysInStock || 0) >= 75 && inv.quantityOnHand > inv.reorderThreshold * 2;
    node.riskStatus = inv.quantityOnHand <= inv.reorderThreshold * 0.5
      ? 'CRITICAL'
      : isLow || isSlow
        ? 'WATCH'
        : 'HEALTHY';
    if (isLow) {
      node.riskReason = `${inv.quantityOnHand} units on hand <= ${inv.reorderThreshold} threshold`;
    } else if (isSlow) {
      node.riskReason = `Slow-moving stock (${inv.daysInStock} days in stock)`;
    }
    node.metrics.push(
      { label: 'On Hand', value: `${inv.quantityOnHand} units` },
      { label: 'Reorder Threshold', value: `${inv.reorderThreshold} units` },
      { label: 'Stock Value', value: fmtMoney(invVal, currency) },
    );
    node.sourceRecords.push({
      collection: 'inventory',
      recordId: inv.id,
      label: `${inv.sku} @ ${inv.warehouse}`,
      amountOrQty: `${inv.quantityOnHand} units`,
    });

    for (const mov of (dataset.inventoryMovements || []).filter(
      (m) => m.sku === inv.sku || (m.productId && m.productId === inv.productId),
    )) {
      node.historicalChanges.push({
        date: mov.date,
        event: `${mov.type} ${mov.quantity} units (${mov.reference || 'Stock movement'})`,
        category: 'INVENTORY',
        impact: mov.type === 'INBOUND' ? 'POSITIVE' : 'NEUTRAL',
      });
    }

    // Location -> Inventory
    if (inv.warehouse) {
      const locNode = ensureNode(`Location:${normalizeKey(inv.warehouse)}`, inv.warehouse, 'Location');
      addEdge({
        id: `edge_${locNode.id}_${node.id}`,
        sourceId: locNode.id,
        targetId: node.id,
        sourceLabel: locNode.label,
        targetLabel: node.label,
        sourceType: 'Location',
        targetType: 'Inventory',
        relationshipType: 'HOSTS_INVENTORY',
        linkBasis: 'STRUCTURAL_RECORD',
        isProvenCausal: true,
        evidence: `Inventory item ${inv.sku} is warehoused at ${inv.warehouse}.`,
        sourceRef: `inventory/${inv.id}`,
        strength: 0.78,
      });
    }

    // Inventory -> Product
    const prodNode =
      findNodeByLabelOrId('Product', inv.productId, inv.productName) ||
      ensureNode(`Product:${normalizeKey(inv.productName)}`, inv.productName, 'Product');
    addEdge({
      id: `edge_${node.id}_${prodNode.id}`,
      sourceId: node.id,
      targetId: prodNode.id,
      sourceLabel: node.label,
      targetLabel: prodNode.label,
      sourceType: 'Inventory',
      targetType: 'Product',
      relationshipType: isLow ? 'CONSTRAINS_AVAILABILITY' : 'SUPPLIES_STOCK_FOR',
      linkBasis: 'STRUCTURAL_RECORD',
      isProvenCausal: true,
      evidence: isLow
        ? `Stock at ${inv.quantityOnHand} units vs ${inv.reorderThreshold} threshold directly constrains fulfillment for ${prodNode.label}.`
        : `${inv.quantityOnHand} units available in ${inv.warehouse} to fulfill ${prodNode.label}.`,
      sourceRef: `inventory/${inv.id}`,
      strength: isLow ? 0.92 : 0.75,
    });
  }

  // 5. Purchase Orders (Supplier -> PO -> Inventory)
  for (const po of dataset.purchaseOrders || []) {
    const nodeId = `PurchaseOrder:${po.id}`;
    const label = `${po.poNumber} (${po.sku})`;
    const node = ensureNode(nodeId, label, 'PurchaseOrder');
    node.numericExposure = po.totalCost || 0;
    node.riskStatus = po.status === 'DELAYED' ? 'CRITICAL' : po.status === 'IN_TRANSIT' ? 'WATCH' : 'HEALTHY';
    if (po.status === 'DELAYED') {
      node.riskReason = `Status DELAYED (expected ${po.expectedDate || 'N/A'})`;
    }
    node.metrics.push(
      { label: 'Status', value: po.status },
      { label: 'Quantity', value: `${po.quantity} units` },
      { label: 'Order Cost', value: fmtMoney(po.totalCost, currency) },
    );
    if (po.expectedDate) node.metrics.push({ label: 'Expected', value: po.expectedDate });
    node.sourceRecords.push({
      collection: 'purchaseOrders',
      recordId: po.id,
      label: po.poNumber,
      date: po.orderDate || po.expectedDate,
      amountOrQty: fmtMoney(po.totalCost, currency),
    });
    if (po.orderDate) {
      node.historicalChanges.push({
        date: po.orderDate,
        event: `${po.poNumber} ordered (${po.quantity} units of ${po.sku}) — status: ${po.status}`,
        category: 'SUPPLY_CHAIN',
        impact: po.status === 'DELAYED' ? 'NEGATIVE' : 'NEUTRAL',
      });
    }

    const supNode =
      findNodeByLabelOrId('Supplier', po.supplierId, po.supplierName) ||
      ensureNode(`Supplier:${normalizeKey(po.supplierName)}`, po.supplierName, 'Supplier');
    addEdge({
      id: `edge_${supNode.id}_${node.id}`,
      sourceId: supNode.id,
      targetId: node.id,
      sourceLabel: supNode.label,
      targetLabel: node.label,
      sourceType: 'Supplier',
      targetType: 'PurchaseOrder',
      relationshipType: po.status === 'DELAYED' ? 'DELAYED_ORDER_FROM' : 'FULFILLS_PO',
      linkBasis: 'STRUCTURAL_RECORD',
      isProvenCausal: true,
      evidence: `${po.poNumber} for ${po.quantity} units of ${po.sku} is placed with ${supNode.label} (${po.status}).`,
      sourceRef: `purchaseOrders/${po.id}`,
      strength: po.status === 'DELAYED' ? 0.95 : 0.72,
      firstSeenDate: po.orderDate,
      lastSeenDate: po.expectedDate || po.orderDate,
    });

    // PO -> Inventory matching SKU
    const invNodes = Array.from(nodesMap.values()).filter(
      (n) => n.type === 'Inventory' && n.label.toLowerCase().includes(po.sku.toLowerCase()),
    );
    for (const invNode of invNodes) {
      addEdge({
        id: `edge_${node.id}_${invNode.id}`,
        sourceId: node.id,
        targetId: invNode.id,
        sourceLabel: node.label,
        targetLabel: invNode.label,
        sourceType: 'PurchaseOrder',
        targetType: 'Inventory',
        relationshipType: po.status === 'DELAYED' ? 'BLOCKS_REPLENISHMENT' : 'REPLENISHES_STOCK',
        linkBasis: 'STRUCTURAL_RECORD',
        isProvenCausal: true,
        evidence: `${po.poNumber} (${po.quantity} units, ${po.status}) replenishes ${invNode.label}.`,
        sourceRef: `purchaseOrders/${po.id}`,
        strength: po.status === 'DELAYED' ? 0.94 : 0.76,
        firstSeenDate: po.orderDate,
        lastSeenDate: po.expectedDate || po.orderDate,
      });
    }
  }

  // 6. Customers
  for (const cust of dataset.customers || []) {
    const nodeId = `Customer:${cust.id}`;
    const node = ensureNode(nodeId, cust.name, 'Customer');
    const isNeg = cust.feedbackSentiment === 'Negative';
    node.riskStatus = isNeg ? 'CRITICAL' : cust.feedbackSentiment === 'Neutral' ? 'WATCH' : 'HEALTHY';
    if (isNeg) {
      node.riskReason = cust.feedbackNote || 'Negative customer feedback recorded';
    }
    node.metrics.push(
      { label: 'Segment', value: cust.segment },
      { label: 'Region', value: cust.region },
    );
    if (cust.feedbackSentiment) {
      node.metrics.push({ label: 'Sentiment', value: cust.feedbackSentiment });
    }
    node.sourceRecords.push({
      collection: 'customers',
      recordId: cust.id,
      label: cust.name,
    });
  }

  // 7. Sales Streams (Product -> Sale -> Customer) aggregated cleanly per Product so graph stays readable while preserving every source Sale record
  const salesByProdKey = new Map<string, typeof dataset.sales>();
  for (const s of dataset.sales || []) {
    const prodNode = findNodeByLabelOrId('Product', s.productId, s.productName) ||
      ensureNode(`Product:${normalizeKey(s.productName)}`, s.productName, 'Product');
    const arr = salesByProdKey.get(prodNode.id) || [];
    arr.push(s);
    salesByProdKey.set(prodNode.id, arr);
  }

  for (const [prodNodeId, saleRows] of salesByProdKey.entries()) {
    const prodNode = nodesMap.get(prodNodeId)!;
    const totalRev = saleRows.reduce((a, b) => a + (Number(b.netRevenue) || 0), 0);
    const totalUnits = saleRows.reduce((a, b) => a + (Number(b.quantity) || 0), 0);
    const totalReturns = saleRows.reduce((a, b) => a + (Number(b.returns) || 0), 0);
    const sortedDates = saleRows.map((s) => s.date).filter(Boolean).sort();
    const saleNodeId = `Sale:${normalizeKey(prodNode.label)}_sales`;
    const saleNode = ensureNode(saleNodeId, `${prodNode.label.slice(0, 22)} Sales`, 'Sale');
    saleNode.numericExposure = round2(totalRev);
    saleNode.riskStatus = totalReturns > 1000 ? 'WATCH' : 'HEALTHY';
    if (totalReturns > 1000) {
      saleNode.riskReason = `${fmtMoney(totalReturns, currency)} returns recorded`;
    }
    saleNode.metrics.push(
      { label: 'Orders', value: String(saleRows.length) },
      { label: 'Units Sold', value: String(totalUnits) },
      { label: 'Net Revenue', value: fmtMoney(totalRev, currency) },
    );
    for (const s of saleRows) {
      saleNode.sourceRecords.push({
        collection: 'sales',
        recordId: s.id,
        label: `${s.date} · ${s.customerName || 'Direct'} (${s.quantity}u)`,
        date: s.date,
        amountOrQty: fmtMoney(s.netRevenue, currency),
      });
      saleNode.historicalChanges.push({
        date: s.date,
        event: `Sold ${s.quantity} units (${fmtMoney(s.netRevenue, currency)}) to ${s.customerName || 'Customer'}`,
        category: 'REVENUE',
        impact: (s.returns || 0) > 0 ? 'NEGATIVE' : 'POSITIVE',
      });
      prodNode.historicalChanges.push({
        date: s.date,
        event: `${s.quantity} units sold (${fmtMoney(s.netRevenue, currency)})`,
        category: 'REVENUE',
        impact: 'POSITIVE',
      });
    }

    prodNode.numericExposure = round2(totalRev);
    prodNode.metrics.push({ label: 'Total Revenue', value: fmtMoney(totalRev, currency) });

    addEdge({
      id: `edge_${prodNode.id}_${saleNode.id}`,
      sourceId: prodNode.id,
      targetId: saleNode.id,
      sourceLabel: prodNode.label,
      targetLabel: saleNode.label,
      sourceType: 'Product',
      targetType: 'Sale',
      relationshipType: 'GENERATES_REVENUE',
      linkBasis: 'STRUCTURAL_RECORD',
      isProvenCausal: true,
      evidence: `${saleRows.length} recorded sales transactions totaling ${totalUnits} units and ${fmtMoney(totalRev, currency)}.`,
      sourceRef: `sales (${saleRows.length} rows)`,
      strength: 0.9,
      firstSeenDate: sortedDates[0],
      lastSeenDate: sortedDates[sortedDates.length - 1],
    });

    // Sale -> Customer links grouped by customer
    const custMap = new Map<string, typeof saleRows>();
    for (const s of saleRows) {
      if (!s.customerName && !s.customerId) continue;
      const cNode =
        findNodeByLabelOrId('Customer', s.customerId, s.customerName) ||
        ensureNode(`Customer:${normalizeKey(s.customerName || s.customerId!)}`, s.customerName || s.customerId!, 'Customer');
      const list = custMap.get(cNode.id) || [];
      list.push(s);
      custMap.set(cNode.id, list);
    }

    for (const [custId, cSales] of custMap.entries()) {
      const custNode = nodesMap.get(custId)!;
      const cSpend = round2(cSales.reduce((a, b) => a + (Number(b.netRevenue) || 0), 0));
      const cUnits = cSales.reduce((a, b) => a + (Number(b.quantity) || 0), 0);
      const cDates = cSales.map((x) => x.date).filter(Boolean).sort();
      custNode.numericExposure = round2(custNode.numericExposure + cSpend);

      addEdge({
        id: `edge_${saleNode.id}_${custNode.id}`,
        sourceId: saleNode.id,
        targetId: custNode.id,
        sourceLabel: saleNode.label,
        targetLabel: custNode.label,
        sourceType: 'Sale',
        targetType: 'Customer',
        relationshipType: 'PURCHASED_BY',
        linkBasis: 'STRUCTURAL_RECORD',
        isProvenCausal: true,
        evidence: `${custNode.label} purchased ${cUnits} units across ${cSales.length} order(s) totaling ${fmtMoney(cSpend, currency)}.`,
        sourceRef: cSales.map((x) => x.id).join(', '),
        strength: Math.min(0.95, 0.5 + cSales.length * 0.12),
        firstSeenDate: cDates[0],
        lastSeenDate: cDates[cDates.length - 1],
      });

      for (const s of cSales) {
        custNode.historicalChanges.push({
          date: s.date,
          event: `Purchased ${s.quantity}x ${s.productName} (${fmtMoney(s.netRevenue, currency)})`,
          category: 'REVENUE',
          impact: 'POSITIVE',
        });
      }
    }
  }

  // Enrich Customer metrics with accumulated revenue
  for (const n of nodesMap.values()) {
    if (n.type === 'Customer' && n.numericExposure > 0) {
      n.metrics.push({ label: 'Recorded Spend', value: fmtMoney(n.numericExposure, currency) });
    }
  }

  // 8. Expenses grouped by Category (Location -> Expense)
  const expByCat = new Map<string, typeof dataset.expenses>();
  for (const exp of dataset.expenses || []) {
    const cat = exp.category || 'Uncategorized';
    const arr = expByCat.get(cat) || [];
    arr.push(exp);
    expByCat.set(cat, arr);
  }
  for (const [cat, rows] of expByCat.entries()) {
    const expId = `Expense:${normalizeKey(cat)}`;
    const node = ensureNode(expId, cat, 'Expense');
    const totalAmt = round2(rows.reduce((a, b) => a + (Number(b.amount) || 0), 0));
    node.numericExposure = totalAmt;
    const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
    const latestAmt = sorted[sorted.length - 1]?.amount || 0;
    const avgAmt = rows.length > 0 ? totalAmt / rows.length : 0;
    if (rows.length >= 2 && latestAmt > avgAmt * 1.4) {
      node.riskStatus = 'WATCH';
      node.riskReason = `Latest entry (${fmtMoney(latestAmt, currency)}) is >40% above category average`;
    }
    node.metrics.push(
      { label: 'Total Spend', value: fmtMoney(totalAmt, currency) },
      { label: 'Entries', value: String(rows.length) },
    );
    for (const r of rows) {
      node.sourceRecords.push({
        collection: 'expenses',
        recordId: r.id,
        label: `${r.date} · ${r.vendor || r.category}`,
        date: r.date,
        amountOrQty: fmtMoney(r.amount, currency),
      });
      node.historicalChanges.push({
        date: r.date,
        event: `${fmtMoney(r.amount, currency)} (${r.vendor || r.category})${r.notes ? ` — ${r.notes}` : ''}`,
        category: 'EXPENSE',
        impact: rows.length >= 2 && r.amount > avgAmt * 1.35 ? 'NEGATIVE' : 'NEUTRAL',
      });

      if (r.location) {
        const locNode = ensureNode(`Location:${normalizeKey(r.location)}`, r.location, 'Location');
        locNode.numericExposure = round2(locNode.numericExposure + r.amount);
        addEdge({
          id: `edge_${locNode.id}_${node.id}`,
          sourceId: locNode.id,
          targetId: node.id,
          sourceLabel: locNode.label,
          targetLabel: node.label,
          sourceType: 'Location',
          targetType: 'Expense',
          relationshipType: 'INCURS_COST',
          linkBasis: 'STRUCTURAL_RECORD',
          isProvenCausal: true,
          evidence: `Expense category "${cat}" includes records assigned to location ${r.location}.`,
          sourceRef: `expenses (${r.location})`,
          strength: 0.74,
          firstSeenDate: sorted[0]?.date,
          lastSeenDate: sorted[sorted.length - 1]?.date,
        });
      }
    }
  }

  // 9. Operational Processes & Employees (Employee -> Process, Process -> Location)
  const employeeTasksMap = new Map<string, typeof dataset.operationsTasks>();
  for (const task of dataset.operationsTasks || []) {
    const nodeId = `Process:${task.id}`;
    const node = ensureNode(nodeId, task.processName, 'Process');
    node.numericExposure = task.costImpact || 0;
    node.riskStatus =
      task.status === 'BLOCKED' ? 'CRITICAL' : task.status === 'DELAYED' || (task.failureCount || 0) > 0 ? 'WATCH' : 'HEALTHY';
    if (node.riskStatus !== 'HEALTHY') {
      node.riskReason = `${task.status}, ${task.cycleTimeHours || 0}h cycle, ${task.failureCount || 0} failures`;
    }
    node.metrics.push(
      { label: 'Department', value: task.department },
      { label: 'Status', value: task.status },
      { label: 'Cycle Time', value: `${task.cycleTimeHours || 0}h` },
    );
    if (task.costImpact) node.metrics.push({ label: 'Cost Impact', value: fmtMoney(task.costImpact, currency) });
    node.sourceRecords.push({
      collection: 'operationsTasks',
      recordId: task.id,
      label: task.processName,
      date: task.dueDate,
      amountOrQty: `${task.cycleTimeHours || 0}h`,
    });

    if (task.assignee) {
      const arr = employeeTasksMap.get(task.assignee) || [];
      arr.push(task);
      employeeTasksMap.set(task.assignee, arr);
    }

    // Link Process -> Location when department/process name references a warehouse/location
    for (const n of nodesMap.values()) {
      if (n.type === 'Location') {
        const cityToken = n.label.split(' ')[0].toLowerCase();
        if (cityToken.length > 2 && task.processName.toLowerCase().includes(cityToken)) {
          addEdge({
            id: `edge_${node.id}_${n.id}`,
            sourceId: node.id,
            targetId: n.id,
            sourceLabel: node.label,
            targetLabel: n.label,
            sourceType: 'Process',
            targetType: 'Location',
            relationshipType: 'OPERATES_AT',
            linkBasis: 'STRUCTURAL_RECORD',
            isProvenCausal: true,
            evidence: `Process "${task.processName}" explicitly references ${n.label}.`,
            sourceRef: `operationsTasks/${task.id}`,
            strength: 0.72,
          });
        }
      }
    }
  }

  for (const [assignee, tasks] of employeeTasksMap.entries()) {
    const empId = `Employee:${normalizeKey(assignee)}`;
    const empNode = ensureNode(empId, assignee, 'Employee');
    const hasBlocked = tasks.some((t) => t.status === 'BLOCKED');
    const hasDelayed = tasks.some((t) => t.status === 'DELAYED');
    empNode.riskStatus = hasBlocked ? 'CRITICAL' : hasDelayed ? 'WATCH' : 'HEALTHY';
    empNode.metrics.push(
      { label: 'Assigned Processes', value: String(tasks.length) },
      { label: 'Departments', value: Array.from(new Set(tasks.map((t) => t.department))).join(', ') },
    );
    for (const t of tasks) {
      empNode.sourceRecords.push({
        collection: 'operationsTasks',
        recordId: t.id,
        label: `Assigned: ${t.processName} (${t.status})`,
        date: t.dueDate,
      });
      const procNode = nodesMap.get(`Process:${t.id}`)!;
      addEdge({
        id: `edge_${empNode.id}_${procNode.id}`,
        sourceId: empNode.id,
        targetId: procNode.id,
        sourceLabel: empNode.label,
        targetLabel: procNode.label,
        sourceType: 'Employee',
        targetType: 'Process',
        relationshipType: 'OWNS_PROCESS',
        linkBasis: 'STRUCTURAL_RECORD',
        isProvenCausal: true,
        evidence: `${assignee} is assigned to process "${t.processName}" in ${t.department} (${t.status}).`,
        sourceRef: `operationsTasks/${t.id}`,
        strength: 0.8,
      });
    }
  }

  // Connect Payroll expense node to Workforce/Employees if both exist
  const payrollNode = Array.from(nodesMap.values()).find(
    (n) => n.type === 'Expense' && /payroll|salary|wages|employee/i.test(n.label),
  );
  if (payrollNode) {
    const workforceNodes = Array.from(nodesMap.values()).filter((n) => n.type === 'Employee');
    if (workforceNodes.length === 0 && dataset.profile?.employeeCount) {
      const wf = ensureNode('Employee:workforce', `Workforce (${dataset.profile.employeeCount} staff)`, 'Employee');
      wf.metrics.push({ label: 'Headcount', value: String(dataset.profile.employeeCount) });
      workforceNodes.push(wf);
    }
    for (const empNode of workforceNodes) {
      addEdge({
        id: `edge_${empNode.id}_${payrollNode.id}`,
        sourceId: empNode.id,
        targetId: payrollNode.id,
        sourceLabel: empNode.label,
        targetLabel: payrollNode.label,
        sourceType: 'Employee',
        targetType: 'Expense',
        relationshipType: 'ASSOCIATED_PAYROLL',
        linkBasis: 'OBSERVED_METRIC',
        isProvenCausal: false,
        evidence: `Operational staffing linked with ${payrollNode.label} ledger (${fmtMoney(payrollNode.numericExposure, currency)}).`,
        sourceRef: 'expenses (payroll)',
        strength: 0.68,
      });
    }
  }

  // Enrich Location metrics
  for (const n of nodesMap.values()) {
    if (n.type === 'Location') {
      const invCount = Array.from(edgesMap.values()).filter(
        (e) => e.sourceId === n.id && e.targetType === 'Inventory',
      ).length;
      n.metrics.push({ label: 'Stocked SKUs', value: String(invCount) });
      if (n.numericExposure > 0) {
        n.metrics.push({ label: 'Tracked Spend', value: fmtMoney(n.numericExposure, currency) });
      }
    }
  }

  // 10. Merge persisted BusinessRelationship edges (preserving correlation-vs-causation flags)
  for (const rel of dataset.businessRelationships || []) {
    const sType = inferEntityType(rel.sourceType);
    const tType = inferEntityType(rel.targetType);
    const srcNode =
      findNodeByLabelOrId(sType, rel.sourceId, rel.sourceLabel) ||
      ensureNode(`${sType}:${rel.sourceId || normalizeKey(rel.sourceLabel)}`, rel.sourceLabel, sType);
    const tgtNode =
      findNodeByLabelOrId(tType, rel.targetId, rel.targetLabel) ||
      ensureNode(`${tType}:${rel.targetId || normalizeKey(rel.targetLabel)}`, rel.targetLabel, tType);

    const isCorr = /correlat|hypothesis|associated|delay_risk/i.test(rel.relationshipType) ||
      /correlat|may|possible/i.test(rel.evidence);

    addEdge({
      id: rel.id,
      sourceId: srcNode.id,
      targetId: tgtNode.id,
      sourceLabel: srcNode.label,
      targetLabel: tgtNode.label,
      sourceType: srcNode.type,
      targetType: tgtNode.type,
      relationshipType: rel.relationshipType,
      linkBasis: isCorr ? 'CORRELATION_HYPOTHESIS' : 'OBSERVED_METRIC',
      isProvenCausal: false,
      evidence: rel.evidence,
      sourceRef: `businessRelationships/${rel.id}`,
      strength: rel.strength ?? 0.75,
    });
  }

  // 11. Layout nodes deterministically into clean responsive coordinates
  const nodesByTier = new Map<number, TwinNode[]>();
  for (const n of nodesMap.values()) {
    const list = nodesByTier.get(n.tier) || [];
    list.push(n);
    nodesByTier.set(n.tier, list);
  }
  const tierX = [105, 295, 485, 675, 865, 1055];
  for (const [tier, list] of nodesByTier.entries()) {
    list.sort((a, b) => {
      const riskRank = { CRITICAL: 0, WATCH: 1, HEALTHY: 2 };
      const diff = riskRank[a.riskStatus] - riskRank[b.riskStatus];
      return diff !== 0 ? diff : b.numericExposure - a.numericExposure;
    });
    const x = tierX[tier] ?? 500;
    list.forEach((node, idx) => {
      node.x = x;
      node.y = 66 + idx * 84;
    });
  }

  const nodes = Array.from(nodesMap.values());
  const edges = Array.from(edgesMap.values());
  const entityTypeCounts = ALL_ENTITY_TYPES.reduce(
    (acc, t) => ({ ...acc, [t]: nodes.filter((n) => n.type === t).length }),
    {} as Record<TwinEntityType, number>,
  );

  const temporal = computeTemporalIntelligence(dataset, edges, currency);

  return {
    workspaceId,
    currency,
    nodes,
    edges,
    entityTypeCounts,
    summary: {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      structuralEdges: edges.filter((e) => e.linkBasis === 'STRUCTURAL_RECORD').length,
      correlationEdges: edges.filter((e) => e.linkBasis === 'CORRELATION_HYPOTHESIS').length,
      criticalNodesCount: nodes.filter((n) => n.riskStatus === 'CRITICAL').length,
      watchNodesCount: nodes.filter((n) => n.riskStatus === 'WATCH').length,
    },
    temporal,
  };
}

export function computeTemporalIntelligence(
  dataset: WorkspaceDataset,
  edges: TwinEdge[],
  currency: string,
): TemporalIntelligenceReport {
  const monthBuckets = new Map<
    string,
    {
      revenue: number;
      expenses: number;
      cogs: number;
      units: number;
      products: Set<string>;
      customers: Set<string>;
      deps: Map<string, TemporalDependencyDiffItem>;
    }
  >();

  const getBucket = (month: string) => {
    let b = monthBuckets.get(month);
    if (!b) {
      b = {
        revenue: 0,
        expenses: 0,
        cogs: 0,
        units: 0,
        products: new Set(),
        customers: new Set(),
        deps: new Map(),
      };
      monthBuckets.set(month, b);
    }
    return b;
  };

  for (const s of dataset.sales || []) {
    const m = (s.date || '').slice(0, 7);
    if (!m) continue;
    const b = getBucket(m);
    b.revenue += Number(s.netRevenue) || 0;
    b.cogs += Number(s.cogs) || 0;
    b.units += Number(s.quantity) || 0;
    if (s.productName) b.products.add(s.productName);
    if (s.customerName) {
      b.customers.add(s.customerName);
      const depKey = `${s.productName} -> ${s.customerName}`;
      b.deps.set(depKey, {
        key: depKey,
        sourceLabel: s.productName,
        targetLabel: s.customerName,
        relationshipType: 'PURCHASED_BY',
        detail: `${s.quantity}u (${fmtMoney(s.netRevenue, currency)}) in ${m}`,
      });
    }
  }

  for (const e of dataset.expenses || []) {
    const m = (e.date || '').slice(0, 7);
    if (!m) continue;
    const b = getBucket(m);
    b.expenses += Number(e.amount) || 0;
    if (e.location) {
      const depKey = `${e.location} -> ${e.category}`;
      b.deps.set(depKey, {
        key: depKey,
        sourceLabel: e.location,
        targetLabel: e.category,
        relationshipType: 'INCURS_COST',
        detail: `${fmtMoney(e.amount, currency)} recorded in ${m}`,
      });
    }
  }

  const periodsAvailable = Array.from(monthBuckets.keys()).sort();
  const timelineEvents: TemporalEvent[] = [];

  // Populate chronological events across all dated records
  for (const po of dataset.purchaseOrders || []) {
    if (po.orderDate) {
      timelineEvents.push({
        id: `ev_po_${po.id}`,
        date: po.orderDate,
        title: `Purchase Order ${po.poNumber} (${po.status})`,
        detail: `${po.quantity} units of ${po.sku} ordered from ${po.supplierName} (${fmtMoney(po.totalCost, currency)}).`,
        category: 'SUPPLY_CHAIN',
        severity: po.status === 'DELAYED' ? 'CRITICAL' : 'INFO',
        relatedNodeIds: [`PurchaseOrder:${po.id}`],
        sourceRef: `purchaseOrders/${po.id}`,
      });
    }
  }

  for (const mov of dataset.inventoryMovements || []) {
    timelineEvents.push({
      id: `ev_mov_${mov.id}`,
      date: mov.date,
      title: `Inventory ${mov.type}: ${mov.sku} (${mov.quantity} units)`,
      detail: `${mov.reference || 'Stock adjustment'} at ${mov.warehouse || 'warehouse'}.`,
      category: 'INVENTORY',
      severity: 'INFO',
      relatedNodeIds: [],
      sourceRef: `inventoryMovements/${mov.id}`,
    });
  }

  // Flag notable expense spikes & high-value or returned sales
  const expByCatAvg = new Map<string, number>();
  const expByCatCount = new Map<string, number>();
  for (const e of dataset.expenses || []) {
    expByCatAvg.set(e.category, (expByCatAvg.get(e.category) || 0) + e.amount);
    expByCatCount.set(e.category, (expByCatCount.get(e.category) || 0) + 1);
  }
  for (const e of dataset.expenses || []) {
    const avg = (expByCatAvg.get(e.category) || 0) / Math.max(1, expByCatCount.get(e.category) || 1);
    if (e.amount > avg * 1.25 || /emergency|overtime|expedit|air/i.test(e.notes || '')) {
      timelineEvents.push({
        id: `ev_exp_${e.id}`,
        date: e.date,
        title: `Elevated Expense: ${e.category} (${fmtMoney(e.amount, currency)})`,
        detail: `${e.vendor || e.category}${e.notes ? ` — ${e.notes}` : ''}`,
        category: 'EXPENSE',
        severity: e.amount > avg * 1.5 ? 'WARNING' : 'INFO',
        relatedNodeIds: [`Expense:${normalizeKey(e.category)}`],
        sourceRef: `expenses/${e.id}`,
      });
    }
  }

  for (const s of dataset.sales || []) {
    if ((s.returns || 0) > 0) {
      timelineEvents.push({
        id: `ev_ret_${s.id}`,
        date: s.date,
        title: `Product Return Recorded: ${s.productName}`,
        detail: `${fmtMoney(s.returns || 0, currency)} return on order by ${s.customerName || 'customer'}.`,
        category: 'REVENUE',
        severity: 'WARNING',
        relatedNodeIds: [],
        sourceRef: `sales/${s.id}`,
      });
    }
  }

  for (const t of dataset.operationsTasks || []) {
    if (t.status === 'BLOCKED' || t.status === 'DELAYED') {
      timelineEvents.push({
        id: `ev_ops_${t.id}`,
        date: t.dueDate || (periodsAvailable[periodsAvailable.length - 1] ? `${periodsAvailable[periodsAvailable.length - 1]}-28` : 'Current'),
        title: `Process ${t.status}: ${t.processName}`,
        detail: `${t.department}${t.assignee ? ` (${t.assignee})` : ''} — ${t.cycleTimeHours || 0}h cycle, ${t.failureCount || 0} failures.`,
        category: 'PROCESS',
        severity: t.status === 'BLOCKED' ? 'CRITICAL' : 'WARNING',
        relatedNodeIds: [`Process:${t.id}`],
        sourceRef: `operationsTasks/${t.id}`,
      });
    }
  }

  for (const log of (dataset.auditLogs || []).slice(0, 20)) {
    const ts =
      typeof log.createdAt === 'string'
        ? log.createdAt.slice(0, 10)
        : periodsAvailable[periodsAvailable.length - 1]
          ? `${periodsAvailable[periodsAvailable.length - 1]}-28`
          : 'Recent';
    timelineEvents.push({
      id: `ev_audit_${log.id}`,
      date: ts,
      title: `Audit: ${log.actionType.replace(/_/g, ' ')}`,
      detail: log.summary,
      category: 'GOVERNANCE',
      severity: 'INFO',
      relatedNodeIds: [],
      sourceRef: `auditLogs/${log.id}`,
    });
  }

  timelineEvents.sort((a, b) => b.date.localeCompare(a.date));

  if (periodsAvailable.length < 2) {
    const onlyMonth = periodsAvailable[0];
    const b = onlyMonth ? monthBuckets.get(onlyMonth) : undefined;
    return {
      insufficientHistory: true,
      periodsAvailable,
      previousState: null,
      currentState: b
        ? {
            periodLabel: onlyMonth,
            revenue: round2(b.revenue),
            expenses: round2(b.expenses),
            operatingProfit: round2(b.revenue - b.cogs - b.expenses),
            unitsSold: b.units,
            activeProductsCount: b.products.size,
            activeCustomersCount: b.customers.size,
            activeDependenciesCount: b.deps.size,
          }
        : null,
      majorChanges: [
        {
          title: 'Insufficient multi-period history',
          detail:
            'At least 2 historical months of dated records are required to compare Previous vs Current states and detect added/removed dependencies.',
          direction: 'ALERT',
        },
      ],
      newDependencies: [],
      removedDependencies: [],
      timelineEvents: timelineEvents.slice(0, 40),
    };
  }

  const prevMonth = periodsAvailable[periodsAvailable.length - 2];
  const currMonth = periodsAvailable[periodsAvailable.length - 1];
  const prevB = monthBuckets.get(prevMonth)!;
  const currB = monthBuckets.get(currMonth)!;

  const prevProfit = round2(prevB.revenue - prevB.cogs - prevB.expenses);
  const currProfit = round2(currB.revenue - currB.cogs - currB.expenses);

  const previousState: TemporalStateSnapshot = {
    periodLabel: prevMonth,
    revenue: round2(prevB.revenue),
    expenses: round2(prevB.expenses),
    operatingProfit: prevProfit,
    unitsSold: prevB.units,
    activeProductsCount: prevB.products.size,
    activeCustomersCount: prevB.customers.size,
    activeDependenciesCount: prevB.deps.size,
  };

  const currentState: TemporalStateSnapshot = {
    periodLabel: currMonth,
    revenue: round2(currB.revenue),
    expenses: round2(currB.expenses),
    operatingProfit: currProfit,
    unitsSold: currB.units,
    activeProductsCount: currB.products.size,
    activeCustomersCount: currB.customers.size,
    activeDependenciesCount: currB.deps.size,
  };

  // Compare cumulative prior periods against latest period for active/dormant dependency changes
  const priorDeps = new Map<string, TemporalDependencyDiffItem>();
  for (const m of periodsAvailable.slice(0, -1)) {
    for (const [k, item] of monthBuckets.get(m)!.deps.entries()) {
      priorDeps.set(k, item);
    }
  }

  const newDependencies: TemporalDependencyDiffItem[] = [];
  const removedDependencies: TemporalDependencyDiffItem[] = [];

  for (const [k, item] of currB.deps.entries()) {
    if (!priorDeps.has(k)) {
      newDependencies.push(item);
    }
  }
  for (const [k, item] of priorDeps.entries()) {
    if (!currB.deps.has(k)) {
      removedDependencies.push({
        ...item,
        detail: `Active earlier (${item.detail}); no recorded activity in ${currMonth}.`,
      });
    }
  }

  // Include active verified businessRelationships as newly tracked if no historical date precedes currMonth
  for (const e of edges) {
    if (e.sourceRef.startsWith('businessRelationships/') && newDependencies.length < 12) {
      newDependencies.push({
        key: e.id,
        sourceLabel: e.sourceLabel,
        targetLabel: e.targetLabel,
        relationshipType: e.relationshipType,
        detail: e.evidence,
      });
    }
  }

  const majorChanges: TemporalIntelligenceReport['majorChanges'] = [];
  const revDiff = round2(currentState.revenue - previousState.revenue);
  if (Math.abs(revDiff) > 0) {
    majorChanges.push({
      title: `Monthly Revenue ${revDiff >= 0 ? 'Increased' : 'Decreased'} (${prevMonth} → ${currMonth})`,
      detail: `${fmtMoney(previousState.revenue, currency)} → ${fmtMoney(currentState.revenue, currency)} (${revDiff >= 0 ? '+' : ''}${fmtMoney(revDiff, currency)}).`,
      direction: revDiff >= 0 ? 'UP' : 'DOWN',
    });
  }
  const expDiff = round2(currentState.expenses - previousState.expenses);
  if (Math.abs(expDiff) > 0) {
    majorChanges.push({
      title: `Operating Expenses ${expDiff >= 0 ? 'Rose' : 'Fell'} (${prevMonth} → ${currMonth})`,
      detail: `${fmtMoney(previousState.expenses, currency)} → ${fmtMoney(currentState.expenses, currency)} (${expDiff >= 0 ? '+' : ''}${fmtMoney(expDiff, currency)}).`,
      direction: expDiff > 0 ? 'ALERT' : 'UP',
    });
  }
  const profitDiff = round2(currentState.operatingProfit - previousState.operatingProfit);
  majorChanges.push({
    title: `Operating Profit Shift (${prevMonth} → ${currMonth})`,
    detail: `${fmtMoney(previousState.operatingProfit, currency)} → ${fmtMoney(currentState.operatingProfit, currency)} (${profitDiff >= 0 ? '+' : ''}${fmtMoney(profitDiff, currency)}).`,
    direction: currentState.operatingProfit < 0 || profitDiff < 0 ? 'DOWN' : 'UP',
  });

  return {
    insufficientHistory: false,
    periodsAvailable,
    previousState,
    currentState,
    majorChanges,
    newDependencies: newDependencies.slice(0, 12),
    removedDependencies: removedDependencies.slice(0, 12),
    timelineEvents: timelineEvents.slice(0, 50),
  };
}

export function analyzeDependencyImpact(
  graph: BusinessDigitalTwinGraph,
  focusNodeId: string,
  maxHops = 5,
): DependencyImpactAnalysis | null {
  const focusNode = graph.nodes.find((n) => n.id === focusNodeId);
  if (!focusNode) return null;

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  const traverse = (direction: 'UPSTREAM' | 'DOWNSTREAM') => {
    const visited = new Set<string>([focusNodeId]);
    const collectedNodes = new Map<string, TwinNode>();
    const paths: DependencyPath[] = [];

    const dfs = (
      currentId: string,
      pathIds: string[],
      pathLabels: string[],
      pathTypes: TwinEntityType[],
      edgeLabels: string[],
      hasCorr: boolean,
      depth: number,
    ) => {
      if (depth >= maxHops) return;
      const adjacent =
        direction === 'DOWNSTREAM'
          ? graph.edges.filter((e) => e.sourceId === currentId)
          : graph.edges.filter((e) => e.targetId === currentId);

      let extended = false;
      for (const edge of adjacent) {
        const nextId = direction === 'DOWNSTREAM' ? edge.targetId : edge.sourceId;
        if (pathIds.includes(nextId)) continue;
        const nextNode = nodeById.get(nextId);
        if (!nextNode) continue;

        extended = true;
        visited.add(nextId);
        collectedNodes.set(nextId, nextNode);

        const nextCorr = hasCorr || edge.linkBasis === 'CORRELATION_HYPOTHESIS';
        const nextPathIds =
          direction === 'DOWNSTREAM' ? [...pathIds, nextId] : [nextId, ...pathIds];
        const nextPathLabels =
          direction === 'DOWNSTREAM' ? [...pathLabels, nextNode.label] : [nextNode.label, ...pathLabels];
        const nextPathTypes =
          direction === 'DOWNSTREAM' ? [...pathTypes, nextNode.type] : [nextNode.type, ...pathTypes];
        const nextEdgeLabels =
          direction === 'DOWNSTREAM'
            ? [...edgeLabels, edge.relationshipType]
            : [edge.relationshipType, ...edgeLabels];

        dfs(nextId, nextPathIds, nextPathLabels, nextPathTypes, nextEdgeLabels, nextCorr, depth + 1);
      }

      if (!extended && pathIds.length > 1) {
        paths.push({
          nodeIds: pathIds,
          nodeLabels: pathLabels,
          nodeTypes: pathTypes,
          edgeLabels,
          containsCorrelationHypothesis: hasCorr,
        });
      }
    };

    dfs(focusNodeId, [focusNodeId], [focusNode.label], [focusNode.type], [], false, 0);
    return { nodes: Array.from(collectedNodes.values()), paths: paths.slice(0, 15) };
  };

  const upstream = traverse('UPSTREAM');
  const downstream = traverse('DOWNSTREAM');

  const downstreamCustomers = downstream.nodes.filter((n) => n.type === 'Customer');
  const downstreamProducts = downstream.nodes.filter((n) => n.type === 'Product');
  const downstreamInventory = downstream.nodes.filter((n) => n.type === 'Inventory');
  const downstreamProcesses = downstream.nodes.filter((n) => n.type === 'Process');

  const exposedRevenue = downstream.nodes
    .filter((n) => n.type === 'Sale')
    .reduce((sum, n) => sum + n.numericExposure, 0);

  return {
    focusNode,
    upstreamNodes: upstream.nodes,
    downstreamNodes: downstream.nodes,
    upstreamChains: upstream.paths,
    downstreamChains: downstream.paths,
    affectedSummary: {
      affectedEntitiesCount: downstream.nodes.length,
      affectedCustomersCount: downstreamCustomers.length,
      affectedProductsCount: downstreamProducts.length,
      affectedInventoryCount: downstreamInventory.length,
      affectedProcessesCount: downstreamProcesses.length,
      exposedMonthlyOrTotalRevenue: round2(exposedRevenue),
      containsCorrelationLinks:
        downstream.paths.some((p) => p.containsCorrelationHypothesis) ||
        upstream.paths.some((p) => p.containsCorrelationHypothesis),
    },
  };
}

export function queryDigitalTwinDeterministic(
  dataset: WorkspaceDataset,
  question: string,
  focusNodeId?: string,
): TwinDeterministicQueryResult {
  const graph = buildBusinessDigitalTwin(dataset);
  const qLower = question.toLowerCase();

  // Identify matching entities mentioned in question (or focusNodeId)
  const matchedNodes: TwinNode[] = [];
  if (focusNodeId) {
    const fn = graph.nodes.find((n) => n.id === focusNodeId);
    if (fn) matchedNodes.push(fn);
  }

  for (const node of graph.nodes) {
    if (matchedNodes.some((m) => m.id === node.id)) continue;
    const words = node.label
      .toLowerCase()
      .split(/[\s\-_\/()]+/)
      .filter((w) => w.length >= 3);
    const labelHit =
      qLower.includes(node.label.toLowerCase()) ||
      node.sourceRecords.some((r) => qLower.includes(r.recordId.toLowerCase()) || qLower.includes(r.label.toLowerCase())) ||
      words.some((w) => !['stock', 'sales', 'plant', 'high', 'flow', 'smart', 'systems', 'inc', 'corp'].includes(w) && qLower.includes(w));
    if (labelHit) {
      matchedNodes.push(node);
    }
  }

  // Fallback to type keywords when question asks broadly (e.g., "inventory shortages and lost sales", "supplier", "purchase order")
  if (matchedNodes.length === 0) {
    if (/shortage|stockout|low stock|inventory|lost sales/i.test(question)) {
      matchedNodes.push(
        ...graph.nodes.filter((n) => n.type === 'Inventory' && n.riskStatus !== 'HEALTHY'),
        ...graph.nodes.filter((n) => n.type === 'PurchaseOrder' && n.riskStatus !== 'HEALTHY'),
      );
    } else if (/supplier|vendor/i.test(question)) {
      matchedNodes.push(...graph.nodes.filter((n) => n.type === 'Supplier'));
    } else if (/purchase order|po-/i.test(question)) {
      matchedNodes.push(...graph.nodes.filter((n) => n.type === 'PurchaseOrder'));
    } else if (/customer|buyer/i.test(question)) {
      matchedNodes.push(...graph.nodes.filter((n) => n.type === 'Customer'));
    }
  }

  const uniqueMatched = matchedNodes.slice(0, 6);
  const matchedNodeIds = new Set<string>(uniqueMatched.map((n) => n.id));
  const matchedEdgeIds = new Set<string>();
  const directFacts: string[] = [];
  const dependencyChains: string[] = [];
  const correlationsAndCaveats: string[] = [];
  const supportingReferences: Array<{ type: string; id: string; summary: string }> = [];

  for (const node of uniqueMatched) {
    const impact = analyzeDependencyImpact(graph, node.id);
    if (!impact) continue;

    directFacts.push(
      `${node.type} "${node.label}" (${node.riskStatus}): ${node.metrics.map((m) => `${m.label}: ${m.value}`).join(', ') || 'Recorded in workspace'}.`,
    );

    for (const r of node.sourceRecords.slice(0, 3)) {
      supportingReferences.push({
        type: r.collection,
        id: r.recordId,
        summary: `${r.label}${r.amountOrQty ? ` (${r.amountOrQty})` : ''}`,
      });
    }

    for (const dNode of impact.downstreamNodes) matchedNodeIds.add(dNode.id);
    for (const uNode of impact.upstreamNodes) matchedNodeIds.add(uNode.id);

    for (const chain of impact.downstreamChains.slice(0, 5)) {
      dependencyChains.push(chain.nodeLabels.join(' → '));
      if (chain.containsCorrelationHypothesis) {
        correlationsAndCaveats.push(
          `Path "${chain.nodeLabels.join(' → ')}" includes an observed correlation or hypothesis, not a proven causal certainty.`,
        );
      }
    }

    for (const edge of graph.edges) {
      if (edge.sourceId === node.id || edge.targetId === node.id) {
        matchedEdgeIds.add(edge.id);
        if (edge.linkBasis === 'CORRELATION_HYPOTHESIS') {
          correlationsAndCaveats.push(
            `Correlation link (${edge.sourceLabel} → ${edge.targetLabel}): ${edge.evidence}`,
          );
        }
      }
    }

    if (impact.affectedSummary.exposedMonthlyOrTotalRevenue > 0) {
      directFacts.push(
        `Downstream blast radius for "${node.label}": ${impact.affectedSummary.affectedProductsCount} product(s), ${impact.affectedSummary.affectedCustomersCount} customer(s), ${fmtMoney(impact.affectedSummary.exposedMonthlyOrTotalRevenue, graph.currency)} associated sales stream revenue.`,
      );
    }
  }

  // Explicitly compute inventory shortages vs monthly sales drops if question touches shortages / lost sales
  if (/shortage|lost sales|stock/i.test(question)) {
    const lowStock = graph.nodes.filter((n) => n.type === 'Inventory' && n.riskStatus !== 'HEALTHY');
    for (const inv of lowStock) {
      const downstreamProd = graph.edges
        .filter((e) => e.sourceId === inv.id && e.targetType === 'Product')
        .map((e) => e.targetLabel);
      directFacts.push(
        `Low Stock Position: ${inv.label} (${inv.riskReason || 'Below threshold'}) linked to ${downstreamProd.join(', ') || 'product'}.`,
      );
    }
    if (graph.temporal.majorChanges.length > 0) {
      for (const ch of graph.temporal.majorChanges.slice(0, 3)) {
        directFacts.push(`Recorded Period Shift: ${ch.title} — ${ch.detail}`);
      }
    }
    correlationsAndCaveats.push(
      'Observed stock levels below reorder threshold coincided chronologically with lower recorded monthly unit sales; workspace records alone do not log unfulfilled demand inquiries (lost sales volume is inferred, not directly measured).',
    );
  }

  if (uniqueMatched.length === 0) {
    correlationsAndCaveats.push(
      'No specific entity name in your question matched an entity in the active workspace dataset. Select an entity node or reference a supplier, SKU, PO, product, or customer name.',
    );
  }

  correlationsAndCaveats.push(
    'Structural links reflect direct foreign-key/transaction joins in workspace records; temporal co-occurrences or correlated cost spikes are labeled as hypotheses, not guaranteed causation.',
  );

  return {
    matchedNodeIds: Array.from(matchedNodeIds),
    matchedEdgeIds: Array.from(matchedEdgeIds),
    directFacts: Array.from(new Set(directFacts)),
    dependencyChains: Array.from(new Set(dependencyChains)),
    correlationsAndCaveats: Array.from(new Set(correlationsAndCaveats)),
    supportingReferences: supportingReferences.slice(0, 12),
    suggestedActionHint:
      uniqueMatched.some((n) => n.riskStatus === 'CRITICAL')
        ? 'Inspect critical upstream dependencies and validate mitigation in Scenario Lab or AI Command Center before taking operational action.'
        : 'Click any highlighted entity node in the graph to inspect individual source records and timeline changes.',
  };
}
