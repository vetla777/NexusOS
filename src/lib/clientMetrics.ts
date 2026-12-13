import type { DateRangePreset, WorkspaceDataset } from '../types/nexus';
import { computeWorkspaceMetrics, type WorkspaceMetricsSummary } from '../../server/engines/metricsEngine';

export interface PeriodWindow {
  startDate: string;
  endDate: string;
  prevStartDate: string;
  prevEndDate: string;
  label: string;
}

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function resolveDateWindow(
  dataset: WorkspaceDataset,
  preset: DateRangePreset,
  customStart?: string,
  customEnd?: string,
): PeriodWindow {
  // Anchor end date to latest data date if all records are historical (e.g. demo or uploaded historical data),
  // or today if records reach current date.
  const dates = [
    ...dataset.sales.map((s) => s.date),
    ...dataset.expenses.map((e) => e.date),
  ]
    .filter(Boolean)
    .sort();

  const todayIso = new Date().toISOString().slice(0, 10);
  const anchorEndIso = dates.length > 0 && dates[dates.length - 1] > todayIso
    ? dates[dates.length - 1]
    : dates.length > 0 && preset !== 'today'
      ? dates[dates.length - 1]
      : todayIso;

  const endMs = Date.parse(customEnd || anchorEndIso) || Date.now();
  let days = 365;
  let label = 'Last 12 Months';

  if (preset === 'today') {
    days = 1;
    label = 'Today';
  } else if (preset === '7d') {
    days = 7;
    label = 'Last 7 Days';
  } else if (preset === '30d') {
    days = 30;
    label = 'Last 30 Days';
  } else if (preset === '90d') {
    days = 90;
    label = 'Last 90 Days';
  } else if (preset === '12m') {
    days = 365;
    label = 'Last 12 Months';
  } else if (preset === 'custom' && customStart && customEnd) {
    const startMs = Date.parse(customStart);
    const diff = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
    return {
      startDate: customStart,
      endDate: customEnd,
      prevStartDate: toIsoDate(startMs - diff * 86400000),
      prevEndDate: toIsoDate(startMs - 86400000),
      label: `${customStart} to ${customEnd}`,
    };
  }

  const startMs = endMs - (days - 1) * 86400000;
  const prevEndMs = startMs - 86400000;
  const prevStartMs = prevEndMs - (days - 1) * 86400000;

  return {
    startDate: toIsoDate(startMs),
    endDate: toIsoDate(endMs),
    prevStartDate: toIsoDate(prevStartMs),
    prevEndDate: toIsoDate(prevEndMs),
    label,
  };
}

export function filterDatasetByRange(
  dataset: WorkspaceDataset,
  startDate: string,
  endDate: string,
): WorkspaceDataset {
  return {
    ...dataset,
    sales: dataset.sales.filter((s) => s.date >= startDate && s.date <= endDate),
    expenses: dataset.expenses.filter((e) => e.date >= startDate && e.date <= endDate),
  };
}

export function computeDashboardComparison(
  dataset: WorkspaceDataset,
  preset: DateRangePreset,
  customStart?: string,
  customEnd?: string,
): {
  window: PeriodWindow;
  current: WorkspaceMetricsSummary;
  previous: WorkspaceMetricsSummary;
} {
  const window = resolveDateWindow(dataset, preset, customStart, customEnd);
  const currentDs = filterDatasetByRange(dataset, window.startDate, window.endDate);
  const prevDs = filterDatasetByRange(dataset, window.prevStartDate, window.prevEndDate);
  return {
    window,
    current: computeWorkspaceMetrics(currentDs, window.endDate),
    previous: computeWorkspaceMetrics(prevDs, window.prevEndDate),
  };
}

export function calcPctDelta(curr: number, prev: number): number | null {
  if (prev === 0) return curr === 0 ? 0 : null;
  return Math.round(((curr - prev) / Math.abs(prev)) * 1000) / 10;
}
