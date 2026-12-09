// Rally's lines: the nine issues from the Rally Investor Survey (question 11).
// Which companies cross which line comes from ./generated/line-tags.json: tags researched by
// Claude with web search (scripts/data/tag_lines.py), each with a source page about that company.
// They are still being reviewed by the team (docs/tags-review.csv). Do not edit the JSON by hand;
// remove a tag through scripts/data/line_tag_removed.json and run the script with --export.
import generated from './generated/line-tags.json'
import { splitByStrength } from '@/domain/exposure'
import type { Alert, Category, CategoryId, ValuesTag } from '@/types'

export interface Line {
  id: CategoryId
  label: string
  /** One plain line under the name, so every line is clear on its own */
  description: string
  color: string
  /** Picked by default for someone who hasn't chosen their lines yet */
  featured: boolean
}

export const LINES: Line[] = [
  { id: 'military', label: 'Military & defense', description: 'Weapons makers and military contracts', color: 'var(--flare)', featured: true },
  { id: 'environment', label: 'Environment & climate', description: 'Pollution, emissions and environmental violations', color: 'var(--sun)', featured: true },
  { id: 'human_rights', label: 'Human rights & conflict', description: 'Ties to detention, surveillance or war zones', color: 'var(--violet)', featured: true },
  { id: 'labor', label: 'Labor practices', description: 'Safety violations, wage cases and how workers are treated', color: 'var(--signal)', featured: true },
  { id: 'privacy', label: 'Data privacy', description: 'Privacy fines and misuse of personal data', color: 'var(--bubblegum)', featured: true },
  { id: 'political', label: 'Political donations', description: 'Company PAC donations and lobbying', color: 'var(--cream)', featured: false },
  { id: 'diversity', label: 'Diversity & inclusion', description: 'Discrimination cases and fair hiring and pay', color: '#5fc8d0', featured: false },
  { id: 'taxes', label: 'Corporate taxes', description: 'Tax avoidance and use of tax havens', color: '#c8bfa6', featured: false },
  { id: 'animal', label: 'Animal welfare', description: 'Animal testing and factory farming', color: '#a3d977', featured: false },
]

export const LINE_IDS = LINES.map((l) => l.id)
export const lineById = (id: CategoryId) => LINES.find((l) => l.id === id) ?? null

/** How the tags were made, shown wherever the app explains a flag. */
export const TAGS_STATUS = {
  short: 'AI-researched values tags, in review',
  basis: 'AI-researched from public sources, still being reviewed',
  model: generated.meta.models.join(', '),
  generatedOn: generated.meta.generatedOn,
}

const LINE_SET = new Set<string>(LINE_IDS)
const TAGS: ValuesTag[] = generated.tags.flatMap((t) =>
  LINE_SET.has(t.category) && [1, 2, 3].includes(t.strength)
    ? [{ ticker: t.ticker, category: t.category as CategoryId, strength: t.strength as 1 | 2 | 3, reason: t.reason, sourceUrl: t.sourceUrl }]
    : [],
)
const byTicker = (tags: ValuesTag[]) => {
  const map = new Map<string, ValuesTag[]>()
  for (const tag of tags) map.set(tag.ticker, [...(map.get(tag.ticker) ?? []), tag])
  return map
}
const SPLIT = splitByStrength(TAGS)
const CROSSING_BY_TICKER = byTicker(SPLIT.crossing)
const MINOR_BY_TICKER = byTicker(SPLIT.minor)
const pick = (map: Map<string, ValuesTag[]>, tickers: string[]) => [...new Set(tickers.map((t) => t.toUpperCase()))].flatMap((ticker) => map.get(ticker) ?? [])

/** Companies that were researched. A company outside this list is never flagged. */
export const RESEARCHED_TICKERS: readonly string[] = generated.researched

/**
 * The tags that count as crossing a line for the given tickers (each company may cross more than
 * one line). Minor ties are left out by the shared rule in src/domain/exposure.ts.
 */
export function lineTags(tickers: string[]): ValuesTag[] {
  return pick(CROSSING_BY_TICKER, tickers)
}

/** The minor ties for the given tickers: shown with their source, never counted as crossing a line. */
export function minorTies(tickers: string[]): ValuesTag[] {
  return pick(MINOR_BY_TICKER, tickers)
}

// Publishers a reader will recognise, by site. Anything else is shown by its site name.
const PUBLISHERS: Record<string, string> = {
  'sec.gov': 'SEC filing',
  'usaspending.gov': 'USAspending.gov',
  'epa.gov': 'EPA',
  'osha.gov': 'OSHA',
  'dol.gov': 'U.S. Department of Labor',
  'justice.gov': 'U.S. Department of Justice',
  'ftc.gov': 'FTC',
  'fec.gov': 'FEC',
  'eeoc.gov': 'EEOC',
  'nlrb.gov': 'NLRB',
  'defense.gov': 'U.S. Department of Defense',
  'war.gov': 'U.S. Department of War',
  'opensecrets.org': 'OpenSecrets',
  'goodjobsfirst.org': 'Violation Tracker',
  'reuters.com': 'Reuters',
  'apnews.com': 'AP News',
  'nytimes.com': 'The New York Times',
  'wsj.com': 'The Wall Street Journal',
  'bloomberg.com': 'Bloomberg',
  'cnbc.com': 'CNBC',
  'theguardian.com': 'The Guardian',
  'npr.org': 'NPR',
}

/** The publisher of a tag's source page, from its address. */
export function sourceName(url: string): string {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return 'Source'
  }
  const known = Object.keys(PUBLISHERS).find((site) => host === site || host.endsWith(`.${site}`))
  return known ? PUBLISHERS[known] : host
}

export const lineCategories = (): Category[] =>
  LINES.map((l) => ({ id: l.id, label: l.label, featured: l.featured, basis: TAGS_STATUS.basis, color: l.color, description: l.description }))

/** Sample updates for Receipts: what a new public record on a held company would look like. */
export const SAMPLE_ALERTS: Alert[] = [
  { id: 'a1', type: 'filing', ticker: 'XOM', category: 'environment', offsetMinutes: 95, summary: 'ExxonMobil says it explores for and produces oil and natural gas.' },
  { id: 'a2', type: 'new_tag', ticker: 'LMT', category: 'military', offsetMinutes: 260, summary: 'Lockheed Martin has a new federal contract on file.' },
  { id: 'a3', type: 'new_tag', ticker: 'PLTR', category: 'human_rights', offsetMinutes: 1440, summary: 'Palantir has a new contract award posted with ICE.' },
  { id: 'a4', type: 'filing', ticker: 'DIS', category: 'privacy', offsetMinutes: 2880, summary: 'Disney filed its quarterly report with an update on the FTC settlement over children’s data.' },
  { id: 'a5', type: 'new_tag', ticker: 'COST', category: 'labor', offsetMinutes: 4320, summary: 'The NLRB posted a new decision in a case about Costco workers.' },
]
