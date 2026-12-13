import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { Plus } from 'lucide-react';
import type { UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import { computeWorkspaceMetrics } from '../../server/engines/metricsEngine';
import { formatCurrency } from '../lib/industryConfig';
import { makeId, saveWorkspaceDocument, updateWorkspaceDocument, writeAuditLog } from '../lib/workspaceService';
import { InlineAgentPanel } from '../components/InlineAgentPanel';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
  onOpenKnowledgeGraph?: (entityHint?: string) => void;
}

export function InventoryIntelligencePage({
  workspace,
  user,
  role,
  dataset,
  onRefresh,
  onOpenKnowledgeGraph,
}: Props) {
  const currency = dataset.profile?.currency || workspace.currency || 'USD';
  const metrics = useMemo(() => computeWorkspaceMetrics(dataset), [dataset]);
  const canOperate = role !== 'VIEWER';

  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSku, setPoSku] = useState(dataset.inventory[0]?.sku || '');
  const [poSupplier, setPoSupplier] = useState(dataset.suppliers[0]?.name || '');
  const [poQty, setPoQty] = useState(50);
  const [poCost, setPoCost] = useState(5000);
  const [savingPo, setSavingPo] = useState(false);
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;
    const cleanSku = poSku.trim().slice(0, 64);
    const cleanSupplier = poSupplier.trim().slice(0, 200);
    const qty = Math.round(Number(poQty));
    const cost = Number(poCost);
    if (!cleanSku || !cleanSupplier) {
      setActionError('SKU and Supplier are required to create a purchase order.');
      return;
    }
    if (!Number.isFinite(qty) || qty < 1 || !Number.isFinite(cost) || cost < 0) {
      setActionError('Purchase order quantity must be >= 1 and total cost must be >= 0.');
      return;
    }

    setSavingPo(true);
    setActionError(null);
    try {
      const id = makeId('po');
      const poNumber = `PO-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;
      await saveWorkspaceDocument(workspace, 'purchaseOrders', id, {
        poNumber,
        supplierName: cleanSupplier,
        sku: cleanSku,
        quantity: qty,
        totalCost: cost,
        orderDate: new Date().toISOString().slice(0, 10),
        expectedDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
        status: 'ORDERED',
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'PURCHASE_ORDER_CREATED',
        id,
        `Created ${poNumber} for ${qty} units of ${cleanSku} from ${cleanSupplier}`,
      );
      setPoModalOpen(false);
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to create purchase order.');
    } finally {
      setSavingPo(false);
    }
  };

  const handleReceivePo = async (poId: string, poNumber: string) => {
    if (!canOperate) return;
    setReceivingPoId(poId);
    setActionError(null);
    try {
      await updateWorkspaceDocument(workspace.id, 'purchaseOrders', poId, {
        status: 'RECEIVED',
        receivedDate: new Date().toISOString().slice(0, 10),
      });
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        'PURCHASE_ORDER_RECEIVED',
        poId,
        `Marked purchase order ${poNumber} as RECEIVED`,
      );
      await onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to mark purchase order received.');
    } finally {
      setReceivingPoId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
            Inventory Intelligence
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            SKU stock levels, reorder alerts, stock aging, purchase orders, and supplier lead-time comparison.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onOpenKnowledgeGraph && (
            <button
              type="button"
              onClick={() => onOpenKnowledgeGraph(dataset.suppliers[0]?.name || 'Inventory')}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              Trace Supply Graph
            </button>
          )}
          {canOperate && (
            <button
              type="button"
              onClick={() => setPoModalOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 self-start cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Purchase Order
          </button>
          )}
        </div>
      </div>

      {actionError && (
        <div role="alert" className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200">
          {actionError}
        </div>
      )}

      {poModalOpen && (
        <form
          onSubmit={handleCreatePo}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div className="space-y-1">
            <label className="text-xs font-medium">SKU</label>
            <input
              type="text"
              required
              value={poSku}
              onChange={(e) => setPoSku(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Supplier</label>
            <input
              type="text"
              required
              value={poSupplier}
              onChange={(e) => setPoSupplier(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Quantity</label>
            <input
              type="number"
              min={1}
              value={poQty}
              onChange={(e) => setPoQty(Number(e.target.value))}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent tabular-nums"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Total Cost</label>
            <input
              type="number"
              min={0}
              value={poCost}
              onChange={(e) => setPoCost(Number(e.target.value))}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={savingPo}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
          >
            {savingPo ? 'Creating...' : 'Create PO'}
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Inventory Valuation</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {formatCurrency(metrics.kpis.totalInventoryValue, currency)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Inventory Turnover</div>
          <div className="text-2xl font-semibold font-mono tabular-nums">
            {metrics.kpis.inventoryTurnover.toFixed(2)}x
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Low-Stock Alerts</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-red-600 dark:text-red-400">
            {metrics.lowStockItems.length}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500">Slow-Moving SKUs (&gt;= 75d)</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {metrics.excessOrSlowItems.length}
          </div>
        </div>
      </div>

      <InlineAgentPanel
        agentType="INVENTORY"
        defaultTask="Identify imminent stock shortages, estimate days of inventory cover, flag slow-moving stock, and evaluate supplier lead times."
        workspace={workspace}
        user={user}
        role={role}
        dataset={dataset}
        onRefresh={onRefresh}
      />

      {/* Warehouse Stock Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold">SKU Stock Levels & Coverage</h2>
          <p className="text-xs text-slate-500">
            Estimated days cover is computed transparently from recorded sales velocity; shows "Insufficient sales history" when velocity is unavailable.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left font-medium">SKU</th>
                <th className="py-2 text-left font-medium">Product</th>
                <th className="py-2 text-left font-medium">Warehouse</th>
                <th className="py-2 text-right font-medium">On Hand</th>
                <th className="py-2 text-right font-medium">Threshold</th>
                <th className="py-2 text-right font-medium">Days in Stock</th>
                <th className="py-2 text-right font-medium">Valuation</th>
                <th className="py-2 text-left font-medium pl-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {dataset.inventory.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-500">
                    No inventory records imported yet.
                  </td>
                </tr>
              ) : (
                dataset.inventory.map((item) => {
                  const low = item.quantityOnHand <= item.reorderThreshold;
                  const slow = (item.daysInStock || 0) >= 75 && item.quantityOnHand > item.reorderThreshold * 2;
                  return (
                    <tr key={item.id}>
                      <td className="py-2.5 font-mono font-medium">{item.sku}</td>
                      <td className="py-2.5 font-medium">{item.productName}</td>
                      <td className="py-2.5 text-slate-500">{item.warehouse}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{item.quantityOnHand}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{item.reorderThreshold}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{item.daysInStock ?? '—'}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        {formatCurrency(item.quantityOnHand * item.unitCost, currency)}
                      </td>
                      <td className="py-2.5 pl-3 font-medium">
                        {low ? (
                          <span className="text-red-600 dark:text-red-400">LOW STOCK</span>
                        ) : slow ? (
                          <span className="text-amber-600 dark:text-amber-400">SLOW MOVING</span>
                        ) : (
                          <span className="text-emerald-600 dark:text-emerald-400">HEALTHY</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Suppliers & Purchase Orders */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-base font-semibold">Supplier Lead Times & Reliability</h2>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left font-medium">Supplier</th>
                <th className="py-2 text-right font-medium">Lead Time</th>
                <th className="py-2 text-right font-medium">On-Time</th>
                <th className="py-2 text-right font-medium">Missed</th>
                <th className="py-2 text-left font-medium pl-3">Risk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {metrics.supplierPerformance.map((s) => (
                <tr key={s.name}>
                  <td className="py-2 font-medium">{s.name}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{s.avgLeadTimeDays}d</td>
                  <td className="py-2 text-right font-mono tabular-nums">{s.onTimeRate}%</td>
                  <td className="py-2 text-right font-mono tabular-nums">{s.missedDeliveries}</td>
                  <td className="py-2 pl-3 font-medium">
                    <span
                      className={
                        s.riskLevel === 'HIGH'
                          ? 'text-red-600 dark:text-red-400'
                          : s.riskLevel === 'MEDIUM'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }
                    >
                      {s.riskLevel}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-base font-semibold">Purchase Orders</h2>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left font-medium">PO #</th>
                <th className="py-2 text-left font-medium">SKU</th>
                <th className="py-2 text-right font-medium">Qty</th>
                <th className="py-2 text-left font-medium pl-3">Status</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {dataset.purchaseOrders.map((po) => (
                <tr key={po.id}>
                  <td className="py-2 font-mono font-medium">{po.poNumber}</td>
                  <td className="py-2 font-mono">{po.sku}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{po.quantity}</td>
                  <td className="py-2 pl-3 font-medium">
                    <span
                      className={
                        po.status === 'DELAYED'
                          ? 'text-red-600 dark:text-red-400'
                          : po.status === 'RECEIVED'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {po.status}
                    </span>
                  </td>
                  <td className="py-2 text-right">
                    {po.status !== 'RECEIVED' && canOperate && (
                      <button
                        type="button"
                        disabled={receivingPoId === po.id}
                        onClick={() => handleReceivePo(po.id, po.poNumber)}
                        className="text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        {receivingPoId === po.id ? 'Updating...' : 'Mark Received'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
