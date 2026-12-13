import type {
  AuditLog,
  BusinessEvent,
  GlobalSearchResultItem,
  UnifiedNotificationItem,
  WorkspaceDataset,
} from '../types/nexus';
import type { NavRoute } from '../components/LayoutShell';

export function buildGlobalSearchResults(
  dataset: WorkspaceDataset,
  navItems: Array<{ id: NavRoute; label: string }>,
  query: string,
): GlobalSearchResultItem[] {
  const q = query.trim().toLowerCase();
  const out: GlobalSearchResultItem[] = [];

  for (const item of navItems) {
    if (!q || item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q)) {
      out.push({
        id: `nav_${item.id}`,
        kind: 'NAVIGATION',
        title: item.label,
        subtitle: `Go to ${item.label} module`,
        targetRoute: item.id,
      });
    }
  }

  for (const p of dataset.products || []) {
    const text = `${p.name} ${p.sku} ${p.category || ''}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `prod_${p.id}`,
        kind: 'PRODUCT',
        title: `${p.name} (${p.sku})`,
        subtitle: `Category: ${p.category || 'General'} · Unit Price ${p.unitPrice}`,
        targetRoute: 'inventory',
        kgFocusHint: p.name,
      });
    }
  }

  for (const c of dataset.customers || []) {
    const text = `${c.name} ${c.segment || ''} ${c.email || ''} ${c.region || ''}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `cust_${c.id}`,
        kind: 'CUSTOMER',
        title: c.name,
        subtitle: `${c.segment || 'Customer'} · Region ${c.region || 'Unspecified'}`,
        targetRoute: 'customers',
        kgFocusHint: c.name,
      });
    }
  }

  for (const s of dataset.suppliers || []) {
    const text = `${s.name} ${s.category || ''} ${s.region || ''}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `supp_${s.id}`,
        kind: 'SUPPLIER',
        title: s.name,
        subtitle: `Lead time ${s.avgLeadTimeDays}d · On-time ${Math.round(s.onTimeRate)}%`,
        targetRoute: 'operations',
        kgFocusHint: s.name,
      });
    }
  }

  for (const r of dataset.riskAlerts || []) {
    const text = `${r.title} ${r.category} ${r.severity} ${r.description}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `risk_${r.id}`,
        kind: 'RISK',
        title: `[${r.severity}] ${r.title}`,
        subtitle: `${r.category} · ${r.status} · Risk Score ${r.riskScore}/100`,
        targetRoute: 'risks',
        kgFocusHint: r.title,
      });
    }
  }

  for (const d of dataset.businessDecisions || []) {
    const text = `${d.title} ${d.category} ${d.status} ${d.problemStatement}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `dec_${d.id}`,
        kind: 'DECISION',
        title: d.title,
        subtitle: `${d.category} Decision · ${d.status} · ${d.decisionDate}`,
        targetRoute: 'decisions',
        kgFocusHint: d.title,
      });
    }
  }

  for (const w of dataset.workflowDefinitions || []) {
    const text = `${w.name} ${w.description} ${w.status}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `wf_${w.id}`,
        kind: 'WORKFLOW',
        title: w.name,
        subtitle: `Workflow v${w.version} · ${w.status}`,
        targetRoute: 'workflows',
      });
    }
  }

  for (const conn of dataset.connectors || []) {
    const text = `${conn.name} ${conn.providerId} ${conn.category}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `conn_${conn.id}`,
        kind: 'CONNECTOR',
        title: conn.name,
        subtitle: `${conn.category} Connector · ${conn.status}`,
        targetRoute: 'connectors',
      });
    }
  }

  for (const ent of (dataset.knowledgeEntities || []).filter((e) => e.status === 'ACTIVE')) {
    const text = `${ent.canonicalName} ${ent.entityType} ${(ent.aliases || []).join(' ')}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `kg_${ent.id}`,
        kind: 'KNOWLEDGE_ENTITY',
        title: `${ent.canonicalName} (${ent.entityType})`,
        subtitle: `Knowledge Graph entity · Confidence ${Math.round(ent.confidence * 100)}%`,
        targetRoute: 'knowledge',
        kgFocusHint: ent.canonicalName,
      });
    }
  }

  for (const inv of dataset.invoices || []) {
    const text = `${inv.invoiceNumber} ${inv.counterparty} ${inv.status} ${inv.type}`.toLowerCase();
    if (!q || text.includes(q)) {
      out.push({
        id: `inv_${inv.id}`,
        kind: 'INVOICE',
        title: `Invoice ${inv.invoiceNumber} — ${inv.counterparty}`,
        subtitle: `${inv.type} · ${inv.status} · Amount ${inv.amount}`,
        targetRoute: 'finance',
      });
    }
  }

  return out.slice(0, 40);
}

export function buildUnifiedNotifications(
  dataset: WorkspaceDataset,
  criticalRiskAlertsOnly = false,
): UnifiedNotificationItem[] {
  const items: UnifiedNotificationItem[] = [];

  for (const a of dataset.riskAlerts || []) {
    if (a.status === 'RESOLVED') continue;
    if (criticalRiskAlertsOnly && a.severity !== 'CRITICAL') continue;
    if (!criticalRiskAlertsOnly && a.severity !== 'CRITICAL' && a.severity !== 'HIGH') continue;
    items.push({
      id: `notif_risk_${a.id}`,
      kind: 'RISK_ALERT',
      severity: a.severity,
      title: a.title,
      summary: `${a.category} Risk (${a.riskScore}/100) — ${a.recommendedAction || a.description}`,
      targetRoute: 'risks',
      timestamp: a.timePeriod || '',
      sourceId: a.id,
    });
  }

  for (const appr of dataset.workflowApprovals || []) {
    if (appr.status !== 'PENDING' && appr.status !== 'CHANGES_REQUESTED') continue;
    items.push({
      id: `notif_wappr_${appr.id}`,
      kind: 'APPROVAL_WORKFLOW',
      severity: 'HIGH',
      title: appr.actionTitle,
      summary: `${appr.workflowName} · ${appr.reason}`,
      targetRoute: 'workflows',
      timestamp: appr.decidedAt || '',
      sourceId: appr.id,
    });
  }

  for (const rec of dataset.recommendations || []) {
    if (rec.status !== 'PENDING') continue;
    items.push({
      id: `notif_rec_${rec.id}`,
      kind: 'APPROVAL_RECOMMENDATION',
      severity: 'HIGH',
      title: rec.title,
      summary: `${rec.agentType} Agent proposal: ${rec.proposedAction || rec.rationale}`,
      targetRoute: 'agents',
      timestamp: '',
      sourceId: rec.id,
    });
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  for (const rev of dataset.decisionReviews || []) {
    if (rev.status === 'COMPLETED') continue;
    const isOverdue = rev.status === 'OVERDUE' || rev.scheduledDate <= todayIso;
    if (!isOverdue) continue;
    items.push({
      id: `notif_rev_${rev.id}`,
      kind: 'DECISION_REVIEW',
      severity: 'MEDIUM',
      title: `Decision Review Due: ${rev.decisionTitle}`,
      summary: `Scheduled follow-up (${rev.scheduledDate}) — compare actual KPIs against snapshot.`,
      targetRoute: 'decisions',
      timestamp: rev.scheduledDate,
      sourceId: rev.id,
    });
  }

  for (const conn of dataset.connectors || []) {
    if (conn.status !== 'ERROR' && conn.status !== 'AUTH_ERROR') continue;
    items.push({
      id: `notif_conn_${conn.id}`,
      kind: 'CONNECTOR_ERROR',
      severity: 'HIGH',
      title: `Connector Issue: ${conn.name}`,
      summary: conn.lastError || `${conn.providerId} requires authentication or sync inspection.`,
      targetRoute: 'connectors',
      timestamp: conn.lastSyncAt || '',
      sourceId: conn.id,
    });
  }

  for (const fact of dataset.knowledgeFacts || []) {
    if (fact.conflictStatus !== 'CONFLICTING') continue;
    items.push({
      id: `notif_kg_${fact.id}`,
      kind: 'KG_CONFLICT',
      severity: 'MEDIUM',
      title: `Conflicting Fact: ${fact.entityLabel}`,
      summary: `${fact.attributeKey} = "${fact.factValue}" conflicts with prior evidence.`,
      targetRoute: 'knowledge',
      timestamp: fact.validFrom || '',
      sourceId: fact.id,
    });
  }

  const sevRank: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  return items.sort((a, b) => {
    const diff = (sevRank[b.severity] || 0) - (sevRank[a.severity] || 0);
    if (diff !== 0) return diff;
    return b.timestamp.localeCompare(a.timestamp);
  });
}

export interface UnifiedActivityEntry {
  id: string;
  kind: 'EVENT' | 'AUDIT';
  title: string;
  detail: string;
  timestamp: string;
  badgeText: string;
}

export function buildUnifiedActivityFeed(dataset: WorkspaceDataset): UnifiedActivityEntry[] {
  const entries: UnifiedActivityEntry[] = [];

  for (const ev of (dataset.businessEvents || []) as BusinessEvent[]) {
    entries.push({
      id: `ev_${ev.id}`,
      kind: 'EVENT',
      title: `${ev.eventType} · ${ev.sourceEntity}`,
      detail:
        ev.reactionsTriggered.length > 0
          ? `Reactions: ${ev.reactionsTriggered.join(', ')}`
          : `Entity ${ev.sourceEntityId} (${ev.processingStatus})`,
      timestamp: ev.timestamp || '',
      badgeText: ev.processingStatus === 'DUPLICATE_IGNORED' ? 'DEDUPED' : 'EVENT',
    });
  }

  for (const log of (dataset.auditLogs || []) as AuditLog[]) {
    const ts =
      typeof log.createdAt === 'string'
        ? log.createdAt
        : typeof (log.createdAt as { toDate?: () => Date } | undefined)?.toDate === 'function'
          ? (log.createdAt as { toDate: () => Date }).toDate().toISOString()
          : '';
    entries.push({
      id: `aud_${log.id}`,
      kind: 'AUDIT',
      title: `${log.actionType} (${log.targetEntity})`,
      detail: `${log.actorEmail}: ${log.summary}`,
      timestamp: ts,
      badgeText: 'AUDIT',
    });
  }

  return entries
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 60);
}
