// Turns the text read from a brokerage screenshot into holdings. Pure rules, no network: the
// caller checks each ticker against the real asset list and drops the ones that don't exist.

/** A holding as read from the screenshot, before its ticker is checked. */
export interface ReadHolding {
  ticker: string
  /** Other readings of a doubtful word ("wMT" could be WMT or MT), tried in order when the first isn't listed */
  alternatives?: string[]
  /** Dollar value shown next to it, when the screenshot shows one */
  valueUsd?: number
  shares?: number
}

/**
 * Capitalised words that show up on brokerage screens but are almost never the holding on that
 * line. A few are real tickers (CASH, NEW, USA); the person can still add those by search.
 */
const NOT_TICKERS = new Set(
  `A I AM PM ET EST EDT CST PST PT US USA USD ETF ETFS INC CORP CO LLC LTD PLC LP SA NV AG THE AND OF FOR
  TO IN AT BY OR AS IS BE NO OK NA TOTAL CASH BUY SELL HOLD NEW NAV YTD APY APR IRA ROTH SEP
  DAY WEEK MONTH YEAR MAX MIN NYSE NASDAQ ARCA BATS CBOE SPDR CLASS CL ADR ADS TR FD FUND INDEX MKT AVG QTY
  PL GAIN LOSS TODAY NET ACCT VALUE PRICE SHARES SHS LAST CHANGE CHG MARKET STOCK STOCKS BOND
  BONDS OPTIONS CRYPTO LIST WATCHLIST PORTFOLIO POSITIONS POSITION ACCOUNT BALANCE EQUITY TRADE TRADING
  LIMIT ORDER ORDERS VIEW MORE EDIT DONE SEE INVEST HOME SEARCH ADD REMOVE SORT FILTER LIVE AH LTE
  MY YOUR TOP DJIA SPX NDX VIX RUT COMP USDC`.split(/\s+/),
)

const TICKER = /^[A-Z]{1,5}(?:[.-][A-Z])?$/
const MONEY = /\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)([KkMm](?![a-z]))?(?!\s?%)/g
// Without a dollar sign (the engine often drops it), only figures written like money count:
// thousands commas or exactly two decimals. Share counts (12.004) and percentages don't.
const BARE_MONEY = /(?<![\d.,$])(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2})(?![\d%]|\s?%)/g
const SHARES = /(\d+(?:\.\d+)?)\s*(?:shares?|shs?|sh)\b/i
/** Headings of sections that list things the person doesn't own. */
const NOT_HOLDINGS = /^(watch\s?lists?|lists|top movers|movers|trending|popular|news|discover|recommended|for you|market movers|recently viewed|explore)\b/i
/** Headings that bring the list of what the person owns back. */
const HOLDINGS = /^(holdings|positions|stocks|stocks & etfs|investments|your investments|my (stocks|investments|holdings)|portfolio|equities|etfs|funds)\b/i
/** Lines whose figure is about the account, not a holding. */
const ACCOUNT_FIGURE = /^((account|portfolio)\s+)?(total|subtotal|value|balance)\b|^(buying power|cash|available)/i
/** Column headings: a line mostly made of these (two or more) is a table header. */
const COLUMN = /^(symbol|ticker|quantity|qty|shares|price|last|value|cost|basis|description|name|change|gain|return|total|weight|avg|average|market)$/i
/** Chart range buttons (1D 1W 1M 3M 1Y ALL) */
const RANGE = /^(1D|1W|1M|3M|6M|1Y|5Y|YTD|ALL|MAX|LIVE)$/i

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6 }
const amounts = (line: string, pattern: RegExp) =>
  [...line.matchAll(pattern)].map((m) => Number(m[1].replace(/,/g, '')) * (SUFFIX[m[2]?.toLowerCase() ?? ''] ?? 1)).filter((n) => n > 0)
/** Dollar figures on a line, with or without the dollar sign. */
const money = (line: string) => [...amounts(line, MONEY), ...amounts(line, BARE_MONEY)]

/** Lines that are screen furniture: table headers and chart range buttons. */
function furniture(line: string): boolean {
  const words = line.split(/\s+/)
  const columns = words.filter((w) => COLUMN.test(w.replace(/\W/g, ''))).length
  return (columns >= 2 && columns >= words.length / 2) || words.filter((w) => RANGE.test(w)).length >= 3
}

/**
 * The ways a word could be a ticker, best first, undoing common misreads: capitals read as
 * lowercase where the two look alike ("cosT", "wMT"), a stray lowercase mark stuck to the front
 * ("vVOO", from an icon), and a zero for the letter O ("VO0"). The asset list decides which
 * reading is real.
 */
function readings(raw: string): string[] {
  const w = raw.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
  const out = [w]
  if (/^[A-Za-z]{2,5}$/.test(w) && /[A-Z]/.test(w) && /^[A-Zckmosuvwxz]+$/.test(w)) out.unshift(w.toUpperCase())
  if (/^[a-z][A-Z]{2,5}$/.test(w)) out.push(w.slice(1))
  if (w.length >= 3 && /^[A-Z][A-Z0]+$/.test(w) && /[A-Z]/.test(w.slice(1))) out.unshift(w.replace(/0/g, 'O'))
  return [...new Set(out)].filter((r) => TICKER.test(r) && !NOT_TICKERS.has(r))
}

/**
 * Ticker-shaped words on a line, in order, each as its list of readings. A single letter is
 * usually a logo ("M  Microsoft"), so it counts only when it opens a line followed by figures
 * ("F  100 shares"), or sits alone when the screenshot lists other tickers alone on their lines.
 */
function tickersOn(line: string, loneLetters = false): string[][] {
  if (furniture(line)) return []
  const words = line.split(/\s+/).filter(Boolean)
  const letterOk = words.length === 1 ? loneLetters : !/^[A-Za-z]/.test(words[1])
  return words.map((w, i) => readings(w).filter((r) => r.length > 1 || (i === 0 && letterOk))).filter((r) => r.length)
}

/** A line of recognised text and where it sits in the image, in pixels. */
export interface TextLine {
  text: string
  bbox: { x0: number; y0: number; x1: number; y1: number }
}

/**
 * Text rebuilt as visual rows. The engine reads columns separately, so a ticker on the left and
 * its value on the right come out far apart; lines that share a vertical band are joined back
 * into one row, left to right. A value centred beside a ticker and its share count joins both.
 * Rows close together belong to one item (a name over its ticker and share count); a wider gap
 * starts the next item. Items are separated by a blank line.
 */
export function rowsFromLines(lines: TextLine[]): string {
  const rows: { top: number; bottom: number; lines: TextLine[] }[] = []
  // A "line" many times taller than the rest is noise read off a picture or a border; it would
  // otherwise join every row it spans into one.
  const lineHeights = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b)
  const usual = lineHeights[Math.floor(lineHeights.length / 2)] ?? 0
  const overlaps = (a: { top: number; bottom: number }, l: TextLine) => {
    const shared = Math.min(a.bottom, l.bbox.y1) - Math.max(a.top, l.bbox.y0)
    return shared > 0.3 * Math.min(a.bottom - a.top, l.bbox.y1 - l.bbox.y0)
  }
  const kept = lines.filter((l) => l.text.trim() && l.bbox.y1 - l.bbox.y0 <= 3 * usual)
  for (const line of kept.sort((a, b) => a.bbox.y0 - b.bbox.y0)) {
    const hit = rows.filter((r) => overlaps(r, line))
    const merged = { top: line.bbox.y0, bottom: line.bbox.y1, lines: [line] }
    for (const r of hit) {
      merged.top = Math.min(merged.top, r.top)
      merged.bottom = Math.max(merged.bottom, r.bottom)
      merged.lines.push(...r.lines)
      rows.splice(rows.indexOf(r), 1)
    }
    rows.push(merged)
  }
  rows.sort((a, b) => a.top - b.top)
  const heights = rows.map((r) => r.bottom - r.top).sort((a, b) => a - b)
  const typical = heights[Math.floor(heights.length / 2)] ?? 0
  return rows
    .map((r, i) => {
      const text = r.lines.sort((a, b) => a.bbox.x0 - b.bbox.x0 || a.bbox.y0 - b.bbox.y0).map((l) => l.text.trim()).join('  ')
      const gap = i ? r.top - rows[i - 1].bottom : 0
      return (i && gap > 0.6 * typical ? '\n' : '') + text
    })
    .join('\n')
}

/**
 * A letter avatar in front of a name ("A  Apple", "VV  Vanguard", from a round logo): one or two
 * of the same capital, followed by a word starting with that letter.
 */
const LOGO = /^([A-Z])\1?\s+(?=\1[a-z])/

/** Text split into items at blank lines, lines trimmed, logos and non-holding sections removed. */
function itemsOf(text: string): string[][] {
  let skipping = false
  return text.split(/\r?\n\s*\r?\n/).map((item) =>
    item
      .split(/\r?\n/)
      .map((l) => l.trim().replace(LOGO, ''))
      .filter((line) => {
        if (!line) return false
        if (NOT_HOLDINGS.test(line) && !money(line).length) skipping = true
        else if (HOLDINGS.test(line)) skipping = false
        return !skipping
      }),
  )
}

/**
 * Holdings in the order they appear. Text is split into items at blank lines (see
 * rowsFromLines). An item with one ticker is one holding, whatever line its value sits on: the
 * largest dollar figure in the item (market value beats price and day change). An item with
 * several tickers, such as a table, is read line by line, taking a value from the next line when
 * a ticker sits on a line of its own. A ticker seen twice, such as one fund held in two
 * accounts, is added up. Sections such as a watchlist are skipped.
 */
export function holdingsFromText(text: string): ReadHolding[] {
  const items = itemsOf(text)
  const lines = items.flat()
  // Lists that put each ticker on a line of its own make a lone single letter (F, T, C) believable.
  const loneLetters = lines.filter((l) => !l.includes(' ') && tickersOn(l).length === 1).length >= 2

  const found = new Map<string, ReadHolding>()
  const add = ([ticker, ...alternatives]: string[], values: number[], sharesText: string) => {
    const valueUsd = values.length ? Math.max(...values) : undefined
    const sharesMatch = sharesText.match(SHARES)
    const shares = sharesMatch ? Number(sharesMatch[1]) : undefined
    const prior = found.get(ticker)
    if (!prior) return void found.set(ticker, { ticker, ...(alternatives.length ? { alternatives } : {}), valueUsd, shares })
    if (valueUsd !== undefined) prior.valueUsd = (prior.valueUsd ?? 0) + valueUsd
    if (shares !== undefined) prior.shares = (prior.shares ?? 0) + shares
  }
  for (const item of items) {
    const withTicker = item.filter((l) => tickersOn(l, loneLetters).length)
    if (withTicker.length === 1) {
      const own = item.filter((l) => l === withTicker[0] || !ACCOUNT_FIGURE.test(l))
      add(tickersOn(withTicker[0], loneLetters)[0], own.flatMap(money), own.join('\n'))
      continue
    }
    item.forEach((line, i) => {
      const ticker = tickersOn(line, loneLetters)[0]
      if (!ticker) return
      let values = money(line)
      let sharesText = line
      const next = item[i + 1]
      if (next && !tickersOn(next, loneLetters).length && !ACCOUNT_FIGURE.test(next)) {
        if (!values.length) values = money(next)
        if (!SHARES.test(line)) sharesText = next
      }
      add(ticker, values, sharesText)
    })
  }
  return [...found.values()]
}

/** A holding the screenshot names but gives no ticker for (some apps show only names). */
export interface NamedHolding {
  name: string
  valueUsd?: number
}

/** Where a name ends: the first figure, sign or share count after it. */
const NAME_END = /\s*(?:[$(]|[+\-−]\s?[$\d]|\d[\d,]*(?:\.\d+)?\s*(?:%|shares?\b|sh\b)|\d{1,3}(?:,\d{3})+|\d+\.\d{2}\b)/

/** Words that open a line with a figure on it but are never a company. */
const NOT_A_NAME = /^(investing|investments?|portfolio|accounts?|overview|summary|net worth|assets|home|today|day|week|month|year|all time|gain|loss|return|change|total|subtotal|cash|balance|buying power|available|value|invested|dividends?|interest|fees?|pending|as of|updated)\b/i

/**
 * Company names with a dollar value beside them, from items that show no ticker: some apps show
 * only names, and a ticker can be lost in a busy row. Each value is named by the words before it
 * on its line, or by a line beside it in the same item that has no value of its own.
 */
export function namedHoldingsFromText(text: string): NamedHolding[] {
  const found = new Map<string, NamedHolding>()
  const nameOf = (line: string | undefined) => {
    if (!line || furniture(line) || ACCOUNT_FIGURE.test(line) || HOLDINGS.test(line)) return ''
    const name = line.split(NAME_END)[0].replace(/[^A-Za-z0-9).]+$/, '').trim()
    return /^[A-Za-z][A-Za-z0-9&.,'’ -]{2,}$/.test(name) && !NOT_A_NAME.test(name) && !TICKER.test(name) ? name : ''
  }
  for (const item of itemsOf(text)) {
    if (item.some((l) => tickersOn(l).length)) continue
    item.forEach((line, i) => {
      const values = money(line)
      if (!values.length || ACCOUNT_FIGURE.test(line)) return
      const beside = [item[i - 1], item[i + 1]].filter((l) => l !== undefined && !money(l).length)
      const name = nameOf(line) || (line.split(NAME_END)[0].trim() ? '' : beside.map(nameOf).find(Boolean))
      if (name && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), { name, valueUsd: Math.max(...values) })
    })
  }
  return [...found.values()]
}

const COMPANY_SUFFIX = /^(inc|corp|corporation|co|company|ltd|plc|group|holdings|etf|trust|fund|class|common|the)\b/
const words = (name: string) => name.toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * The listed security a company name on a screenshot means, from search results: one whose name
 * starts with it (ignoring punctuation and spacing, so "JPMorgan Chase" finds "JP Morgan Chase &
 * Co."). "Apple" starts both Apple Inc. and Apple Hospitality REIT, so a name that goes straight
 * on to a company suffix, or ends, wins; then the shorter name.
 */
export function bestNameMatch<T extends { name: string }>(name: string, results: T[]): T | undefined {
  const wanted = words(name)
  if (!wanted) return undefined
  const squash = (s: string) => s.replace(/ /g, '')
  const rank = (candidate: string) => {
    const full = words(candidate)
    if (!squash(full).startsWith(squash(wanted))) return -1
    const rest = full.startsWith(wanted) ? full.slice(wanted.length).trim() : ''
    return !rest || COMPANY_SUFFIX.test(rest) ? 0 : 1
  }
  return results
    .map((r) => ({ r, rank: rank(r.name) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.r.name.length - b.r.name.length)[0]?.r
}

/**
 * Same holdings from several sources combined, keyed by ticker, in first-seen order: a value or
 * share count missing from one is filled from another. Used for several reads of one
 * screenshot, and again once misread tickers are resolved to the same real one.
 */
export function mergeReads(reads: ReadHolding[][]): ReadHolding[] {
  const merged = new Map<string, ReadHolding>()
  for (const read of reads) {
    for (const h of read) {
      const prior = merged.get(h.ticker)
      if (!prior) merged.set(h.ticker, { ...h })
      else {
        prior.valueUsd ??= h.valueUsd
        prior.shares ??= h.shares
      }
    }
  }
  return [...merged.values()]
}

/** Every ticker worth looking up: each holding's reading and its alternatives. */
export const candidateTickers = (holdings: ReadHolding[]) => [...new Set(holdings.flatMap((h) => [h.ticker, ...(h.alternatives ?? [])]))]

/** Each holding under the first of its readings that is a listed security; the rest dropped. */
export function resolveTickers(holdings: ReadHolding[], listed: Set<string>): ReadHolding[] {
  const resolved = holdings.flatMap(({ ticker, alternatives, ...rest }) => {
    const real = [ticker, ...(alternatives ?? [])].find((t) => listed.has(t))
    return real ? [{ ticker: real, ...rest }] : []
  })
  return mergeReads([resolved])
}

/**
 * Each holding's share of the portfolio. By dollar value when every holding has one, otherwise
 * equal shares (a screenshot that shows only tickers, or a ticker the person added by hand).
 */
export function weightsFor(holdings: ReadHolding[]): { weights: Record<string, number>; totalUsd: number | null } {
  const values = holdings.map((h) => h.valueUsd ?? 0)
  const total = values.reduce((a, b) => a + b, 0)
  const byValue = holdings.length > 0 && values.every((v) => v > 0)
  return {
    weights: Object.fromEntries(holdings.map((h, i) => [h.ticker, byValue ? values[i] / total : 1 / holdings.length])),
    totalUsd: byValue ? Math.round(total) : null,
  }
}
