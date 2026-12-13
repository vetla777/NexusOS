import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Building2, Check, Globe2, Sparkles } from 'lucide-react';
import type { IndustryType, Workspace } from '../types/nexus';
import { INDUSTRY_CONFIG } from '../lib/industryConfig';
import { saveBusinessProfile } from '../lib/workspaceService';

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

const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'JPY', 'SGD'];

interface Props {
  workspace: Workspace;
  user: User;
  onComplete: () => Promise<void>;
  onLaunchDemo: () => Promise<void>;
}

export function OnboardingWizard({ workspace, user, onComplete, onLaunchDemo }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [saving, setSaving] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [businessName, setBusinessName] = useState(workspace.name || '');
  const [industry, setIndustry] = useState<IndustryType>('Manufacturing');
  const [businessType, setBusinessType] = useState('B2B & Wholesale');
  const [country, setCountry] = useState('United States');
  const [currency, setCurrency] = useState('USD');
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  );
  const [employeeCount, setEmployeeCount] = useState(25);
  const [description, setDescription] = useState('');
  const [mainProductsOrServices, setMainProductsOrServices] = useState('');
  const [locationsText, setLocationsText] = useState('Headquarters');
  const [reportingPeriod, setReportingPeriod] = useState<'Monthly' | 'Quarterly' | 'Annual'>(
    'Monthly',
  );

  const industryFocus = INDUSTRY_CONFIG[industry];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim()) {
      setError('Business name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const operationalLocations = locationsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);

      await saveBusinessProfile(workspace, user, {
        businessName: businessName.trim(),
        industry,
        businessType: businessType.trim(),
        country: country.trim(),
        currency,
        timezone: timezone.trim(),
        employeeCount: Number(employeeCount) || 1,
        description: description.trim(),
        mainProductsOrServices: mainProductsOrServices.trim(),
        operationalLocations,
        reportingPeriod,
      });
      await onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save business profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleDemo = async () => {
    setDemoLoading(true);
    setError(null);
    try {
      await onLaunchDemo();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to provision demo workspace.');
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto py-8 px-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 lg:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div className="space-y-1">
            <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
              Workspace Onboarding · Step {step} of 2
            </p>
            <h1 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              Configure your Business Digital Twin
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Industry selection dynamically configures dashboard KPIs and recommended data imports.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDemo}
            disabled={demoLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            {demoLoading ? 'Creating Demo...' : 'Explore Demo Workspace'}
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-sm text-red-700 dark:text-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {step === 1 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Business Name *
                </label>
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g. Northstar Precision Supply"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Industry *
                </label>
                <select
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value as IndustryType)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {INDUSTRIES.map((ind) => (
                    <option key={ind} value={ind}>
                      {ind}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Business Type
                </label>
                <input
                  type="text"
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value)}
                  placeholder="e.g. B2B Distribution, Direct-to-Consumer"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Country
                </label>
                <input
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Reporting Currency *
                </label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Time Zone
                </label>
                <input
                  type="text"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="md:col-span-2 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Building2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Configured KPI Focus for {industry}: {industryFocus.primaryLabel}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {industryFocus.marginBenchmarkNote}
                </p>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Priority metrics: {industryFocus.keyMetrics.join(' · ')}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Number of Employees
                </label>
                <input
                  type="number"
                  min={1}
                  value={employeeCount}
                  onChange={(e) => setEmployeeCount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Financial Reporting Period *
                </label>
                <select
                  value={reportingPeriod}
                  onChange={(e) =>
                    setReportingPeriod(e.target.value as 'Monthly' | 'Quarterly' | 'Annual')
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  <option value="Monthly">Monthly</option>
                  <option value="Quarterly">Quarterly</option>
                  <option value="Annual">Annual</option>
                </select>
              </div>

              <div className="md:col-span-2 space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Operational Locations (comma-separated)
                </label>
                <input
                  type="text"
                  value={locationsText}
                  onChange={(e) => setLocationsText(e.target.value)}
                  placeholder="Chicago Plant, Dallas Distribution Hub, Remote Sales"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="md:col-span-2 space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Main Products or Services
                </label>
                <input
                  type="text"
                  value={mainProductsOrServices}
                  onChange={(e) => setMainProductsOrServices(e.target.value)}
                  placeholder="Describe your primary revenue lines or SKU categories"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="md:col-span-2 space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Business Description
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Operational context used by NexusOS AI Agents when interpreting metrics..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800">
            {step === 2 ? (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Back
              </button>
            ) : (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Globe2 className="w-4 h-4" />
                <span>Saved strictly to workspace {workspace.id}</span>
              </div>
            )}

            {step === 1 ? (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-5 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
              >
                Continue to Operations
              </button>
            ) : (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                {saving ? 'Saving Profile...' : 'Complete Setup'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
