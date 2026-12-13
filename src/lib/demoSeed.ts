export function buildDemoSeedPayload(workspaceId: string, uid: string) {
  const authorizedUids = [uid];
  const base = { workspaceId, ownerId: uid, authorizedUids };

  const profile = {
    ...base,
    id: 'profile_main',
    businessName: 'Apex Precision Components (Demo)',
    industry: 'Manufacturing' as const,
    businessType: 'B2B Industrial & Wholesale',
    country: 'United States',
    currency: 'USD',
    timezone: 'America/Chicago',
    employeeCount: 48,
    description:
      'Synthetic demonstration workspace for a mid-market precision valve, actuator, and sensor manufacturer operating two regional warehouses.',
    mainProductsOrServices: 'Industrial Flow Valves, Smart Actuators, Thermal Sensors, Hydraulic Couplings',
    operationalLocations: ['Chicago Plant', 'Dallas Distribution Hub'],
    reportingPeriod: 'Monthly' as const,
  };

  const suppliers = [
    {
      ...base,
      id: 'sup_nordic',
      name: 'Nordic Alloys & Forgings',
      category: 'Raw Metals',
      avgLeadTimeDays: 18,
      onTimeRate: 74,
      missedDeliveries: 4,
      region: 'North America',
    },
    {
      ...base,
      id: 'sup_kestrel',
      name: 'Kestrel Micro-Electronics',
      category: 'Control Boards',
      avgLeadTimeDays: 11,
      onTimeRate: 95,
      missedDeliveries: 0,
      region: 'West Coast',
    },
    {
      ...base,
      id: 'sup_meridian',
      name: 'Meridian Seals & Elastomers',
      category: 'Gaskets & Seals',
      avgLeadTimeDays: 9,
      onTimeRate: 88,
      missedDeliveries: 2,
      region: 'Midwest',
    },
  ];

  const products = [
    { ...base, id: 'prod_v400', sku: 'VLV-400', name: 'High-Pressure Flow Valve V400', category: 'Valves', unitPrice: 480, unitCost: 235, supplierId: 'sup_nordic' },
    { ...base, id: 'prod_act2', sku: 'ACT-210', name: 'Smart Servo Actuator A210', category: 'Actuators', unitPrice: 820, unitCost: 410, supplierId: 'sup_kestrel' },
    { ...base, id: 'prod_thm9', sku: 'THM-090', name: 'Industrial Thermal Sensor T90', category: 'Sensors', unitPrice: 215, unitCost: 78, supplierId: 'sup_kestrel' },
    { ...base, id: 'prod_hyd5', sku: 'HYD-550', name: 'Hydraulic Quick Coupling H550', category: 'Couplings', unitPrice: 145, unitCost: 82, supplierId: 'sup_meridian' },
    { ...base, id: 'prod_flt1', sku: 'FLT-120', name: 'Inline Particulate Filter F120', category: 'Filters', unitPrice: 110, unitCost: 69, supplierId: 'sup_meridian' },
  ];

  const customers = [
    { ...base, id: 'cust_midwest', name: 'Midwest Energy Systems', email: 'procurement@midwestenergy.example', segment: 'Enterprise', region: 'Midwest', feedbackSentiment: 'Positive', feedbackNote: 'Consistent quality on V400 valves.' },
    { ...base, id: 'cust_gulf', name: 'Gulf Coast PetroChem', email: 'supply@gulfpetro.example', segment: 'Enterprise', region: 'South', feedbackSentiment: 'Negative', feedbackNote: 'Reported 9-day shipment delay on V400 order.' },
    { ...base, id: 'cust_cascade', name: 'Cascade Automation Inc.', email: 'orders@cascadeauto.example', segment: 'Mid-Market', region: 'West', feedbackSentiment: 'Positive', feedbackNote: 'Expanding actuator retrofit program.' },
    { ...base, id: 'cust_atlantic', name: 'Atlantic Marine Engineering', email: 'ops@atlanticmarine.example', segment: 'Mid-Market', region: 'Northeast', feedbackSentiment: 'Neutral', feedbackNote: 'Requested volume pricing tier.' },
    { ...base, id: 'cust_prairie', name: 'Prairie AgTech Corp', email: 'buyers@prairieag.example', segment: 'SMB', region: 'Midwest', feedbackSentiment: 'Negative', feedbackNote: 'Frequent backorders on H550 couplings.' },
  ];

  // 6 months of sales (2026-06 through 2026-11) with a realistic dip in 2026-11 due to V400 stock bottleneck
  const sales = [
    { ...base, id: 'sale_01', date: '2026-06-08', productId: 'prod_v400', productName: 'High-Pressure Flow Valve V400', customerId: 'cust_midwest', customerName: 'Midwest Energy Systems', region: 'Midwest', quantity: 95, grossAmount: 45600, discount: 1200, returns: 0, netRevenue: 44400, cogs: 22325, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_02', date: '2026-06-19', productId: 'prod_act2', productName: 'Smart Servo Actuator A210', customerId: 'cust_cascade', customerName: 'Cascade Automation Inc.', region: 'West', quantity: 55, grossAmount: 45100, discount: 900, returns: 0, netRevenue: 44200, cogs: 22550, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_03', date: '2026-07-11', productId: 'prod_v400', productName: 'High-Pressure Flow Valve V400', customerId: 'cust_gulf', customerName: 'Gulf Coast PetroChem', region: 'South', quantity: 110, grossAmount: 52800, discount: 1500, returns: 480, netRevenue: 50820, cogs: 25850, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_04', date: '2026-07-24', productId: 'prod_thm9', productName: 'Industrial Thermal Sensor T90', customerId: 'cust_atlantic', customerName: 'Atlantic Marine Engineering', region: 'Northeast', quantity: 180, grossAmount: 38700, discount: 500, returns: 0, netRevenue: 38200, cogs: 14040, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_05', date: '2026-08-09', productId: 'prod_act2', productName: 'Smart Servo Actuator A210', customerId: 'cust_cascade', customerName: 'Cascade Automation Inc.', region: 'West', quantity: 72, grossAmount: 59040, discount: 1200, returns: 0, netRevenue: 57840, cogs: 29520, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_06', date: '2026-08-21', productId: 'prod_hyd5', productName: 'Hydraulic Quick Coupling H550', customerId: 'cust_prairie', customerName: 'Prairie AgTech Corp', region: 'Midwest', quantity: 240, grossAmount: 34800, discount: 600, returns: 290, netRevenue: 33910, cogs: 19680, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_07', date: '2026-09-12', productId: 'prod_v400', productName: 'High-Pressure Flow Valve V400', customerId: 'cust_midwest', customerName: 'Midwest Energy Systems', region: 'Midwest', quantity: 125, grossAmount: 60000, discount: 1400, returns: 0, netRevenue: 58600, cogs: 29375, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_08', date: '2026-09-25', productId: 'prod_thm9', productName: 'Industrial Thermal Sensor T90', customerId: 'cust_cascade', customerName: 'Cascade Automation Inc.', region: 'West', quantity: 210, grossAmount: 45150, discount: 700, returns: 0, netRevenue: 44450, cogs: 16380, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_09', date: '2026-10-10', productId: 'prod_act2', productName: 'Smart Servo Actuator A210', customerId: 'cust_midwest', customerName: 'Midwest Energy Systems', region: 'Midwest', quantity: 84, grossAmount: 68880, discount: 1600, returns: 0, netRevenue: 67280, cogs: 34440, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_10', date: '2026-10-22', productId: 'prod_v400', productName: 'High-Pressure Flow Valve V400', customerId: 'cust_atlantic', customerName: 'Atlantic Marine Engineering', region: 'Northeast', quantity: 98, grossAmount: 47040, discount: 800, returns: 960, netRevenue: 45280, cogs: 23030, paymentStatus: 'PENDING' as const },
    { ...base, id: 'sale_11', date: '2026-11-06', productId: 'prod_thm9', productName: 'Industrial Thermal Sensor T90', customerId: 'cust_cascade', customerName: 'Cascade Automation Inc.', region: 'West', quantity: 195, grossAmount: 41925, discount: 650, returns: 0, netRevenue: 41275, cogs: 15210, paymentStatus: 'PAID' as const },
    { ...base, id: 'sale_12', date: '2026-11-18', productId: 'prod_v400', productName: 'High-Pressure Flow Valve V400', customerId: 'cust_midwest', customerName: 'Midwest Energy Systems', region: 'Midwest', quantity: 58, grossAmount: 27840, discount: 400, returns: 1440, netRevenue: 26000, cogs: 13630, paymentStatus: 'PENDING' as const },
    { ...base, id: 'sale_13', date: '2026-11-26', productId: 'prod_flt1', productName: 'Inline Particulate Filter F120', customerId: 'cust_atlantic', customerName: 'Atlantic Marine Engineering', region: 'Northeast', quantity: 110, grossAmount: 12100, discount: 200, returns: 0, netRevenue: 11900, cogs: 7590, paymentStatus: 'PAID' as const },
  ];

  // Expenses showing steady baseline + November overtime & expedited freight spike causing operating loss
  const expenses = [
    { ...base, id: 'exp_01', date: '2026-06-30', category: 'Payroll & Benefits', vendor: 'ADP Payroll', amount: 24500, isCashPaid: true, location: 'Chicago Plant', notes: 'Monthly production & engineering payroll' },
    { ...base, id: 'exp_02', date: '2026-06-30', category: 'Facility & Utilities', vendor: 'Midwest Industrial REIT', amount: 8800, isCashPaid: true, location: 'Chicago Plant', notes: 'Plant lease and power' },
    { ...base, id: 'exp_03', date: '2026-07-31', category: 'Payroll & Benefits', vendor: 'ADP Payroll', amount: 24800, isCashPaid: true, location: 'Chicago Plant', notes: 'Monthly payroll' },
    { ...base, id: 'exp_04', date: '2026-07-31', category: 'Freight & Logistics', vendor: 'Apex Freight Line', amount: 5400, isCashPaid: true, location: 'Dallas Distribution Hub', notes: 'Standard ground freight' },
    { ...base, id: 'exp_05', date: '2026-08-31', category: 'Payroll & Benefits', vendor: 'ADP Payroll', amount: 25100, isCashPaid: true, location: 'Chicago Plant', notes: 'Monthly payroll' },
    { ...base, id: 'exp_06', date: '2026-08-31', category: 'Marketing & Sales', vendor: 'Industrial Trade Media', amount: 6200, isCashPaid: true, location: 'Chicago Plant', notes: 'Q3 trade outreach' },
    { ...base, id: 'exp_07', date: '2026-09-30', category: 'Payroll & Benefits', vendor: 'ADP Payroll', amount: 25400, isCashPaid: true, location: 'Chicago Plant', notes: 'Monthly payroll' },
    { ...base, id: 'exp_08', date: '2026-09-30', category: 'Equipment Maintenance', vendor: 'CNC Precision Care', amount: 4900, isCashPaid: true, location: 'Chicago Plant', notes: 'Scheduled spindle calibration' },
    { ...base, id: 'exp_09', date: '2026-10-31', category: 'Payroll & Benefits', vendor: 'ADP Payroll', amount: 26000, isCashPaid: true, location: 'Chicago Plant', notes: 'Monthly payroll' },
    { ...base, id: 'exp_10', date: '2026-10-31', category: 'Freight & Logistics', vendor: 'Apex Freight Line', amount: 7100, isCashPaid: true, location: 'Dallas Distribution Hub', notes: 'Higher order volume shipping' },
    { ...base, id: 'exp_11', date: '2026-11-28', category: 'Payroll & Benefits', vendor: 'ADP Payroll', amount: 31200, isCashPaid: true, location: 'Chicago Plant', notes: 'Includes overtime from delayed alloy deliveries' },
    { ...base, id: 'exp_12', date: '2026-11-29', category: 'Freight & Logistics', vendor: 'AirExpedite Cargo', amount: 15800, isCashPaid: true, location: 'Dallas Distribution Hub', notes: 'Emergency air freight to cover Nordic Alloys delay' },
    { ...base, id: 'exp_13', date: '2026-11-30', category: 'Facility & Utilities', vendor: 'Midwest Industrial REIT', amount: 9100, isCashPaid: true, location: 'Chicago Plant', notes: 'Winter heating & facility lease' },
  ];

  const invoices = [
    { ...base, id: 'inv_101', invoiceNumber: 'INV-2026-101', type: 'RECEIVABLE' as const, counterparty: 'Gulf Coast PetroChem', issueDate: '2026-09-10', dueDate: '2026-10-10', amount: 28500, paidAmount: 0, status: 'OVERDUE' as const },
    { ...base, id: 'inv_102', invoiceNumber: 'INV-2026-102', type: 'RECEIVABLE' as const, counterparty: 'Atlantic Marine Engineering', issueDate: '2026-10-22', dueDate: '2026-11-21', amount: 45280, paidAmount: 15000, status: 'OVERDUE' as const },
    { ...base, id: 'inv_103', invoiceNumber: 'INV-2026-103', type: 'RECEIVABLE' as const, counterparty: 'Midwest Energy Systems', issueDate: '2026-11-18', dueDate: '2026-12-18', amount: 26000, paidAmount: 0, status: 'OPEN' as const },
    { ...base, id: 'inv_201', invoiceNumber: 'AP-2026-201', type: 'PAYABLE' as const, counterparty: 'Nordic Alloys & Forgings', issueDate: '2026-11-05', dueDate: '2026-12-05', amount: 34200, paidAmount: 0, status: 'OPEN' as const },
    { ...base, id: 'inv_202', invoiceNumber: 'AP-2026-202', type: 'PAYABLE' as const, counterparty: 'AirExpedite Cargo', issueDate: '2026-11-29', dueDate: '2026-12-14', amount: 15800, paidAmount: 0, status: 'OPEN' as const },
  ];

  const inventory = [
    { ...base, id: 'inv_v400', productId: 'prod_v400', sku: 'VLV-400', productName: 'High-Pressure Flow Valve V400', warehouse: 'Chicago Plant', quantityOnHand: 28, reorderThreshold: 60, unitCost: 235, daysInStock: 12 },
    { ...base, id: 'inv_act2', productId: 'prod_act2', sku: 'ACT-210', productName: 'Smart Servo Actuator A210', warehouse: 'Dallas Distribution Hub', quantityOnHand: 34, reorderThreshold: 45, unitCost: 410, daysInStock: 19 },
    { ...base, id: 'inv_thm9', productId: 'prod_thm9', sku: 'THM-090', productName: 'Industrial Thermal Sensor T90', warehouse: 'Dallas Distribution Hub', quantityOnHand: 310, reorderThreshold: 120, unitCost: 78, daysInStock: 26 },
    { ...base, id: 'inv_hyd5', productId: 'prod_hyd5', sku: 'HYD-550', productName: 'Hydraulic Quick Coupling H550', warehouse: 'Chicago Plant', quantityOnHand: 42, reorderThreshold: 80, unitCost: 82, daysInStock: 14 },
    { ...base, id: 'inv_flt1', productId: 'prod_flt1', sku: 'FLT-120', productName: 'Inline Particulate Filter F120', warehouse: 'Chicago Plant', quantityOnHand: 490, reorderThreshold: 90, unitCost: 69, daysInStock: 112 },
  ];

  const inventoryMovements = [
    { ...base, id: 'mov_1', productId: 'prod_v400', sku: 'VLV-400', date: '2026-11-18', type: 'OUTBOUND' as const, quantity: 58, warehouse: 'Chicago Plant', reference: 'Sale to Midwest Energy Systems' },
    { ...base, id: 'mov_2', productId: 'prod_thm9', sku: 'THM-090', date: '2026-11-06', type: 'OUTBOUND' as const, quantity: 195, warehouse: 'Dallas Distribution Hub', reference: 'Sale to Cascade Automation Inc.' },
    { ...base, id: 'mov_3', productId: 'prod_act2', sku: 'ACT-210', date: '2026-11-02', type: 'INBOUND' as const, quantity: 40, warehouse: 'Dallas Distribution Hub', reference: 'PO-2026-884 Received' },
  ];

  const purchaseOrders = [
    { ...base, id: 'po_1', poNumber: 'PO-2026-901', supplierId: 'sup_nordic', supplierName: 'Nordic Alloys & Forgings', sku: 'VLV-400', quantity: 150, totalCost: 35250, orderDate: '2026-11-01', expectedDate: '2026-11-19', status: 'DELAYED' as const },
    { ...base, id: 'po_2', poNumber: 'PO-2026-905', supplierId: 'sup_kestrel', supplierName: 'Kestrel Micro-Electronics', sku: 'ACT-210', quantity: 60, totalCost: 24600, orderDate: '2026-11-22', expectedDate: '2026-12-06', status: 'IN_TRANSIT' as const },
  ];

  const operationsTasks = [
    { ...base, id: 'ops_1', processName: 'Forging Incoming QC Inspection', department: 'Quality Assurance', assignee: 'R. Patel', dueDate: '2026-11-24', cycleTimeHours: 38, costImpact: 4200, failureCount: 3, isRepetitive: true, status: 'BLOCKED' as const },
    { ...base, id: 'ops_2', processName: 'Manual Invoice Reconciliation Batch', department: 'Finance Ops', assignee: 'L. Chen', dueDate: '2026-11-28', cycleTimeHours: 16, costImpact: 1850, failureCount: 1, isRepetitive: true, status: 'DELAYED' as const },
    { ...base, id: 'ops_3', processName: 'Dallas Hub Pick & Pack Dispatch', department: 'Fulfillment', assignee: 'M. Torres', dueDate: '2026-12-03', cycleTimeHours: 6, costImpact: 900, failureCount: 0, isRepetitive: false, status: 'ON_TRACK' as const },
    { ...base, id: 'ops_4', processName: 'Weekly Reorder Threshold Audit', department: 'Supply Chain', assignee: 'K. Vance', dueDate: '2026-12-01', cycleTimeHours: 11, costImpact: 2400, failureCount: 2, isRepetitive: true, status: 'DELAYED' as const },
  ];

  const insights = [
    {
      ...base,
      id: 'ins_1',
      title: 'November Operating Loss Driven by Expedited Freight & Overtime',
      description: 'Operating profit turned negative in 2026-11 (-$13,155) as revenue dipped 29.6% vs October while Freight & Logistics jumped to $15,800 and Payroll rose to $31,200.',
      evidence: '2026-11 sales: $79,175 vs 2026-10: $112,560; 2026-11 expenses: $56,100 vs 2026-10: $33,100.',
      sourcePeriod: '2026-11',
      affectedMetric: 'Operating Profit',
      severity: 'CRITICAL' as const,
      suggestedAction: 'Review expedited air freight usage and qualify a backup alloy supplier for VLV-400.',
      reviewed: false,
      resolved: false,
    },
    {
      ...base,
      id: 'ins_2',
      title: 'Three Core SKUs Below Reorder Threshold (VLV-400, ACT-210, HYD-550)',
      description: 'VLV-400 has only 28 units on hand (threshold: 60), ACT-210 has 34 (threshold: 45), and HYD-550 has 42 (threshold: 80).',
      evidence: 'Inventory records show 104 total units across 3 SKUs vs 185 combined reorder thresholds.',
      sourcePeriod: 'Current Snapshot',
      affectedMetric: 'Inventory Availability',
      severity: 'HIGH' as const,
      suggestedAction: 'Expedite PO-2026-901 and issue replenishment orders for ACT-210 and HYD-550.',
      reviewed: false,
      resolved: false,
    },
    {
      ...base,
      id: 'ins_3',
      title: 'Nordic Alloys & Forgings Delivery Reliability Drop (74% On-Time)',
      description: 'Nordic Alloys missed 4 deliveries with an 18-day average lead time, directly delaying PO-2026-901 for VLV-400.',
      evidence: 'Supplier record sup_nordic: 74% on-time rate, 4 missed deliveries; PO-2026-901 status DELAYED.',
      sourcePeriod: '2026-06 to 2026-11',
      affectedMetric: 'Supplier On-Time Rate',
      severity: 'HIGH' as const,
      suggestedAction: 'Split VLV-400 raw alloy volume with a secondary qualified supplier.',
      reviewed: false,
      resolved: false,
    },
    {
      ...base,
      id: 'ins_4',
      title: 'Two Enterprise Customers Show Retention Risk & Overdue Receivables',
      description: 'Gulf Coast PetroChem has $28,500 overdue since 2026-10-10 and no orders since July; Atlantic Marine has $30,280 overdue.',
      evidence: 'Invoices INV-2026-101 ($28,500) and INV-2026-102 ($30,280 remaining) marked OVERDUE.',
      sourcePeriod: '2026-10 to 2026-11',
      affectedMetric: 'Outstanding Receivables',
      severity: 'MEDIUM' as const,
      suggestedAction: 'Assign account outreach for Gulf Coast PetroChem and trigger AR follow-up on overdue invoices.',
      reviewed: false,
      resolved: false,
    },
  ];

  const businessRelationships = [
    {
      ...base,
      id: 'rel_1',
      sourceType: 'Supplier',
      sourceId: 'sup_nordic',
      sourceLabel: 'Nordic Alloys & Forgings',
      targetType: 'Inventory',
      targetId: 'inv_v400',
      targetLabel: 'VLV-400 Stock (Chicago)',
      relationshipType: 'SUPPLIES_WITH_DELAY_RISK',
      evidence: '74% on-time rate; PO-2026-901 (150 units) delayed past 2026-11-19.',
      strength: 0.9,
    },
    {
      ...base,
      id: 'rel_2',
      sourceType: 'Inventory',
      sourceId: 'inv_v400',
      sourceLabel: 'VLV-400 Stock (Chicago)',
      targetType: 'Product',
      targetId: 'prod_v400',
      targetLabel: 'High-Pressure Flow Valve V400',
      relationshipType: 'CONSTRAINS_FULFILLMENT',
      evidence: 'Stock dropped to 28 units vs 60 reorder threshold; Nov V400 units fell to 58 vs 98 in Oct.',
      strength: 0.85,
    },
    {
      ...base,
      id: 'rel_3',
      sourceType: 'Supplier',
      sourceId: 'sup_nordic',
      sourceLabel: 'Nordic Alloys & Forgings',
      targetType: 'Expense',
      targetId: 'exp_12',
      targetLabel: 'Expedited Freight & Overtime',
      relationshipType: 'CORRELATED_COST_SPIKE',
      evidence: 'Nov emergency air freight ($15,800) & plant overtime recorded during alloy delay.',
      strength: 0.8,
    },
    {
      ...base,
      id: 'rel_4',
      sourceType: 'Product',
      sourceId: 'prod_v400',
      sourceLabel: 'High-Pressure Flow Valve V400',
      targetType: 'Customer',
      targetId: 'cust_gulf',
      targetLabel: 'Gulf Coast PetroChem',
      relationshipType: 'AFFECTS_RETENTION',
      evidence: 'Customer logged negative feedback citing 9-day V400 shipment delay; no orders since July.',
      strength: 0.78,
    },
    {
      ...base,
      id: 'rel_5',
      sourceType: 'Product',
      sourceId: 'prod_thm9',
      sourceLabel: 'Industrial Thermal Sensor T90',
      targetType: 'Customer',
      targetId: 'cust_cascade',
      targetLabel: 'Cascade Automation Inc.',
      relationshipType: 'HIGH_MARGIN_GROWTH',
      evidence: '63.7% gross margin; Cascade placed 4 repeat orders totaling $187,765.',
      strength: 0.92,
    },
    {
      ...base,
      id: 'rel_6',
      sourceType: 'Process',
      sourceId: 'ops_1',
      sourceLabel: 'Forging Incoming QC Inspection',
      targetType: 'Location',
      targetId: 'loc_chicago',
      targetLabel: 'Chicago Plant',
      relationshipType: 'BOTTLENECK_PROCESS',
      evidence: '38h cycle time, 3 failures, BLOCKED status delaying downstream assembly.',
      strength: 0.88,
    },
  ];

  return {
    profile,
    suppliers,
    products,
    customers,
    sales,
    expenses,
    invoices,
    inventory,
    inventoryMovements,
    purchaseOrders,
    operationsTasks,
    insights,
    businessRelationships,
  };
}
