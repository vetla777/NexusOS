import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Trash2, UserPlus } from 'lucide-react';
import type {
  IndustryType,
  UserRole,
  Workspace,
  WorkspaceDataset,
  WorkspaceInvite,
  WorkspaceMember,
} from '../types/nexus';
import {
  cancelInvite,
  fetchWorkspaceInvites,
  fetchWorkspaceMembers,
  inviteWorkspaceMember,
  saveBusinessProfile,
  updateMemberRole,
} from '../lib/workspaceService';

const ROLES: UserRole[] = ['ADMIN', 'OWNER', 'ANALYST', 'OPERATIONS_MANAGER', 'VIEWER'];
const INDUSTRIES: IndustryType[] = [
  'Retail',
  'E-commerce',
  'Manufacturing',
  'Healthcare',
  'Logistics',
  'Professional services',
  'Wholesale',
  'Hospitality',
  'Other',
];

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

export function WorkspaceSettingsPage({ workspace, user, role, dataset, onRefresh }: Props) {
  const isAdmin = role === 'ADMIN' || role === 'OWNER';

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('ANALYST');
  const [savingMsg, setSavingMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Profile fields
  const [businessName, setBusinessName] = useState(
    dataset.profile?.businessName || workspace.name,
  );
  const [industry, setIndustry] = useState<IndustryType>(
    dataset.profile?.industry || workspace.industry || 'Other',
  );
  const [currency, setCurrency] = useState(
    dataset.profile?.currency || workspace.currency || 'USD',
  );
  const [reportingPeriod, setReportingPeriod] = useState<'Monthly' | 'Quarterly' | 'Annual'>(
    dataset.profile?.reportingPeriod || 'Monthly',
  );

  const loadAccess = async () => {
    try {
      const [m, inv] = await Promise.all([
        fetchWorkspaceMembers(workspace.id, user.uid),
        fetchWorkspaceInvites(workspace.id, user.uid),
      ]);
      setMembers(m);
      setInvites(inv);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace members.');
    }
  };

  useEffect(() => {
    void loadAccess();
  }, [workspace.id, user.uid]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setError(null);
    setSavingMsg(null);
    try {
      const existing = dataset.profile;
      await saveBusinessProfile(workspace, user, {
        businessName: businessName.trim() || workspace.name,
        industry,
        currency,
        reportingPeriod,
        ...(existing?.businessType ? { businessType: existing.businessType } : {}),
        ...(existing?.country ? { country: existing.country } : {}),
        ...(existing?.timezone ? { timezone: existing.timezone } : {}),
        ...(typeof existing?.employeeCount === 'number' ? { employeeCount: existing.employeeCount } : {}),
        ...(existing?.description ? { description: existing.description } : {}),
        ...(existing?.mainProductsOrServices ? { mainProductsOrServices: existing.mainProductsOrServices } : {}),
        ...(Array.isArray(existing?.operationalLocations)
          ? { operationalLocations: existing.operationalLocations }
          : {}),
      });
      setSavingMsg('Workspace business profile updated.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update business profile.');
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !inviteEmail.trim()) return;
    setError(null);
    try {
      await inviteWorkspaceMember(workspace, user, inviteEmail, inviteRole);
      setInviteEmail('');
      await loadAccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send invitation.');
    }
  };

  const handleRoleChange = async (memberUid: string, nextRole: UserRole) => {
    if (!isAdmin) return;
    await updateMemberRole(workspace, user, memberUid, nextRole);
    await loadAccess();
  };

  const handleCancelInvite = async (invId: string) => {
    if (!isAdmin) return;
    await cancelInvite(workspace.id, invId);
    await loadAccess();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
          Workspace Settings & RBAC
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage business configuration, workspace isolation ID ({workspace.id}), and role-based access control.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200">
          {error}
        </div>
      )}
      {savingMsg && (
        <div className="p-3 rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-700 dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4" />
          {savingMsg}
        </div>
      )}

      {/* Business Configuration */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
      >
        <h2 className="font-display text-base font-semibold">Business Profile</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="space-y-1">
            <label className="font-medium">Business Name</label>
            <input
              type="text"
              disabled={!isAdmin}
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </div>
          <div className="space-y-1">
            <label className="font-medium">Industry</label>
            <select
              disabled={!isAdmin}
              value={industry}
              onChange={(e) => setIndustry(e.target.value as IndustryType)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {INDUSTRIES.map((i) => (
                <option key={i} value={i}>{i}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Currency</label>
            <select
              disabled={!isAdmin}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'JPY', 'SGD'].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-medium">Reporting Period</label>
            <select
              disabled={!isAdmin}
              value={reportingPeriod}
              onChange={(e) =>
                setReportingPeriod(e.target.value as 'Monthly' | 'Quarterly' | 'Annual')
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="Monthly">Monthly</option>
              <option value="Quarterly">Quarterly</option>
              <option value="Annual">Annual</option>
            </select>
          </div>
        </div>
        {isAdmin && (
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
          >
            Save Profile Settings
          </button>
        )}
      </form>

      {/* Members & Invitations */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="font-display text-base font-semibold">Workspace Members & Roles</h2>
          <p className="text-xs text-slate-500">
            Access is enforced in Firestore security rules. Your active role: {role}.
          </p>
        </div>

        {isAdmin && (
          <form onSubmit={handleInvite} className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="colleague@company.com"
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent"
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as UserRole)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-indigo-600 hover:opacity-90 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Invite User
            </button>
          </form>
        )}

        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <th className="py-2 text-left font-medium">Member</th>
              <th className="py-2 text-left font-medium">Email</th>
              <th className="py-2 text-left font-medium">Role</th>
              <th className="py-2 text-left font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {members.map((m) => (
              <tr key={m.uid}>
                <td className="py-2.5 font-medium">{m.displayName}</td>
                <td className="py-2.5 text-slate-500">{m.email}</td>
                <td className="py-2.5">
                  {isAdmin && m.uid !== workspace.ownerId ? (
                    <select
                      value={m.role}
                      onChange={(e) => handleRoleChange(m.uid, e.target.value as UserRole)}
                      className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-mono font-medium">{m.role}</span>
                  )}
                </td>
                <td className="py-2.5 text-emerald-600 dark:text-emerald-400">{m.status}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {invites.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Pending Invitations
            </div>
            {invites.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between text-xs py-1">
                <span>
                  {inv.email} · <span className="font-mono">{inv.role}</span> ({inv.status})
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => handleCancelInvite(inv.id)}
                    className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
