import type { ForecastPoint, WorkspaceDataset } from '../../src/types/nexus.ts';
import { computeWorkspaceMetrics } from './metricsEngine.ts';

export type ForecastMetric = 'revenue' | 'operatingExpenses' | 'demandUnits' | 'cashRequirement';
export type ForecastMethod = 'auto' | 'moving_average' | 'linear_trend' | 'seasonal';

export interface EnhancedForecastPoint extends ForecastPoint {
  fitted: number | null;
}

export interface ForecastOutput {
  metric: ForecastMetric;
  requestedMethod: ForecastMethod;
  method: string;
  horizonMonths: number;
  dataPointsCount: number;
  insufficientData: boolean;
  seasonalAvailable: boolean;
  series: EnhancedForecastPoint[];
  limitations: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function addMonths(ym: string, offset: number): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m)) {
    return `T+${offset}`;
  }
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function runStatisticalForecast(
  dataset: WorkspaceDataset,
  metric: ForecastMetric,
  horizonMonths: number,
  requestedMethod: ForecastMethod = 'auto',
): ForecastOutput {
  const clampedHorizon = Math.min(12, Math.max(1, Math.round(horizonMonths || 3)));
  const metrics = computeWorkspaceMetrics(dataset);

  let observations: Array<{ period: string; value: number }> = [];

  if (metric === 'demandUnits') {
    const unitMap = new Map<string, number>();
    for (const s of dataset.sales || []) {
      const m = (s.date || '').slice(0, 7);
      if (!m) continue;
      unitMap.set(m, (unitMap.get(m) || 0) + (Number(s.quantity) || 0));
    }
    observations = Array.from(unitMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, value]) => ({ period, value: round2(value) }));
  } else if (metric === 'operatingExpenses') {
    observations = metrics.monthlySeries.map((m) => ({ period: m.month, value: m.expenses }));
  } else if (metric === 'cashRequirement') {
    observations = metrics.monthlySeries.map((m) => ({
      period: m.month,
      value: round2(Math.max(0, m.expenses - m.cashFlow)),
    }));
  } else {
    observations = metrics.monthlySeries.map((m) => ({ period: m.month, value: m.revenue }));
  }

  const n = observations.length;
  if (n === 0) {
    return {
      metric,
      requestedMethod,
      method: 'Insufficient data (0 monthly observations)',
      horizonMonths: clampedHorizon,
      dataPointsCount: 0,
      insufficientData: true,
      seasonalAvailable: false,
      series: [],
      limitations:
        'No historical monthly observations exist for this metric. Import timestamped records in Data Center before generating forecasts.',
    };
  }

  const seasonalAvailable = n >= 12;
  const effectiveMethod: Exclude<ForecastMethod, 'auto'> =
    requestedMethod === 'auto'
      ? seasonalAvailable
        ? 'seasonal'
        : n >= 3
          ? 'linear_trend'
          : 'moving_average'
      : requestedMethod === 'seasonal' && !seasonalAvailable
        ? n >= 3
          ? 'linear_trend'
          : 'moving_average'
        : requestedMethod === 'linear_trend' && n < 3
          ? 'moving_average'
          : requestedMethod;

  const insufficientData = n < 3;
  const values = observations.map((o) => o.value);
  const mean = values.reduce((a, b) => a + b, 0) / n;

  // Compute OLS linear trend parameters when n >= 3
  let slope = 0;
  let intercept = mean;
  if (n >= 3) {
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    for (let i = 0; i < n; i++) {
      sumX += i;
      sumY += values[i];
      sumXY += i * values[i];
      sumXX += i * i;
    }
    const denom = n * sumXX - sumX * sumX;
    slope = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
    intercept = (sumY - slope * sumX) / n;
  }

  // Seasonal additive components (12-month cycle) when n >= 12
  const seasonalOffsets = new Array<number>(12).fill(0);
  if (effectiveMethod === 'seasonal' && n >= 12) {
    const sums = new Array<number>(12).fill(0);
    const counts = new Array<number>(12).fill(0);
    for (let i = 0; i < n; i++) {
      const monthIdx = Number(observations[i].period.slice(5, 7)) - 1;
      const bucket = monthIdx >= 0 && monthIdx < 12 ? monthIdx : i % 12;
      const trendEstimate = intercept + slope * i;
      sums[bucket] += values[i] - trendEstimate;
      counts[bucket] += 1;
    }
    for (let m = 0; m < 12; m++) {
      seasonalOffsets[m] = counts[m] > 0 ? sums[m] / counts[m] : 0;
    }
  }

  // Build in-sample fitted values for transparent residual error calculation
  const fittedValues: number[] = [];
  for (let i = 0; i < n; i++) {
    if (effectiveMethod === 'moving_average') {
      const start = Math.max(0, i - 2);
      const windowSlice = values.slice(start, i + 1);
      const ma = windowSlice.reduce((a, b) => a + b, 0) / windowSlice.length;
      fittedValues.push(round2(ma));
    } else if (effectiveMethod === 'seasonal') {
      const monthIdx = Number(observations[i].period.slice(5, 7)) - 1;
      const bucket = monthIdx >= 0 && monthIdx < 12 ? monthIdx : i % 12;
      fittedValues.push(round2(Math.max(0, intercept + slope * i + seasonalOffsets[bucket])));
    } else {
      fittedValues.push(round2(Math.max(0, intercept + slope * i)));
    }
  }

  let sqErr = 0;
  for (let i = 0; i < n; i++) {
    sqErr += Math.pow(values[i] - fittedValues[i], 2);
  }
  const stdErr = n > 2 ? Math.sqrt(sqErr / (n - 2)) : Math.abs(mean) * 0.15;
  const uncertaintyBase = Math.max(stdErr, Math.abs(mean) * 0.08);

  const series: EnhancedForecastPoint[] = observations.map((o, i) => ({
    period: o.period,
    actual: o.value,
    fitted: fittedValues[i],
    forecast: null,
    lowerBound: null,
    upperBound: null,
    isForecast: false,
  }));

  const lastPeriod = observations[n - 1].period;
  const recentWindow = values.slice(-Math.min(3, n));
  const recentWeights = recentWindow.map((_, idx) => idx + 1);
  const weightSum = recentWeights.reduce((a, b) => a + b, 0);
  const weightedMovingAvg =
    recentWindow.reduce((acc, v, idx) => acc + v * recentWeights[idx], 0) / Math.max(1, weightSum);

  for (let h = 1; h <= clampedHorizon; h++) {
    const idx = n - 1 + h;
    const futurePeriod = addMonths(lastPeriod, h);
    let pointEstimate = weightedMovingAvg;

    if (effectiveMethod === 'linear_trend') {
      const trendVal = intercept + slope * idx;
      pointEstimate = Math.max(0, round2(0.7 * trendVal + 0.3 * weightedMovingAvg));
    } else if (effectiveMethod === 'seasonal') {
      const monthIdx = Number(futurePeriod.slice(5, 7)) - 1;
      const bucket = monthIdx >= 0 && monthIdx < 12 ? monthIdx : idx % 12;
      const seasonalTrendVal = intercept + slope * idx + seasonalOffsets[bucket];
      pointEstimate = Math.max(0, round2(seasonalTrendVal));
    } else {
      pointEstimate = Math.max(0, round2(weightedMovingAvg));
    }

    const margin = round2(1.28 * uncertaintyBase * Math.sqrt(h)); // ~80% confidence band
    series.push({
      period: futurePeriod,
      actual: null,
      fitted: null,
      forecast: pointEstimate,
      lowerBound: Math.max(0, round2(pointEstimate - margin)),
      upperBound: round2(pointEstimate + margin),
      isForecast: true,
    });
  }

  const methodLabel =
    effectiveMethod === 'seasonal'
      ? 'Seasonal Decomposition + Linear Trend'
      : effectiveMethod === 'linear_trend'
        ? 'Trend-Based Forecast (OLS Linear Trend + Moving Avg Blend)'
        : 'Moving Average Baseline (3-Month Weighted Window)';

  const limitationNotes: string[] = [];
  if (requestedMethod === 'seasonal' && !seasonalAvailable) {
    limitationNotes.push(
      `Seasonal forecasting requires at least 12 monthly observations (currently ${n}); automatically fell back to ${methodLabel}.`,
    );
  }
  if (requestedMethod === 'linear_trend' && n < 3) {
    limitationNotes.push(
      `Trend-based regression requires at least 3 monthly observations (currently ${n}); fell back to Moving Average.`,
    );
  }
  if (insufficientData) {
    limitationNotes.push(
      `Only ${n} historical month(s) recorded. Statistical reliability is low and uncertainty bands are wide.`,
    );
  } else if (!seasonalAvailable) {
    limitationNotes.push(
      `Based on ${n} monthly periods. Full 12-month seasonality cannot be estimated until 12+ months of history exist.`,
    );
  } else {
    limitationNotes.push(
      `Based on ${n} monthly observations using ${methodLabel}. Future estimates represent statistical baselines with ~80% uncertainty bands, not guaranteed outcomes.`,
    );
  }

  return {
    metric,
    requestedMethod,
    method: methodLabel,
    horizonMonths: clampedHorizon,
    dataPointsCount: n,
    insufficientData,
    seasonalAvailable,
    series,
    limitations: limitationNotes.join(' '),
  };
}
