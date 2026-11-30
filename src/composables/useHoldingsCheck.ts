// Home's check: turn what the user typed into a portfolio and count what conflicts with the
// categories they picked. Data comes from the provider; the arithmetic is the domain's.
import { provider } from '@/data'
import { MarketDataError } from '@/data/alpaca-client'
import { totalFlagged } from '@/domain/exposure'
import { type CompanyRow, buildTickerPortfolio, closestTicker, lookThrough, parseTickerInput, resizePortfolio } from '@/domain/portfolio'
import { readText, type OcrProgress } from '@/data/ocr'
import { bestNameMatch, candidateTickers, holdingsFromText, mergeReads, namedHoldingsFromText, resolveTickers, type NamedHolding, type ReadHolding } from '@/domain/screenshot'
import type { CategoryId, Portfolio, Security, ValuesTag } from '@/types'
import { loadPortfolioDetails } from './usePortfolioData'

export type InputProblem = { kind: 'empty' } | { kind: 'amount' } | { kind: 'unknown'; ticker: string; suggestion: string | null }

/** The one line Home shows before signup. Nothing about which holdings, or why. */
export interface ConflictSummary {
  /** Holdings (funds looked through) tagged in at least one selected category */
  count: number
  usd: number
  totalUsd: number
  /** How many companies the portfolio holds once funds are broken apart */
  holdings: number
}

/**
 * A fund ticker on its own becomes that fund; several tickers are equal-weighted, funds among
 * them kept as single holdings (they are broken apart when the portfolio is looked through).
 */
export async function portfolioFromInput(text: string, totalUsd: number, weights?: Record<string, number> | null): Promise<{ portfolio: Portfolio } | { problem: InputProblem }> {
  const tickers = parseTickerInput(text)
  if (!tickers.length) return { problem: { kind: 'empty' } }
  if (!(totalUsd > 0)) return { problem: { kind: 'amount' } }

  const securities = await provider.getSecurities(tickers)
  const known = new Set(securities.map((s) => s.ticker))
  const unknown = tickers.find((t) => !known.has(t))
  if (unknown) return { problem: { kind: 'unknown', ticker: unknown, suggestion: await suggestionFor(unknown) } }

  if (securities.length === 1 && securities[0].kind === 'etf') {
    // The fund's constituents carry values from their real dated holdings file; resize keeps the same weights.
    const fund = await provider.getFund(securities[0].ticker)
    if (fund) return { portfolio: resizePortfolio(fund, totalUsd) }
  }
  // Keep the order the user typed.
  const ordered = tickers.map((t) => securities.find((s) => s.ticker === t)!)
  // Weights only count when they cover exactly these tickers; anything else falls back to equal.
  const covered = weights && ordered.every((s) => weights[s.ticker] > 0) && Object.keys(weights).length === ordered.length
  return { portfolio: buildTickerPortfolio(ordered, totalUsd, covered ? weights : undefined) }
}

/**
 * The closest known ticker. The provider has no "list everything", so candidates come from
 * searches: the whole word, its prefixes, and each letter and pair of letters in it (which
 * catches a wrong first letter). Each search returns at most eight results, so a small company
 * can still be missed.
 */
async function suggestionFor(unknown: string): Promise<string | null> {
  const pieces = [unknown, unknown.slice(0, 3), unknown.slice(0, 2)]
  for (let i = 0; i < unknown.length; i++) pieces.push(unknown[i], unknown.slice(i, i + 2))
  const found = (await Promise.all([...new Set(pieces)].map((q) => provider.searchSecurities(q)))).flat()
  return closestTicker(unknown, [...new Set(found.map((s) => s.ticker))])
}

/** A portfolio looked through to its companies, with their tags: everything a count needs. */
export interface Inspection {
  portfolio: Portfolio
  rows: CompanyRow[]
  tags: ValuesTag[]
}

export async function inspect(portfolio: Portfolio): Promise<Inspection> {
  const { funds, tags } = await loadPortfolioDetails(portfolio)
  return { portfolio, rows: lookThrough(portfolio, funds), tags }
}

/** The one-line count for the selected categories. No provider call: toggling a chip is instant. */
export function countConflicts({ portfolio, rows, tags }: Pick<Inspection, 'portfolio' | 'rows' | 'tags'>, selected: CategoryId[]): ConflictSummary {
  const flagged = totalFlagged(rows, tags, selected)
  return { count: flagged.count, usd: flagged.usd, totalUsd: portfolio.totalUsd, holdings: rows.length }
}

export const summarize = async (portfolio: Portfolio, selected: CategoryId[]) => countConflicts(await inspect(portfolio), selected)

/** A holding read from a screenshot whose ticker is a real, listed security. */
export interface ScreenshotHolding extends ReadHolding {
  name: string
  kind: Security['kind']
  /** Found by searching the company name the screenshot showed, not by a ticker on it */
  byName?: boolean
}

/** Names searched at most, so a long screenshot of names doesn't fire dozens of lookups. */
const MAX_NAME_LOOKUPS = 15

/**
 * Reads a brokerage screenshot on this device and keeps only the tickers that exist, so a
 * misread word never reaches the check. Holdings shown by company name only (some apps show no
 * tickers, and a busy row can lose one) are looked up by name. The person reviews the list
 * before continuing.
 */
/** Rally read the screenshot but couldn't reach market data to check what it read. */
export class LookupUnavailable extends Error {
  /** The server has no market data keys at all, so trying again won't help. */
  readonly notSetUp: boolean
  constructor(cause: unknown) {
    super('Market data is unavailable, so the holdings read from the screenshot could not be checked.', { cause })
    this.name = 'LookupUnavailable'
    this.notSetUp = cause instanceof MarketDataError && cause.code === 'alpaca_not_configured'
  }
}

export async function holdingsFromScreenshot(image: Blob, onProgress?: OcrProgress): Promise<ScreenshotHolding[]> {
  const texts = await readText(image, onProgress)
  const read = mergeReads(texts.map(holdingsFromText))
  const named = mergeNames(texts.map(namedHoldingsFromText)).slice(0, MAX_NAME_LOOKUPS)
  const [securities, byName] = await Promise.all([
    read.length
      ? provider.getSecurityMetadata(candidateTickers(read)).catch((error: unknown) => {
          throw new LookupUnavailable(error)
        })
      : Promise.resolve([]),
    holdingsByName(named),
  ])
  const listed = new Map(securities.map((s) => [s.ticker, s]))
  const byTicker: ScreenshotHolding[] = resolveTickers(read, new Set(listed.keys())).map((h) => {
    const s = listed.get(h.ticker)!
    return { ...h, name: s.name, kind: s.kind }
  })
  // Only names were read and not one could be looked up: that's market data down, not an empty image.
  if (!byTicker.length && byName.failed) throw new LookupUnavailable(byName.failed)
  // A ticker on the screenshot beats a name match for the same security.
  const seen = new Set(byTicker.map((h) => h.ticker))
  return [...byTicker, ...byName.holdings.filter((h) => !seen.has(h.ticker))]
}

const mergeNames = (reads: NamedHolding[][]) => [...new Map(reads.flat().reverse().map((h) => [h.name.toLowerCase(), h])).values()].reverse()

/** The listed security each name starts, when exactly that company comes first in a search. `failed` holds the error when every search failed. */
async function holdingsByName(named: NamedHolding[]): Promise<{ holdings: ScreenshotHolding[]; failed?: unknown }> {
  const errors: unknown[] = []
  const matches = await Promise.all(
    named.map(async (h) => {
      const results = await provider.searchSecurities(h.name).catch((error: unknown) => (errors.push(error), []))
      const s = bestNameMatch(h.name, results)
      return s ? [{ ticker: s.ticker, valueUsd: h.valueUsd, name: s.name, kind: s.kind, byName: true }] : []
    }),
  )
  return { holdings: mergeReads([matches.flat()]) as ScreenshotHolding[], failed: named.length && errors.length === named.length ? errors[0] : undefined }
}
