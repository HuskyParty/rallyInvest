import { describe, expect, it } from 'vitest'
import { LINE_IDS, LINES, RESEARCHED_TICKERS, SAMPLE_ALERTS, TAGS_STATUS, lineCategories, lineTags, minorTies, sourceName } from './lines'

describe('lines', () => {
  it('lists the nine survey lines, five picked by default, each with a one-line description', () => {
    expect(LINES.map((l) => l.label)).toEqual([
      'Military & defense',
      'Environment & climate',
      'Human rights & conflict',
      'Labor practices',
      'Data privacy',
      'Political donations',
      'Diversity & inclusion',
      'Corporate taxes',
      'Animal welfare',
    ])
    expect(new Set(LINE_IDS).size).toBe(9)
    expect(LINES.filter((l) => l.featured)).toHaveLength(5)
    for (const l of LINES) expect(l.description.length).toBeGreaterThan(10)
  })

  it('gives the catalog the same lines, descriptions included', () => {
    const categories = lineCategories()
    expect(categories.map((c) => c.id)).toEqual(LINE_IDS)
    expect(categories.every((c) => c.description)).toBe(true)
  })

  it('returns tags only for the tickers asked for, once each', () => {
    const [ticker] = RESEARCHED_TICKERS.filter((t) => lineTags([t]).length)
    const tags = lineTags([ticker.toLowerCase(), ticker, 'NOPE'])
    expect(new Set(tags.map((t) => t.ticker))).toEqual(new Set([ticker]))
    expect(new Set(tags.map((t) => t.category)).size).toBe(tags.length)
  })

  it('has only well-formed tags: a known line, a strength, a reason and a source page', () => {
    const all = [...lineTags([...RESEARCHED_TICKERS]), ...minorTies([...RESEARCHED_TICKERS])]
    expect(all.length).toBeGreaterThan(0)
    for (const t of all) {
      expect(LINE_IDS).toContain(t.category)
      expect([1, 2, 3]).toContain(t.strength)
      expect(t.reason.length).toBeGreaterThan(10)
      const url = new URL(t.sourceUrl)
      expect(url.protocol).toMatch(/^https?:$/)
      // A page about the company, not a portal home page.
      expect(url.pathname.length + url.search.length).toBeGreaterThan(1)
    }
  })

  it('counts only moderate and major ties as crossing a line, and keeps the minor ties apart', () => {
    const all = [...RESEARCHED_TICKERS]
    expect(lineTags(all).length).toBeGreaterThan(0)
    expect(lineTags(all).every((t) => t.strength >= 2)).toBe(true)
    expect(minorTies(all).length).toBeGreaterThan(0)
    expect(minorTies(all).every((t) => t.strength === 1)).toBe(true)
    const key = (t: { ticker: string; category: string }) => `${t.ticker}|${t.category}`
    const crossing = new Set(lineTags(all).map(key))
    expect(minorTies(all).some((t) => crossing.has(key(t)))).toBe(false)
  })

  it('keeps Apple and Nvidia off Military & defense, and Lockheed Martin on it', () => {
    const military = (ticker: string) => lineTags([ticker]).some((t) => t.category === 'military')
    expect(military('AAPL')).toBe(false)
    expect(military('NVDA')).toBe(false)
    expect(military('LMT')).toBe(true)
    expect(minorTies(['AAPL']).some((t) => t.category === 'military')).toBe(true)
    // Nvidia's only ties are minor, so it crosses no line at all.
    expect(lineTags(['NVDA'])).toEqual([])
    expect(minorTies(['nvda']).map((t) => t.category).sort()).toEqual(['military', 'political'])
  })

  it('tags only companies that were researched', () => {
    const researched = new Set(RESEARCHED_TICKERS)
    for (const t of lineTags([...RESEARCHED_TICKERS])) expect(researched.has(t.ticker)).toBe(true)
    expect(lineTags(['NOPE'])).toEqual([])
  })

  it('says how the tags were made', () => {
    expect(TAGS_STATUS.short).toMatch(/AI-researched/)
    expect(lineCategories().every((c) => /reviewed/.test(c.basis))).toBe(true)
  })

  it('names a source by its publisher, or by its site', () => {
    expect(sourceName('https://www.fec.gov/data/committee/C00303024/')).toBe('FEC')
    expect(sourceName('https://www.sec.gov/Archives/edgar/data/34088/x.htm')).toBe('SEC filing')
    expect(sourceName('https://www.example.com/a/page')).toBe('example.com')
    expect(sourceName('not a link')).toBe('Source')
  })

  it('has sample alerts on known lines, newest first', () => {
    expect(SAMPLE_ALERTS.every((a) => LINE_IDS.includes(a.category))).toBe(true)
    const offsets = SAMPLE_ALERTS.map((a) => a.offsetMinutes)
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
  })
})
