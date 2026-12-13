import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type {
  CompanyPortfolioMetricSnapshot,
  Portfolio,
  PortfolioAuditLog,
  PortfolioComparison,
  PortfolioInsight,
  PortfolioMember,
  PortfolioReport,
  PortfolioRole,
  PortfolioWorkspaceAccess,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  createWorkspace,
  fetchWorkspaceDataset,
  makeId,
  writeAuditLog,
} from './workspaceService';

export interface PortfolioBundle {
  portfolio: Portfolio;
  members: PortfolioMember[];
  workspaceAccess: PortfolioWorkspaceAccess[];
  reports: PortfolioReport[];
  comparisons: PortfolioComparison[];
  insights: PortfolioInsight[];
  auditLogs: PortfolioAuditLog[];
}

export async function fetchUserPortfolios(uid: string): Promise<Portfolio[]> {
  const path = 'portfolios';
  try {
    const q = query(collection(db, 'portfolios'), where('authorizedUids', 'array-contains', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Portfolio);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchPortfolioBundle(portfolioId: string, uid: string): Promise<PortfolioBundle> {
  const path = `portfolios/${portfolioId}`;
  try {
    const pSnap = await getDoc(doc(db, 'portfolios', portfolioId));
    if (!pSnap.exists()) {
      throw new Error(`Portfolio "${portfolioId}" not found.`);
    }
    const portfolio = pSnap.data() as Portfolio;

    const readSub = async <T>(sub: string, maxRows = 100): Promise<T[]> => {
      const subPath = `portfolios/${portfolioId}/${sub}`;
      try {
        const q = query(
          collection(db, 'portfolios', portfolioId, sub),
          where('authorizedUids', 'array-contains', uid),
          limit(maxRows),
        );
        const snap = await getDocs(q);
        return snap.docs.map((d) => d.data() as T);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, subPath);
      }
    };

    const [members, workspaceAccess, reports, comparisons, insights, auditLogs] = await Promise.all([
      readSub<PortfolioMember>('portfolioMembers', 50),
      readSub<PortfolioWorkspaceAccess>('portfolioWorkspaceAccess', 50),
      readSub<PortfolioReport>('portfolioReports', 50),
      readSub<PortfolioComparison>('portfolioComparisons', 50),
      readSub<PortfolioInsight>('portfolioInsights', 100),
      readSub<PortfolioAuditLog>('portfolioAuditLogs', 100),
    ]);

    return {
      portfolio,
      members,
      workspaceAccess,
      reports,
      comparisons,
      insights,
      auditLogs,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function writePortfolioAuditLog(
  portfolio: Pick<Portfolio, 'id' | 'ownerId' | 'authorizedUids'>,
  user: User,
  actionType: string,
  targetEntity: string,
  summary: string,
): Promise<void> {
  const logId = makeId('paud');
  const path = `portfolios/${portfolio.id}/portfolioAuditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'portfolios', portfolio.id, 'portfolioAuditLogs', logId), {
      id: logId,
      portfolioId: portfolio.id,
      ownerId: portfolio.ownerId,
      authorizedUids: portfolio.authorizedUids,
      actorUid: user.uid,
      actorEmail: (user.email || '').slice(0, 256),
      actionType: actionType.slice(0, 80),
      targetEntity: targetEntity.slice(0, 128),
      summary: summary.slice(0, 2000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createPortfolio(
  user: User,
  input: {
    name: string;
    description?: string;
    baseCurrency: string;
    reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
    exchangeRates?: Record<string, number>;
    fxMethodologyNote?: string;
    isDemo?: boolean;
  },
): Promise<Portfolio> {
  const portfolioId = makeId(input.isDemo ? 'pf_demo' : 'pf');
  const path = `portfolios/${portfolioId}`;
  const batch = writeBatch(db);
  const baseCur = (input.baseCurrency || 'USD').trim().toUpperCase().slice(0, 12);

  const portfolioDoc: Omit<Portfolio, 'createdAt' | 'updatedAt'> = {
    id: portfolioId,
    name: input.name.trim().slice(0, 140),
    description: (input.description || '').trim().slice(0, 1000),
    baseCurrency: baseCur,
    reportingPeriod: input.reportingPeriod,
    exchangeRates: input.exchangeRates || { [baseCur]: 1 },
    fxMethodologyNote: (
      input.fxMethodologyNote ||
      `Period-end documented portfolio rates relative to ${baseCur}. Currencies without explicit rates are excluded from consolidation.`
    ).slice(0, 600),
    ownerId: user.uid,
    authorizedUids: [user.uid],
    isDemo: Boolean(input.isDemo),
  };

  batch.set(doc(db, 'portfolios', portfolioId), {
    ...portfolioDoc,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Self-bootstrap PORTFOLIO_OWNER in the exact same batch (validated by getAfter rule)
  batch.set(doc(db, 'portfolios', portfolioId, 'portfolioMembers', user.uid), {
    uid: user.uid,
    portfolioId,
    ownerId: user.uid,
    authorizedUids: [user.uid],
    email: user.email || '',
    displayName: (user.displayName || user.email || 'Portfolio Owner').slice(0, 120),
    role: 'PORTFOLIO_OWNER' as PortfolioRole,
    assignedWorkspaceIds: [],
    status: 'ACTIVE',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await writePortfolioAuditLog(
      portfolioDoc,
      user,
      'PORTFOLIO_CREATED',
      portfolioId,
      `Created portfolio "${portfolioDoc.name}" (${baseCur}, ${portfolioDoc.reportingPeriod}).`,
    );
    return portfolioDoc;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function linkWorkspaceToPortfolio(
  portfolio: Portfolio,
  user: User,
  workspace: Workspace,
  dataset: WorkspaceDataset,
): Promise<void> {
  const path = `portfolios/${portfolio.id}/portfolioWorkspaceAccess/${workspace.id}`;
  const currency = (dataset.profile?.currency || workspace.currency || 'USD').toUpperCase().slice(0, 12);
  const reportingPeriod = dataset.profile?.reportingPeriod || 'Monthly';
  const industry = (dataset.profile?.industry || workspace.industry || 'General').slice(0, 64);

  const authSet = new Set<string>([...portfolio.authorizedUids, user.uid]);
  const allowedSet = new Set<string>([...portfolio.authorizedUids, user.uid]);

  try {
    await setDoc(doc(db, 'portfolios', portfolio.id, 'portfolioWorkspaceAccess', workspace.id), {
      id: workspace.id,
      portfolioId: portfolio.id,
      workspaceId: workspace.id,
      workspaceName: (dataset.profile?.businessName || workspace.name).slice(0, 160),
      industry,
      currency,
      reportingPeriod,
      ...(dataset.profile?.employeeCount ? { employeeCount: dataset.profile.employeeCount } : {}),
      ownerId: portfolio.ownerId,
      authorizedUids: Array.from(authSet),
      allowedUids: Array.from(allowedSet),
      status: 'ACTIVE',
      addedByUid: user.uid,
      isDemo: Boolean(workspace.isDemo),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writePortfolioAuditLog(
      portfolio,
      user,
      'WORKSPACE_LINKED',
      workspace.id,
      `Linked workspace "${workspace.name}" (${currency}, ${reportingPeriod}) to portfolio "${portfolio.name}".`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updatePortfolioWorkspaceLinkStatus(
  portfolio: Portfolio,
  user: User,
  workspaceId: string,
  status: 'ACTIVE' | 'REVOKED',
): Promise<void> {
  const path = `portfolios/${portfolio.id}/portfolioWorkspaceAccess/${workspaceId}`;
  try {
    await updateDoc(doc(db, 'portfolios', portfolio.id, 'portfolioWorkspaceAccess', workspaceId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await writePortfolioAuditLog(
      portfolio,
      user,
      status === 'REVOKED' ? 'WORKSPACE_ACCESS_REVOKED' : 'WORKSPACE_ACCESS_RESTORED',
      workspaceId,
      `${status === 'REVOKED' ? 'Revoked' : 'Restored'} access for workspace "${workspaceId}" in portfolio "${portfolio.name}".`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePortfolioSettings(
  portfolio: Portfolio,
  user: User,
  updates: {
    baseCurrency: string;
    reportingPeriod: 'Monthly' | 'Quarterly' | 'Annual';
    exchangeRates: Record<string, number>;
    fxMethodologyNote: string;
  },
): Promise<void> {
  const path = `portfolios/${portfolio.id}`;
  try {
    await updateDoc(doc(db, 'portfolios', portfolio.id), {
      baseCurrency: updates.baseCurrency.trim().toUpperCase().slice(0, 12),
      reportingPeriod: updates.reportingPeriod,
      exchangeRates: updates.exchangeRates,
      fxMethodologyNote: updates.fxMethodologyNote.trim().slice(0, 600),
      updatedAt: serverTimestamp(),
    });
    await writePortfolioAuditLog(
      portfolio,
      user,
      'PORTFOLIO_SETTINGS_UPDATED',
      portfolio.id,
      `Updated portfolio base currency (${updates.baseCurrency}), period (${updates.reportingPeriod}), and documented FX rates.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePortfolioMemberRoleOrStatus(
  portfolio: Portfolio,
  user: User,
  memberUid: string,
  updates: {
    role: PortfolioRole;
    assignedWorkspaceIds: string[];
    status: 'ACTIVE' | 'REVOKED';
  },
): Promise<void> {
  const path = `portfolios/${portfolio.id}/portfolioMembers/${memberUid}`;
  try {
    await updateDoc(doc(db, 'portfolios', portfolio.id, 'portfolioMembers', memberUid), {
      role: updates.role,
      assignedWorkspaceIds: updates.assignedWorkspaceIds.slice(0, 30),
      status: updates.status,
      updatedAt: serverTimestamp(),
    });
    await writePortfolioAuditLog(
      portfolio,
      user,
      'PORTFOLIO_MEMBER_UPDATED',
      memberUid,
      `Updated portfolio member ${memberUid}: role=${updates.role}, status=${updates.status}, assigned=${updates.assignedWorkspaceIds.length} workspaces.`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function savePortfolioEvaluationArtifacts(
  portfolio: Portfolio,
  user: User,
  report: Omit<PortfolioReport, 'id' | 'ownerId' | 'authorizedUids' | 'createdBy' | 'createdAt' | 'updatedAt'>,
  insights: Array<Omit<PortfolioInsight, 'id' | 'ownerId' | 'authorizedUids' | 'createdAt' | 'updatedAt'>>,
  comparison?: {
    title: string;
    workspaceIds: string[];
    normalizedBy: 'NONE' | 'REVENUE_RATIO' | 'PER_EMPLOYEE';
    snapshots: CompanyPortfolioMetricSnapshot[];
  },
): Promise<void> {
  const batch = writeBatch(db);
  const reportId = makeId('prep');
  const path = `portfolios/${portfolio.id}/portfolioReports/${reportId}`;

  batch.set(doc(db, 'portfolios', portfolio.id, 'portfolioReports', reportId), {
    ...report,
    id: reportId,
    portfolioId: portfolio.id,
    ownerId: portfolio.ownerId,
    authorizedUids: portfolio.authorizedUids,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const ins of insights.slice(0, 12)) {
    const insId = makeId('pins');
    batch.set(doc(db, 'portfolios', portfolio.id, 'portfolioInsights', insId), {
      ...ins,
      id: insId,
      portfolioId: portfolio.id,
      ownerId: portfolio.ownerId,
      authorizedUids: portfolio.authorizedUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (comparison) {
    const cmpId = makeId('pcmp');
    batch.set(doc(db, 'portfolios', portfolio.id, 'portfolioComparisons', cmpId), {
      id: cmpId,
      portfolioId: portfolio.id,
      ownerId: portfolio.ownerId,
      authorizedUids: portfolio.authorizedUids,
      title: comparison.title.slice(0, 200),
      workspaceIds: comparison.workspaceIds.slice(0, 30),
      normalizedBy: comparison.normalizedBy,
      metricsSnapshot: comparison.snapshots.slice(0, 30),
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    await writePortfolioAuditLog(
      portfolio,
      user,
      'PORTFOLIO_REPORT_SAVED',
      reportId,
      `Saved consolidated report (${report.includedWorkspaceIds.length} included, ${report.excludedWorkspaces.length} excluded) + ${insights.length} cross-company insight(s).`,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadPortfolioWorkspaceDatasets(
  workspaceAccessList: PortfolioWorkspaceAccess[],
  uid: string,
): Promise<Array<{ access: PortfolioWorkspaceAccess; dataset: WorkspaceDataset }>> {
  const active = workspaceAccessList.filter(
    (a) => a.status === 'ACTIVE' && a.allowedUids.includes(uid),
  );
  const results = await Promise.all(
    active.map(async (access) => {
      try {
        const dataset = await fetchWorkspaceDataset(access.workspaceId, uid);
        return { access, dataset };
      } catch {
        return null;
      }
    }),
  );
  return results.filter((r): r is { access: PortfolioWorkspaceAccess; dataset: WorkspaceDataset } => r !== null);
}

/**
 * Provisions a clearly labeled Multi-Company Demo Portfolio containing 4 independent synthetic companies
 * across Retail (USD, Monthly), Manufacturing (USD, Monthly), Logistics (EUR, Monthly — demonstrating FX conversion),
 * and E-commerce (GBP, Quarterly — demonstrating incompatible reporting period exclusion).
 */
export async function createDemoPortfolioBundle(user: User): Promise<{
  portfolio: Portfolio;
  workspaces: Workspace[];
}> {
  const demoSpecs: Array<{
    name: string;
    industry: 'Retail' | 'Manufacturing' | 'Logistics' | 'E-commerce';
    currency: string;
    reportingPeriod: 'Monthly' | 'Quarterly';
    employeeCount: number;
    revBase: number;
    expBase: number;
    onTimeRate: number;
    overdueAr: number;
    delayedTaskCount: number;
    lowStockSku: string;
  }> = [
    {
      name: 'UrbanThread Apparel (Demo)',
      industry: 'Retail',
      currency: 'USD',
      reportingPeriod: 'Monthly',
      employeeCount: 36,
      revBase: 54000,
      expBase: 28000,
      onTimeRate: 83,
      overdueAr: 14500,
      delayedTaskCount: 2,
      lowStockSku: 'JKT-104',
    },
    {
      name: 'Apex Precision Manufacturing (Demo)',
      industry: 'Manufacturing',
      currency: 'USD',
      reportingPeriod: 'Monthly',
      employeeCount: 52,
      revBase: 78000,
      expBase: 36500,
      onTimeRate: 76,
      overdueAr: 32000,
      delayedTaskCount: 2,
      lowStockSku: 'VLV-400',
    },
    {
      name: 'EuroFreight ColdChain GmbH (Demo)',
      industry: 'Logistics',
      currency: 'EUR',
      reportingPeriod: 'Monthly',
      employeeCount: 28,
      revBase: 46000,
      expBase: 26800,
      onTimeRate: 85,
      overdueAr: 11200,
      delayedTaskCount: 1,
      lowStockSku: 'PAL-880',
    },
    {
      name: 'Thames Direct Commerce Ltd (Demo)',
      industry: 'E-commerce',
      currency: 'GBP',
      reportingPeriod: 'Quarterly',
      employeeCount: 19,
      revBase: 61000,
      expBase: 29500,
      onTimeRate: 94,
      overdueAr: 0,
      delayedTaskCount: 0,
      lowStockSku: 'KIT-220',
    },
  ];

  const portfolio = await createPortfolio(user, {
    name: 'Global Holdings Executive Portfolio (Demo)',
    description:
      'Synthetic multi-company demonstration portfolio comparing Retail (USD), Manufacturing (USD), European Logistics (EUR converted at 1.09 USD/EUR), and UK E-commerce (GBP Quarterly — excluded from monthly consolidation to prevent period distortion).',
    baseCurrency: 'USD',
    reportingPeriod: 'Monthly',
    exchangeRates: { USD: 1, EUR: 1.09 },
    fxMethodologyNote:
      'EUR translated to USD at documented rate 1.09. GBP excluded from monthly USD rollup because Thames Direct reports Quarterly.',
    isDemo: true,
  });

  const createdWorkspaces: Workspace[] = [];

  for (const spec of demoSpecs) {
    const ws = await createWorkspace(user, spec.name, true);
    const authUids = [user.uid];
    const base = { workspaceId: ws.id, ownerId: user.uid, authorizedUids: authUids };

    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', ws.id, 'businessProfiles', 'profile_main'), {
      ...base,
      id: 'profile_main',
      businessName: spec.name,
      industry: spec.industry,
      businessType: 'Multi-Company Portfolio Subsidiary (Synthetic Demo)',
      country: spec.currency === 'EUR' ? 'Germany' : spec.currency === 'GBP' ? 'United Kingdom' : 'United States',
      currency: spec.currency,
      timezone: 'UTC',
      employeeCount: spec.employeeCount,
      description: `Synthetic demonstration company in ${spec.industry} (${spec.currency}, ${spec.reportingPeriod}).`,
      mainProductsOrServices: `${spec.industry} Core Line`,
      operationalLocations: ['Primary Hub'],
      reportingPeriod: spec.reportingPeriod,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'workspaces', ws.id), {
      onboardingCompleted: true,
      industry: spec.industry,
      currency: spec.currency,
      updatedAt: serverTimestamp(),
    });

    const supId = makeId('sup');
    batch.set(doc(db, 'workspaces', ws.id, 'suppliers', supId), {
      ...base,
      id: supId,
      name: `${spec.industry} Primary Vendor (Demo)`,
      category: 'Core Supply',
      avgLeadTimeDays: spec.onTimeRate < 85 ? 16 : 7,
      onTimeRate: spec.onTimeRate,
      missedDeliveries: spec.onTimeRate < 86 ? 2 : 0,
      region: spec.currency === 'EUR' ? 'EU' : 'North America',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const prodId = makeId('prod');
    batch.set(doc(db, 'workspaces', ws.id, 'products', prodId), {
      ...base,
      id: prodId,
      sku: spec.lowStockSku,
      name: `${spec.industry} Flagship Unit`,
      category: spec.industry,
      unitPrice: 250,
      unitCost: 130,
      supplierId: supId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const custId = makeId('cust');
    batch.set(doc(db, 'workspaces', ws.id, 'customers', custId), {
      ...base,
      id: custId,
      name: `${spec.industry} Enterprise Client`,
      segment: 'Enterprise',
      region: 'Core',
      feedbackSentiment: spec.onTimeRate < 85 ? 'Negative' : 'Positive',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 3 months of sales + expenses
    const months = ['2026-09-15', '2026-10-15', '2026-11-15'];
    months.forEach((dt, idx) => {
      const sId = makeId('sale');
      const rev = Math.round(spec.revBase * (0.94 + idx * 0.05));
      const cogs = Math.round(rev * 0.52);
      batch.set(doc(db, 'workspaces', ws.id, 'sales', sId), {
        ...base,
        id: sId,
        date: dt,
        productId: prodId,
        productName: `${spec.industry} Flagship Unit`,
        customerId: custId,
        customerName: `${spec.industry} Enterprise Client`,
        region: 'Core',
        quantity: Math.round(rev / 250),
        grossAmount: rev,
        discount: 0,
        returns: 0,
        netRevenue: rev,
        cogs,
        paymentStatus: 'PAID',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const eId = makeId('exp');
      const exp = Math.round(spec.expBase * (idx === 2 ? 1.08 : 0.98));
      batch.set(doc(db, 'workspaces', ws.id, 'expenses', eId), {
        ...base,
        id: eId,
        date: dt,
        category: 'Payroll & Operations',
        vendor: 'Operating Vendor',
        amount: exp,
        isCashPaid: true,
        location: 'Primary Hub',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    const invItemId = makeId('inv');
    batch.set(doc(db, 'workspaces', ws.id, 'inventory', invItemId), {
      ...base,
      id: invItemId,
      productId: prodId,
      sku: spec.lowStockSku,
      productName: `${spec.industry} Flagship Unit`,
      warehouse: 'Primary Hub',
      quantityOnHand: spec.onTimeRate < 88 ? 22 : 180,
      reorderThreshold: 55,
      unitCost: 130,
      daysInStock: 18,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (spec.overdueAr > 0) {
      const invId = makeId('invr');
      batch.set(doc(db, 'workspaces', ws.id, 'invoices', invId), {
        ...base,
        id: invId,
        invoiceNumber: `INV-${ws.id.slice(-4)}`,
        type: 'RECEIVABLE',
        counterparty: `${spec.industry} Enterprise Client`,
        issueDate: '2026-09-20',
        dueDate: '2026-10-20',
        amount: spec.overdueAr,
        paidAmount: 0,
        status: 'OVERDUE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (let t = 0; t < spec.delayedTaskCount; t++) {
      const tId = makeId('ops');
      batch.set(doc(db, 'workspaces', ws.id, 'operationsTasks', tId), {
        ...base,
        id: tId,
        processName: `${spec.industry} Fulfillment Check #${t + 1}`,
        department: 'Operations',
        assignee: 'Ops Lead',
        dueDate: '2026-11-28',
        cycleTimeHours: 24 + t * 8,
        costImpact: 1400,
        failureCount: 2,
        isRepetitive: true,
        status: t === 0 ? 'BLOCKED' : 'DELAYED',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    await writeAuditLog(
      ws.id,
      user,
      authUids,
      'DEMO_PORTFOLIO_COMPANY_SEEDED',
      ws.id,
      `Seeded demo subsidiary "${spec.name}" (${spec.industry}, ${spec.currency}, ${spec.reportingPeriod}).`,
    );

    const hydratedWs: Workspace = {
      ...ws,
      onboardingCompleted: true,
      industry: spec.industry,
      currency: spec.currency,
    };
    createdWorkspaces.push(hydratedWs);

    // Link workspace to portfolio
    await linkWorkspaceToPortfolio(portfolio, user, hydratedWs, {
      profile: {
        ...base,
        id: 'profile_main',
        businessName: spec.name,
        industry: spec.industry,
        businessType: 'Multi-Company Portfolio Subsidiary',
        country: 'Global',
        currency: spec.currency,
        timezone: 'UTC',
        employeeCount: spec.employeeCount,
        description: '',
        mainProductsOrServices: '',
        operationalLocations: [],
        reportingPeriod: spec.reportingPeriod,
      },
      products: [],
      customers: [],
      suppliers: [],
      sales: [],
      expenses: [],
      invoices: [],
      inventory: [],
      inventoryMovements: [],
      purchaseOrders: [],
      operationsTasks: [],
      imports: [],
      scenarios: [],
      forecasts: [],
      insights: [],
      agentRuns: [],
      recommendations: [],
      auditLogs: [],
      businessRelationships: [],
    });
  }

  return { portfolio, workspaces: createdWorkspaces };
}
