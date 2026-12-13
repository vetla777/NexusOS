import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  Loader2,
  Play,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { UserRole, Workspace, WorkspaceDataset } from '../types/nexus';
import type { NavRoute } from './LayoutShell';
import { apiPost } from '../lib/apiClient';
import { persistEcosystemDemoBundle } from '../lib/workspaceService';
import type { EcosystemDemoRunOutput } from '../../server/engines/ecosystemDemoEngine';

interface Props {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onNavigate: (route: NavRoute) => void;
  onRefresh: () => Promise<void>;
}

export function EcosystemDemoModal({
  open,
  onClose,
  workspace,
  user,
  role,
  dataset,
  onNavigate,
  onRefresh,
}: Props) {
  const [confirmSyntheticDemo, setConfirmSyntheticDemo] = useState(true);
  const [runLiveAi, setRunLiveAi] = useState(false);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<EcosystemDemoRunOutput | null>(null);
  const [recordsPersisted, setRecordsPersisted] = useState<number>(0);

  if (!open) return null;

  const canRun = ['OWNER', 'ADMIN', 'ANALYST', 'OPERATIONS_MANAGER'].includes(role);

  const handleRunDemo = async () => {
    if (!canRun || !confirmSyntheticDemo) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const out = await apiPost<EcosystemDemoRunOutput>('/api/ecosystem/run-e2e-demo', {
        workspaceId: workspace.id,
        dataset,
        confirmSyntheticDemo: true,
        runLiveAi,
      });

      const persisted = await persistEcosystemDemoBundle({
        workspace,
        user,
        bundles: out.bundleToPersist as unknown as Record<string, Array<Record<string, unknown>>>,
      });
      setRecordsPersisted(persisted.recordsWritten);
      setResult(out);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to execute 12-step ecosystem demo.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65">
      <div className="w-full max-w-4xl max-h-[90vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <FlaskConical className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                12-Step Unified Ecosystem End-to-End Runner [SYNTHETIC DEMO]
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Verifies live propagation across Data Center, Risk Engine, Knowledge Graph, AI Agent, Scenario Simulator, Workflows, Approvals, Event Bus, and Decision Memory.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {!canRun && (
            <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
              Your current role ({role}) is read-only. Ask an Owner, Admin, Analyst, or Operations Manager to run the integration demo.
            </div>
          )}

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmSyntheticDemo}
                  onChange={(e) => setConfirmSyntheticDemo(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-indigo-600"
                />
                <span>
                  I confirm this inserts clearly labeled{' '}
                  <span className="font-mono font-semibold">[SYNTHETIC DEMO]</span> supply-chain,
                  risk, simulation, workflow, and decision records into{' '}
                  <strong>{workspace.name}</strong> for integration testing.
                </span>
              </label>

              <button
                type="button"
                disabled={!canRun || !confirmSyntheticDemo || running}
                onClick={() => void handleRunDemo()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                {running ? 'Running 12 Steps...' : 'Execute 12-Step E2E Scenario'}
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={runLiveAi}
                onChange={(e) => setRunLiveAi(e.target.checked)}
                className="w-3.5 h-3.5 accent-indigo-600"
              />
              <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
              <span>
                Also invoke live Gemini multi-tool Operations Agent on Step 5 (uses deterministic evidence fallback if Gemini key is unavailable)
              </span>
            </label>
          </div>

          {errorMsg && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {result && (
            <div className="space-y-5">
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-emerald-800 dark:text-emerald-300">
                    RUN {result.runId} · {recordsPersisted} RECORDS PERSISTED TO FIRESTORE
                  </span>
                  <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    {result.aiUsed ? 'Gemini Live Agent Used' : 'Deterministic Evidence Synthesis'}
                  </span>
                </div>
                <p className="text-xs text-emerald-900 dark:text-emerald-200">{result.summary}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {result.steps.map((step) => (
                  <div
                    key={step.stepNumber}
                    className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono text-slate-500">
                            STEP {step.stepNumber} · {step.moduleName}
                          </div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {step.title}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigate(step.targetRoute as NavRoute);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
                      >
                        Inspect <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {step.summary}
                    </p>
                    {step.evidenceRefs.length > 0 && (
                      <div className="text-[11px] font-mono text-slate-400 truncate">
                        IDs: {step.evidenceRefs.join(', ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {result.scenariosComparison.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Step 6 Deterministic What-If Scenario Comparison
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500">
                        <tr>
                          <th className="px-3 py-2 font-medium">Scenario</th>
                          <th className="px-3 py-2 font-medium text-right">Projected Revenue</th>
                          <th className="px-3 py-2 font-medium text-right">Gross Profit</th>
                          <th className="px-3 py-2 font-medium text-right">Operating Profit</th>
                          <th className="px-3 py-2 font-medium text-right">Profit Delta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                        {result.scenariosComparison.map((s) => (
                          <tr key={s.name}>
                            <td className="px-3 py-2 font-sans text-slate-800 dark:text-slate-200">
                              {s.name}
                            </td>
                            <td className="px-3 py-2 text-right">${s.projectedRevenue.toLocaleString()}</td>
                            <td className="px-3 py-2 text-right">${s.projectedGrossProfit.toLocaleString()}</td>
                            <td className="px-3 py-2 text-right">${s.projectedOperatingProfit.toLocaleString()}</td>
                            <td className="px-3 py-2 text-right">
                              {s.operatingProfitDelta >= 0 ? '+' : ''}
                              ${s.operatingProfitDelta.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
