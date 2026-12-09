import type { BacktestResult } from '@/types'
import { describe, expect, it } from 'vitest'
import { allPeriods, costSentence, lastYears, periodStats, seriesStats } from './performance'

/** One date per trading-ish day (every calendar day, for simplicity), `days` long, ending 2026-11-27. */
function dailyDates(days: number): string[] {
  const end = Date.parse('2026-11-27')
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}
const compound = (n: number, daily: number) => Array.from({ length: n }, (_, i) => 10_000 * (1 + daily) ** i)
const result = (dates: string[], original: number[], filtered: number[], benchmark = original): BacktestResult => ({
  dates,
  original,
  filtered,
  benchmark,
  annualizedPct: { original: 0, filtered: 0, benchmark: 0 },
})

describe('seriesStats', () => {
  it('gives the compound yearly return, with no volatility and no drop for steady growth', () => {
    const dates = dailyDates(366)
    const stats = seriesStats(compound(366, 0.0002), dates)
    expect(stats.annualizedPct).toBeCloseTo((1.0002 ** 365.25 - 1) * 100, 1)
    expect(stats.volatilityPct).toBeCloseTo(0, 6)
    expect(stats.maxDrawdownPct).toBeCloseTo(0, 10)
  })

  it('measures the worst fall from a high to a later low', () => {
    const stats = seriesStats([100, 120, 90, 110, 130], ['2022-01-03', '2023-01-03', '2024-01-03', '2025-01-03', '2026-01-03'])
    expect(stats.maxDrawdownPct).toBeCloseTo(-25)
  })

  it('scales volatility to a year from however often the prices come', () => {
    // Alternating +1% and -1% days: daily standard deviation is about 1%, so about 19% a year.
    const values = [100]
    for (let i = 1; i < 731; i++) values.push(values[i - 1] * (i % 2 ? 1.01 : 0.99))
    const stats = seriesStats(values, dailyDates(731))
    expect(stats.volatilityPct).toBeGreaterThan(18)
    expect(stats.volatilityPct).toBeLessThan(20)
  })

  it('returns zeros when there is nothing to measure', () => {
    expect(seriesStats([100], ['2026-01-02'])).toEqual({ annualizedPct: 0, volatilityPct: 0, maxDrawdownPct: 0 })
  })
})

describe('periodStats', () => {
  const days = 5 * 366
  const dates = dailyDates(days)
  const bt = result(dates, compound(days, 0.0003), compound(days, 0.00029), compound(days, 0.00031))

  it('covers 1, 3 and 5 years when the history reaches that far', () => {
    const periods = allPeriods(bt)
    expect(periods.map((p) => p?.years)).toEqual([1, 3, 5])
    expect(periods[0]!.to).toBe('2026-11-27')
    expect(periods[0]!.from.slice(0, 7)).toBe('2025-11')
    expect(periods[2]!.from.slice(0, 7)).toBe('2021-11')
  })

  it('reports the difference as the what-if version minus the portfolio as it is', () => {
    const five = periodStats(bt, 5)!
    expect(five.differencePts).toBeCloseTo(five.stats.filtered.annualizedPct - five.stats.original.annualizedPct)
    expect(five.differencePts).toBeLessThan(0)
    expect(five.stats.benchmark.annualizedPct).toBeGreaterThan(five.stats.original.annualizedPct)
  })

  it('does not pass a shorter history off as a full window', () => {
    const short = result(dailyDates(400), compound(400, 0.0003), compound(400, 0.0003))
    expect(allPeriods(short).map((p) => p?.years ?? null)).toEqual([1, null, null])
  })

  it('accepts a history that starts within a month of the window', () => {
    const nearly = 5 * 365 - 10
    expect(periodStats(result(dailyDates(nearly), compound(nearly, 0.0003), compound(nearly, 0.0003)), 5)).not.toBeNull()
  })
})

describe('costSentence', () => {
  const period = (years: number, differencePts: number) => ({ ...periodStats(result(dailyDates(1900), compound(1900, 0.0003), compound(1900, 0.0003)), years)!, differencePts })

  it('says "cost" when the what-if version returned less', () => {
    expect(costSentence(period(5, -0.31))).toBe('Over 5 years, dropping these companies would have cost about 0.3 points a year.')
  })
  it('says "added" when it returned more', () => {
    expect(costSentence(period(3, 0.24))).toBe('Over 3 years, dropping these companies would have added about 0.2 points a year.')
  })
  it('says so when the difference is too small to matter', () => {
    expect(costSentence(period(1, 0.01))).toBe('Over the past year, dropping these companies would have made almost no difference to the yearly return (under 0.05 points a year).')
  })
  it('never words it as advice or a promise', () => {
    for (const pts of [-2, -0.01, 0.4]) expect(costSentence(period(5, pts))).not.toMatch(/will|should|recommend|guarantee|better|beat/i)
  })
})

describe('lastYears', () => {
  it('cuts the back-test to its last years and starts every line at the given amount', () => {
    const dates = dailyDates(5 * 365 + 2)
    const r = result(dates, compound(dates.length, 0.0003), compound(dates.length, 0.0002))
    const w = lastYears(r, 3, 10_000)!
    expect(Date.parse(w.dates.at(-1)!) - Date.parse(w.dates[0])).toBeLessThanOrEqual(3 * 365.25 * 864e5)
    expect(w.dates.at(-1)).toBe(dates.at(-1))
    expect(w.original[0]).toBe(10_000)
    expect(w.filtered[0]).toBe(10_000)
    expect(w.annualizedPct.filtered - w.annualizedPct.original).toBeCloseTo(periodStats(r, 3)!.differencePts, 9)
  })

  it('gives null when the history is shorter than the window', () => {
    const dates = dailyDates(400)
    expect(lastYears(result(dates, compound(400, 0.0003), compound(400, 0.0002)), 3, 10_000)).toBeNull()
  })
})
