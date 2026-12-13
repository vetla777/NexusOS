import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ArrowRight, BarChart3, Cpu, Layers, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { NexusLogo } from './NexusLogo';

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleAuth = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col lg:flex-row">
      <div className="flex-1 flex flex-col justify-between p-8 lg:p-14 border-b lg:border-b-0 lg:border-r border-slate-800">
        <div className="flex items-center gap-3">
          <NexusLogo className="w-8 h-8" />
          <span className="font-display text-xl font-semibold tracking-tight text-white">
            NexusOS
          </span>
        </div>

        <div className="max-w-xl my-12 space-y-6">
          <p className="text-xs font-medium tracking-wider text-indigo-400">
            Business Digital Twin & Decision Intelligence
          </p>
          <h1 className="font-display text-3xl lg:text-4xl font-semibold text-white leading-tight [text-wrap:balance]">
            Turn operational records into an interconnected model of your business.
          </h1>
          <p className="text-slate-400 text-base leading-relaxed">
            Connect sales, expenses, inventory, customers, suppliers, and workflows inside isolated
            business workspaces powered by deterministic modeling and specialized Gemini agents.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4">
            <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/60 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <Layers className="w-4 h-4 text-indigo-400" />
                <span>Digital Twin Graph</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Trace how supplier delays ripple through inventory availability, orders, and cash flow.
              </p>
            </div>
            <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/60 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <BarChart3 className="w-4 h-4 text-indigo-400" />
                <span>Deterministic What-If Engine</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Simulate price, volume, payroll, and lead-time shifts with explicit assumptions.
              </p>
            </div>
            <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/60 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <Cpu className="w-4 h-4 text-indigo-400" />
                <span>5 Specialized AI Agents</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Finance, Inventory, Customer, Operations, and Executive agents with approval gates.
              </p>
            </div>
            <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/60 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <ShieldCheck className="w-4 h-4 text-indigo-400" />
                <span>Workspace RBAC & Audit</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Strict workspace isolation, role enforcement, batch rollbacks, and immutable logs.
              </p>
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-500 flex items-center gap-3">
          <span>NexusOS Enterprise Intelligence</span>
          <span aria-hidden="true">·</span>
          <span>Workspace-Isolated Architecture</span>
        </div>
      </div>

      <div className="lg:w-[460px] flex items-center justify-center p-8 lg:p-12 bg-slate-900/40">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-2">
            <h2 className="font-display text-2xl font-semibold text-white">
              Sign in or create workspace
            </h2>
            <p className="text-sm text-slate-400">
              Authenticate with your Google account to access your workspaces or explore the synthetic demo business.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-red-800 bg-red-950/60 text-xs text-red-200">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleAuth}
            disabled={loading}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-lg bg-white text-slate-900 font-medium text-sm hover:bg-slate-100 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>{loading ? 'Connecting...' : 'Continue with Google'}</span>
            <ArrowRight className="w-4 h-4 ml-auto text-slate-500" />
          </button>

          <p className="text-xs text-slate-500 leading-relaxed">
            New users automatically initialize an isolated workspace profile on first sign-in.
            All business data is strictly scoped per workspace ID.
          </p>
        </div>
      </div>
    </div>
  );
}
