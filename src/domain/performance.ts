// Performance and risk of a back-test over fixed look-back windows: annualized return,
// volatility and worst drop for the portfolio as it is, the what-if version and the benchmark.
// Pure arithmetic on the series the back-test already produced. Descriptive only: these are
// past results, never a forecast.
import type { BacktestResult } from '@/types'

const MS_PER_DAY = 24 * 60 * 60 * 1000
const MS_PER_YEAR = 365.25 * MS_PER_DAY
/** A window counts as covered when the history starts within this many days of its start. */
const SLACK_DAYS = 31

export const PERIOD_YEARS = [1, 3, 5] as const
export type SeriesKey = 'original' | 'filtered' | 'benchmark'

export interface Stats {
  /** Compound annual growth rate, percent */
  annualizedPct: number
  /** Standard deviation of period returns, scaled to a year, percent */
  volatilityPct: number
  /** Largest fall from a high to a later low, percent (zero or negative) */
  maxDrawdownPct: number
}

export interface PeriodStats {
  years: number
  /** First and last date actually used */
  from: string
  to: string
  stats: Record<SeriesKey, Stats>
  /** Annualized return of the what-if version minus the portfolio as it is, in points a year */
  differencePts: number
}

/** Annualized return, volatility and worst drop of one growth series over its dates. */
export function seriesStats(values: number[], dates: string[]): Stats {
  const n = values.length
  const years = n > 1 ? (Date.parse(dates[n - 1]) - Date.parse(dates[0])) / MS_PER_YEAR : 0
  if (n < 2 || !(years > 0) || !(values[0] > 0)) return { annualizedPct: 0, volatilityPct: 0, maxDrawdownPct: 0 }

  const returns: number[] = []
  let peak = values[0]
  let worst = 0
  for (let i = 1; i < n; i++) {
    returns.push(values[i] / values[i - 1] - 1)
    peak = Math.max(peak, values[i])
    worst = Math.min(worst, values[i] / peak - 1)
  }
  const mean = returns.reduce((sum, r) => sum + r, 0) / returns.length
  // Sample variance; one return has no spread to measure.
  const variance = returns.length > 1 ? returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1) : 0
  // Returns per year from the data itself, so daily, weekly or sparser prices all scale correctly.
  const perYear = returns.length / years
  return {
    annualizedPct: (Math.pow(values[n - 1] / values[0], 1 / years) - 1) * 100,
    volatilityPct: Math.sqrt(variance * perYear) * 100,
    maxDrawdownPct: worst * 100,
  }
}

/**
 * The last `years` of a back-test. Null when the price history does not reach back that far:
 * a shorter stretch is never passed off as the full window.
 */
export function periodStats(result: BacktestResult, years: number): PeriodStats | null {
  const { dates } = result
  if (dates.length < 2) return null
  const end = Date.parse(dates[dates.length - 1])
  const cutoff = end - years * MS_PER_YEAR
  if (Date.parse(dates[0]) > cutoff + SLACK_DAYS * MS_PER_DAY) return null
  let start = dates.findIndex((d) => Date.parse(d) >= cutoff)
  if (start < 0) start = 0
  if (dates.length - start < 2) return null

  const window = dates.slice(start)
  const stats = {
    original: seriesStats(result.original.slice(start), window),
    filtered: seriesStats(result.filtered.slice(start), window),
    benchmark: seriesStats(result.benchmark.slice(start), window),
  }
  return { years, from: window[0], to: window[window.length - 1], stats, differencePts: stats.filtered.annualizedPct - stats.original.annualizedPct }
}

/**
 * The last `years` of a back-test as a back-test of its own: every series rebased to start at
 * `startUsd` on the window's first day, with its yearly returns over that window. Null when the
 * history does not reach back that far.
 */
export function lastYears(result: BacktestResult, years: number, startUsd: number): BacktestResult | null {
  const period = periodStats(result, years)
  if (!period) return null
  const start = result.dates.indexOf(period.from)
  const rebase = (series: number[]) => series.slice(start).map((v) => (series[start] > 0 ? (v / series[start]) * startUsd : startUsd))
  return {
    dates: result.dates.slice(start),
    original: rebase(result.original),
    filtered: rebase(result.filtered),
    benchmark: rebase(result.benchmark),
    annualizedPct: {
      original: period.stats.original.annualizedPct,
      filtered: period.stats.filtered.annualizedPct,
      benchmark: period.stats.benchmark.annualizedPct,
    },
  }
}

/** The 1, 3 and 5 year windows; null where the history is too short. */
export const allPeriods = (result: BacktestResult): (PeriodStats | null)[] => PERIOD_YEARS.map((years) => periodStats(result, years))

/** Differences smaller than this (points a year) are reported as no real difference. */
export const NEGLIGIBLE_PTS = 0.05

/**
 * One plain sentence on what dropping the companies did to the yearly return, in whichever
 * direction the number went. Past tense and "would have": a description of the back-test, not
 * advice and not a promise.
 */
export function costSentence(period: PeriodStats): string {
  const span = period.years === 1 ? 'the past year' : `${period.years} years`
  const pts = Math.abs(period.differencePts)
  if (pts < NEGLIGIBLE_PTS) return `Over ${span}, dropping these companies would have made almost no difference to the yearly return (under ${NEGLIGIBLE_PTS} points a year).`
  return `Over ${span}, dropping these companies would have ${period.differencePts < 0 ? 'cost' : 'added'} about ${pts.toFixed(1)} points a year.`
}
