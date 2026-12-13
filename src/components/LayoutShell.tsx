import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  Bell,
  BookOpenCheck,
  Bot,
  Box,
  Building2,
  ChevronDown,
  ClipboardCheck,
  Database,
  FileText,
  Filter,
  FlaskConical,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Menu,
  Mic,
  Moon,
  Network,
  Plug,
  Plus,
  Search,
  Settings,
  Share2,
  ShieldAlert,
  Sliders,
  Sparkles,
  Sun,
  TrendingUp,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import type { DateRangePreset, UnifiedFilterState, UserRole, Workspace } from '../types/nexus';
import { NexusLogo } from './NexusLogo';

export type NavRoute =
  | 'overview'
  | 'portfolio'
  | 'twin'
  | 'knowledge'
  | 'decisions'
  | 'data'
  | 'connectors'
  | 'finance'
  | 'inventory'
  | 'customers'
  | 'operations'
  | 'workflows'
  | 'risks'
  | 'simulator'
  | 'agents'
  | 'voice'
  | 'insights'
  | 'reports'
  | 'audit'
  | 'settings';

export const NAV_ITEMS: Array<{
  id: NavRoute;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Executive Overview', icon: LayoutDashboard },
  { id: 'portfolio', label: 'Portfolio Intelligence', icon: Building2 },
  { id: 'twin', label: 'Business Digital Twin', icon: Network },
  { id: 'knowledge', label: 'Knowledge Graph', icon: Share2 },
  { id: 'decisions', label: 'Decision Memory', icon: BookOpenCheck },
  { id: 'data', label: 'Data Center', icon: Database },
  { id: 'connectors', label: 'Data Connectors', icon: Plug },
  { id: 'finance', label: 'Finance Intelligence', icon: TrendingUp },
  { id: 'inventory', label: 'Inventory Intelligence', icon: Box },
  { id: 'customers', label: 'Customer Intelligence', icon: Users },
  { id: 'operations', label: 'Operations Intelligence', icon: Activity },
  { id: 'workflows', label: 'Workflow Builder', icon: Workflow },
  { id: 'risks', label: 'Predictive Risk Engine', icon: ShieldAlert },
  { id: 'simulator', label: 'Scenario Simulator', icon: Sliders },
  { id: 'agents', label: 'AI Agent Command Center', icon: Bot },
  { id: 'voice', label: 'Voice Assistant', icon: Mic },
  { id: 'insights', label: 'Insights & Recommendations', icon: Lightbulb },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'audit', label: 'Audit Center', icon: ClipboardCheck },
  { id: 'settings', label: 'Workspace Settings', icon: Settings },
];

interface Props {
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  user: User;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  activeRole: UserRole;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (name: string) => Promise<void>;
  onLaunchDemo: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onOpenSearch?: () => void;
  onOpenAiDrawer?: () => void;
  onOpenNotifications?: () => void;
  onOpenPreferences?: () => void;
  unreadNotificationsCount?: number;
  unifiedFilters?: UnifiedFilterState;
  onChangeUnifiedFilters?: (next: UnifiedFilterState) => void;
  regionOptions?: string[];
  categoryOptions?: string[];
  children: React.ReactNode;
}

export function LayoutShell({
  activeRoute,
  onNavigate,
  user,
  workspaces,
  activeWorkspace,
  activeRole,
  darkMode,
  onToggleDarkMode,
  onSelectWorkspace,
  onCreateWorkspace,
  onLaunchDemo,
  onSignOut,
  onOpenSearch,
  onOpenAiDrawer,
  onOpenNotifications,
  onOpenPreferences,
  unreadNotificationsCount = 0,
  unifiedFilters,
  onChangeUnifiedFilters,
  regionOptions = [],
  categoryOptions = [],
  children,
}: Props) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [creatingWs, setCreatingWs] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [busyWs, setBusyWs] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);

  const activeNav = NAV_ITEMS.find((n) => n.id === activeRoute) || NAV_ITEMS[0];

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newWsName.trim();
    if (!trimmed) {
      setWsError('Workspace name is required.');
      return;
    }
    if (trimmed.length > 120) {
      setWsError('Workspace name must be 120 characters or fewer.');
      return;
    }
    setBusyWs(true);
    setWsError(null);
    try {
      await onCreateWorkspace(trimmed);
      setNewWsName('');
      setCreatingWs(false);
      setWsDropdownOpen(false);
    } catch (err) {
      setWsError(err instanceof Error ? err.message : 'Unable to create workspace.');
    } finally {
      setBusyWs(false);
    }
  };

  const handleDemoClick = async () => {
    setBusyWs(true);
    setWsError(null);
    try {
      await onLaunchDemo();
      setWsDropdownOpen(false);
    } catch (err) {
      setWsError(err instanceof Error ? err.message : 'Unable to launch demo workspace.');
    } finally {
      setBusyWs(false);
    }
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 border-r border-slate-800">
      {/* Brand Lockup */}
      <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <NexusLogo className="w-7 h-7 shrink-0" />
          <span className="font-display text-base font-semibold tracking-tight text-white whitespace-nowrap">
            NexusOS
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Workspace Switcher */}
      <div className="p-3 border-b border-slate-800 relative">
        <button
          type="button"
          aria-expanded={wsDropdownOpen}
          aria-haspopup="menu"
          onClick={() => {
            setWsError(null);
            setWsDropdownOpen((v) => !v);
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-800/70 hover:bg-slate-800 text-left transition-colors cursor-pointer"
        >
          <div className="min-w-0">
            <div className="text-xs font-medium text-white truncate">
              {activeWorkspace?.name || 'Select Workspace'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {activeWorkspace?.isDemo ? 'Demo Dataset' : activeWorkspace?.industry || 'Custom'} ·{' '}
              {activeRole}
            </div>
          </div>
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        </button>

        {wsDropdownOpen && (
          <div
            onKeyDown={(e) => {
              if (e.key === 'Escape') setWsDropdownOpen(false);
            }}
            className="absolute left-3 right-3 top-full mt-1.5 z-40 bg-slate-900 border border-slate-700 rounded-lg shadow-xl p-2 space-y-1.5"
          >
            {wsError && (
              <div role="alert" className="px-2 py-1 text-[11px] rounded bg-red-950/70 border border-red-800 text-red-200">
                {wsError}
              </div>
            )}
            <div className="max-h-48 overflow-y-auto space-y-1">
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => {
                    onSelectWorkspace(ws.id);
                    setWsDropdownOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                    ws.id === activeWorkspace?.id
                      ? 'bg-indigo-600 text-white font-medium'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <div className="truncate">{ws.name}</div>
                  <div className="text-[10px] opacity-75">
                    {ws.isDemo ? 'Synthetic Demo' : ws.industry || 'New Workspace'}
                  </div>
                </button>
              ))}
            </div>

            <div className="border-t border-slate-800 pt-1.5 space-y-1">
              {creatingWs ? (
                <form onSubmit={handleCreateSubmit} className="space-y-1.5 p-1">
                  <input
                    type="text"
                    maxLength={120}
                    value={newWsName}
                    onChange={(e) => setNewWsName(e.target.value)}
                    placeholder="New business name..."
                    className="w-full px-2.5 py-1.5 text-xs rounded bg-slate-950 border border-slate-700 text-white"
                    autoFocus
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={busyWs}
                      className="flex-1 px-2.5 py-1 text-xs font-medium rounded bg-indigo-600 text-white hover:bg-indigo-500 cursor-pointer"
                    >
                      {busyWs ? 'Creating...' : 'Create'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatingWs(false)}
                      className="px-2 py-1 text-xs rounded text-slate-400 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setCreatingWs(true)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Business Workspace</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDemoClick}
                    disabled={busyWs}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-indigo-300 hover:bg-slate-800 cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    <span>{busyWs ? 'Seeding Demo...' : 'Create Fresh Demo Workspace'}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Navigation List */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5" aria-label="Primary Navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.id === activeRoute;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-colors text-left cursor-pointer ${
                active
                  ? 'bg-indigo-600 text-white font-medium'
                  : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Account Footer */}
      <div className="p-3 border-t border-slate-800 space-y-2">
        <div className="flex items-center gap-2.5 px-2 py-1">
          <div className="w-7 h-7 rounded-full bg-slate-700 flex items-center justify-center text-xs font-semibold text-white shrink-0">
            {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-white truncate">
              {user.displayName || 'User'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{darkMode ? 'Light' : 'Dark'}</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{SidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumbs on left, primary actions on right */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="truncate max-w-[180px] font-medium text-slate-700 dark:text-slate-200">
                {activeWorkspace?.name || 'Workspace'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 dark:text-white truncate">
                {activeNav.label}
              </span>
              {activeWorkspace?.isDemo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-700 dark:text-amber-400 font-medium whitespace-nowrap">
                    Synthetic Demo Mode
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            {onOpenSearch && (
              <button
                type="button"
                onClick={onOpenSearch}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                title="Global Search (Ctrl/Cmd+K)"
              >
                <Search className="w-3.5 h-3.5 text-slate-500" />
                <span className="hidden md:inline">Search</span>
                <span className="hidden xl:inline text-[10px] font-mono text-slate-400">⌘K</span>
              </button>
            )}

            {unifiedFilters && onChangeUnifiedFilters && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setFilterPopoverOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Filter className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span className="hidden sm:inline">Filters</span>
                  {(unifiedFilters.region !== 'ALL' || unifiedFilters.category !== 'ALL') && (
                    <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
                      •
                    </span>
                  )}
                </button>

                {filterPopoverOpen && (
                  <div className="absolute right-0 top-full mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3.5 z-40 space-y-3 text-xs">
                    <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                      <span>Unified Scope Filters</span>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeUnifiedFilters({ datePreset: '12m', region: 'ALL', category: 'ALL' })
                        }
                        className="text-[11px] font-normal text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-slate-500">Date Range</span>
                      <select
                        value={unifiedFilters.datePreset}
                        onChange={(e) =>
                          onChangeUnifiedFilters({
                            ...unifiedFilters,
                            datePreset: e.target.value as DateRangePreset,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="today">Today</option>
                        <option value="7d">Last 7 Days</option>
                        <option value="30d">Last 30 Days</option>
                        <option value="90d">Last 90 Days</option>
                        <option value="12m">Last 12 Months</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-slate-500">Region</span>
                      <select
                        value={unifiedFilters.region}
                        onChange={(e) =>
                          onChangeUnifiedFilters({ ...unifiedFilters, region: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="ALL">All Regions</option>
                        {regionOptions.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-slate-500">Product / Expense Category</span>
                      <select
                        value={unifiedFilters.category}
                        onChange={(e) =>
                          onChangeUnifiedFilters({ ...unifiedFilters, category: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="ALL">All Categories</option>
                        {categoryOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            )}

            {onOpenNotifications && (
              <button
                type="button"
                onClick={onOpenNotifications}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                title="Approvals, Alerts & Activity"
              >
                <Bell className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span className="font-mono tabular-nums">{unreadNotificationsCount}</span>
              </button>
            )}

            {onOpenPreferences && (
              <button
                type="button"
                onClick={onOpenPreferences}
                className="hidden sm:inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                title="Operator Preferences"
                aria-label="Operator Preferences"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => (onOpenAiDrawer ? onOpenAiDrawer() : onNavigate('agents'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Ask AI Assistant</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('data')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Import Data</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
