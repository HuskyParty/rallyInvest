<script setup lang="ts">
// What-if: leave out companies, or whole lines, and see what it would have cost over the
// back-test. One answer up top (points a year and dollars on $10,000), the growth chart against
// the fund as it is, and the switches on the right. Nothing is bought or sold here.
// Laid out from Figma "8 · What-if redesign (Dec 8)", frames 432:211 and 432:497.
import { computed, ref } from 'vue'
import AppShell from '@/components/v7/AppShell.vue'
import CostOfValues from '@/components/v7/CostOfValues.vue'
import Toggle from '@/components/v7/Toggle.vue'
import { usePortfolioData } from '@/composables/usePortfolioData'
import { useWhatIf } from '@/composables/useWhatIf'
import { share, useLinesResult, whole } from '@/composables/useLinesResult'
import { TAGS_STATUS } from '@/data/lines'
import { START_USD } from '@/domain/backtest'
import { lastYears } from '@/domain/performance'
import { categoriesByTicker } from '@/domain/exposure'
import { useCatalogStore } from '@/state/catalog'
import { useDemoStore } from '@/state/demo'
import { plural, shortName } from '@/utils/format'
import { useTween } from '@/v7/tween.js'

const demo = useDemoStore()
const catalog = useCatalogStore()
const data = usePortfolioData()
const whatIf = useWhatIf(data)
const r = useLinesResult(data)

const loaded = computed(() => data.status.value === 'ready')
const bt = computed(() => whatIf.backtest.value)
/** The answer and the chart cover the past 3 years (the whole history if it is shorter), starting at $10,000. */
const YEARS = 3
const view = computed(() => (bt.value ? (lastYears(bt.value, YEARS, START_USD) ?? bt.value) : null))
const failed = computed(() => loaded.value && whatIf.status.value === 'error')
const hasExclusions = computed(() => whatIf.excluded.value.size > 0)
const isFund = computed(() => data.portfolio.value?.origin === 'fund')
/** "VOO" for a fund, "your portfolio" for a list of holdings or an account. */
const fundLabel = computed(() => (isFund.value ? r.fund.value : 'your portfolio'))

/** "Broadcom, Palantir and Micron"; past `max`, "Broadcom, Palantir and 3 more". */
function andList(names: string[], max = 3): string {
  if (names.length <= 1) return names.join('')
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `${names.slice(0, max - 1).join(', ')} and ${names.length - max + 1} more`
}

/** "Palantir", not "Palantir Technologies". */
const nameOf = (ticker: string) => shortName(data.nameOf(ticker))

/** A share of the fund, never "0.0%" for something that is there. */
const pctOf = (n: number) => (n > 0 && n < 0.0005 ? '<0.1%' : share(n))

// Whole lines: the selected lines that something in the fund crosses.
const lineRows = computed(() =>
  whatIf.exposuresBefore.value
    .filter((e) => e.count > 0)
    .sort((a, b) => b.usd - a.usd)
    .map((e) => ({
      id: e.category,
      label: catalog.label(e.category),
      color: catalog.color(e.category),
      sub: `${plural(e.count, 'company', 'companies')} · ${pctOf(r.ofMoney(e.usd))} of ${fundLabel.value}`,
      on: demo.exclusions.categories.includes(e.category),
    })),
)
const linesOff = computed(() => lineRows.value.filter((l) => l.on).length)

// Companies: what you left out by hand (or just switched), topped up to three with the biggest on your lines.
const SHOW = 3
/** Rows switched here stay put, so a row never jumps away from under the pointer. */
const touched = ref(new Set<string>())
function toggleCompany(ticker: string) {
  touched.value = new Set(touched.value).add(ticker)
  demo.toggleExcludedTicker(ticker)
}
const linesOf = computed(() => categoriesByTicker(data.tags.value, data.selectedIds.value))
const viaLine = (ticker: string) => (linesOf.value.get(ticker) ?? []).filter((c) => demo.exclusions.categories.includes(c))
const candidates = computed(() =>
  data.rows.value
    .filter((row) => linesOf.value.has(row.ticker) || demo.exclusions.tickers.includes(row.ticker) || touched.value.has(row.ticker))
    .sort((a, b) => b.weight - a.weight),
)
const companyRows = computed(() => {
  const pinned = (ticker: string) => demo.exclusions.tickers.includes(ticker) || touched.value.has(ticker)
  const kept = candidates.value.filter((row) => pinned(row.ticker))
  const fill = candidates.value.filter((row) => !pinned(row.ticker)).slice(0, Math.max(0, SHOW - kept.length))
  return [...kept, ...fill].sort((a, b) => b.weight - a.weight).map((row) => {
    const lines = linesOf.value.get(row.ticker) ?? []
    const via = viaLine(row.ticker)
    return {
      ticker: row.ticker,
      name: nameOf(row.ticker),
      color: lines[0] ? catalog.color(lines[0]) : 'var(--mute)',
      sub: via.length ? `Left out with ${andList(via.map(catalog.label))}` : `${lines.length ? catalog.label(lines[0]) : 'Not on your lines'} · ${pctOf(row.weight)} of ${fundLabel.value}`,
      on: whatIf.excluded.value.has(row.ticker),
      locked: via.length > 0,
    }
  })
})
const excludedRows = computed(() => data.rows.value.filter((row) => whatIf.excluded.value.has(row.ticker)))
const leftOutShare = computed(() => excludedRows.value.reduce((sum, row) => sum + row.weight, 0))
const kept = computed(() => data.rows.value.length - excludedRows.value.length + Object.keys(whatIf.plan.value.swaps).length)

/** What was left out, in words: whole lines first, then companies switched off by hand. */
const leftOutParts = computed(() => [
  ...lineRows.value.filter((l) => l.on).map((l) => `${l.label} companies`),
  ...excludedRows.value
    .filter((row) => !viaLine(row.ticker).length)
    .sort((a, b) => b.weight - a.weight)
    .map((row) => nameOf(row.ticker)),
])
const leftOutWords = computed(() => andList(leftOutParts.value))
const withoutShort = computed(() => (excludedRows.value.length === 1 ? `Without ${nameOf(excludedRows.value[0].ticker)}` : `Without these ${excludedRows.value.length}`))

// The answer
const points = computed(() => (view.value ? view.value.annualizedPct.filtered - view.value.annualizedPct.original : 0))
const shown = useTween(points)
const flat = computed(() => Math.abs(points.value) < 0.005)
const sentence = computed(() => {
  if (flat.value) return `a year. Leaving out ${leftOutWords.value} would have made almost no difference.`
  return `a year. That’s what leaving out ${leftOutWords.value} would have ${points.value < 0 ? 'cost you' : 'added'}.`
})
const end = (s: number[] | undefined) => s?.at(-1) ?? START_USD
const years = computed(() => {
  const d = view.value?.dates
  if (!d || d.length < 2) return 0
  return Math.max(1, Math.round((Date.parse(d[d.length - 1]) - Date.parse(d[0])) / (365.25 * 864e5)))
})
const dollarLine = computed(() => {
  if (!view.value) return ''
  const gap = end(view.value.filtered) - end(view.value.original)
  const after = `after ${plural(years.value, 'year')}`
  if (Math.abs(gap) < 1) return `On ${whole(START_USD)} in ${fundLabel.value}, you’d have about the same ${after}.`
  return `On ${whole(START_USD)} in ${fundLabel.value}, you’d have ${whole(Math.abs(gap))} ${gap < 0 ? 'less' : 'more'} ${after}.`
})
const month = (s: string) => new Date(s).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const eyebrow = computed(() => {
  const d = view.value?.dates
  if (!d?.length) return 'Running the back-test…'
  return `Past ${plural(years.value, 'year')} · ${month(d[0])} to ${month(d[d.length - 1])}`
})

// Growth of $10,000: the fund as it is, and without what you left out.
const W = 736
const H = 236
const PLOT = { l: 52, r: 618, t: 10, b: 198.57 }
const N = computed(() => view.value?.dates.length ?? 0)
const range = computed(() => {
  if (!view.value) return { lo: 0, hi: 1, ticks: [] as number[] }
  const all = [...view.value.original, ...(hasExclusions.value ? view.value.filtered : [])]
  const min = Math.min(...all)
  const max = Math.max(...all)
  // The smallest round step that draws the range in four gaps or fewer.
  const step = [500, 1000, 2000, 2500, 5000, 10000, 20000].find((s) => Math.ceil(max / s) - Math.floor(min / s) <= 4) ?? 50000
  const lo = Math.floor(min / step) * step
  const hi = Math.max(Math.ceil(max / step) * step, lo + step)
  const ticks: number[] = []
  for (let t = lo; t <= hi; t += step) ticks.push(t)
  return { lo, hi, ticks }
})
const x = (i: number) => PLOT.l + (N.value > 1 ? i / (N.value - 1) : 0) * (PLOT.r - PLOT.l)
const y = (v: number) => PLOT.t + (1 - (v - range.value.lo) / (range.value.hi - range.value.lo)) * (PLOT.b - PLOT.t)
/** The first day, the last close of each month, and the last day: a calm line at this size. */
const monthEnds = computed(() => {
  const d = view.value?.dates ?? []
  return d.map((_, i) => i).filter((i) => i === 0 || i === d.length - 1 || d[i].slice(0, 7) !== d[i + 1].slice(0, 7))
})
const path = (s: number[]) => monthEnds.value.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(s[i]).toFixed(1)}`).join('')
const tickLabel = (t: number) => `$${(t / 1000).toFixed(t % 1000 ? 1 : 0)}K`
/** The first date, each anniversary of it, and the last date (dropping an anniversary that would crowd it). */
const dateTicks = computed(() => {
  const d = view.value?.dates ?? []
  if (d.length < 2) return []
  const first = new Date(d[0])
  const out = [{ i: 0, label: month(d[0]) }]
  for (let k = 1; ; k++) {
    const target = Date.UTC(first.getUTCFullYear() + k, first.getUTCMonth(), first.getUTCDate())
    const i = d.findIndex((s) => Date.parse(s) >= target)
    if (i < 0 || (d.length - 1 - i) / (d.length - 1) < 0.12) break
    out.push({ i, label: month(d[i]) })
  }
  out.push({ i: d.length - 1, label: month(d[d.length - 1]) })
  return out
})
const series = computed(() => {
  if (!view.value) return []
  const out = [{ key: 'original', name: isFund.value ? r.fund.value : 'As it is', values: view.value.original }]
  if (hasExclusions.value) out.push({ key: 'filtered', name: withoutShort.value, values: view.value.filtered })
  return out
})
/** End labels sit beside each line's last point, nudged apart when they would overlap. */
const endLabels = computed(() => {
  const labels = series.value.map((s) => ({ key: s.key, name: s.name, value: whole(s.values.at(-1)!), top: y(s.values.at(-1)!) - 15 }))
  if (labels.length === 2) {
    const [a, b] = labels[0].top <= labels[1].top ? [labels[0], labels[1]] : [labels[1], labels[0]]
    const overlap = a.top + 34 - b.top
    if (overlap > 0) {
      a.top -= overlap / 2
      b.top += overlap / 2
    }
  }
  return labels
})
const chartSummary = computed(() =>
  view.value
    ? `Growth of ${whole(START_USD)}. ${fundLabel.value} as it is: ${whole(end(view.value.original))}.` +
      (hasExclusions.value ? ` Without ${leftOutWords.value}: ${whole(end(view.value.filtered))}.` : '')
    : '',
)
</script>

<template>
  <AppShell active="whatif" title="What would it cost?" :body="`Leave out the companies you don’t want and see how your fund would have done over the past ${YEARS} years. Nothing is bought or sold.`">
    <div v-if="!demo.portfolio" class="empty">
      <p class="display">No fund yet.</p>
      <p class="dim">Check a fund or a few tickers first.</p>
      <RouterLink to="/check" class="btn btn-primary">Check a Fund</RouterLink>
    </div>
    <div v-else-if="!demo.account && !demo.isConnected" class="empty">
      <p class="display">Save your lines first.</p>
      <p class="dim">What-if comes with a free account.</p>
      <RouterLink to="/check/receipt?dialog=save" class="btn btn-primary">Create Free Account</RouterLink>
    </div>
    <div v-else-if="data.status.value === 'error'" class="card-pad err" role="alert">
      <span class="tag" style="align-self: flex-start"><i class="dot" style="background: var(--flare)" />Data unavailable</span>
      <b>Your holdings didn’t load.</b>
      <p class="dim">Rally won’t show old numbers. Your switches are saved.</p>
      <button class="btn btn-primary" style="align-self: flex-start" @click="data.reload()">Try Again</button>
    </div>
    <div v-else-if="!loaded" class="grid" aria-busy="true">
      <div class="col"><div class="sk" style="height: 250px" /><div class="sk" style="height: 470px" /></div>
      <aside class="side"><div class="sk" style="height: 280px" /><div class="sk" style="height: 250px" /></aside>
    </div>

    <div v-else class="grid">
      <div class="col">
        <section v-if="failed" class="card answer" role="alert">
          <span class="tag" style="align-self: flex-start"><i class="dot" style="background: var(--flare)" />Back-test unavailable</span>
          <p class="none">The back-test didn’t come through.</p>
          <p class="money">Rally won’t show old returns. Your switches are saved, so change them on the right or try again.</p>
          <div class="btns">
            <button class="btn btn-primary btn-sm" @click="whatIf.recalculate()">Try Again</button>
            <button class="btn btn-secondary btn-sm" @click="demo.clearExclusions()">Clear Everything</button>
          </div>
        </section>

        <template v-else>
          <!-- The answer -->
          <section class="card answer" :class="{ pending: whatIf.pending.value }" aria-live="polite" :aria-busy="!bt || whatIf.pending.value">
            <div class="eyebrow">
              <p class="eb">{{ eyebrow }}</p>
              <span class="flags" :title="TAGS_STATUS.basis"><i class="dot" style="background: var(--sun); width: 6px; height: 6px" />Flags in review</span>
            </div>
            <div v-if="!view" class="sk" style="height: 120px; width: 70%" />
            <template v-else-if="hasExclusions">
              <div class="big-row">
                <p class="big" :class="{ up: !flat && points > 0 }">{{ Math.abs(shown).toFixed(2) }}%</p>
                <p class="sentence">{{ sentence }}</p>
              </div>
              <p class="money">{{ dollarLine }}</p>
            </template>
            <template v-else>
              <p class="none">Nothing is left out yet.</p>
              <p class="money">Switch on a company or a whole line to see what it would have cost.</p>
            </template>
          </section>

          <!-- Growth of $10,000 -->
          <section class="card growth">
            <h3>Growth of {{ whole(START_USD) }}</h3>
            <template v-if="view">
              <svg :viewBox="`0 0 ${W} ${H}`" class="chart" role="img" :aria-label="chartSummary">
                <g v-for="t in range.ticks" :key="t">
                  <line x1="48" x2="622" :y1="y(t)" :y2="y(t)" class="grid-l" />
                  <text x="11" :y="y(t) + 4" class="ax">{{ tickLabel(t) }}</text>
                </g>
                <text
                  v-for="(d, k) in dateTicks"
                  :key="d.i"
                  :x="k === 0 ? 48 : k === dateTicks.length - 1 ? 622 : x(d.i)"
                  :y="H - 8"
                  class="ax"
                  :text-anchor="k === 0 ? 'start' : k === dateTicks.length - 1 ? 'end' : 'middle'"
                >
                  {{ d.label }}
                </text>
                <path v-for="s in series" :key="s.key" :d="path(s.values)" class="ln" :class="s.key" />
                <g v-for="l in endLabels" :key="l.key" class="end" :class="l.key">
                  <text x="630" :y="l.top + 11" class="en">{{ l.name }}</text>
                  <text x="630" :y="l.top + 27" class="ev">{{ l.value }}</text>
                </g>
              </svg>
              <div class="compare">
                <div class="cr">
                  <i class="sw" style="background: var(--mute)" />
                  <span class="cn">{{ isFund ? `${r.fund.value} as it is` : 'Your portfolio as it is' }}</span>
                  <span class="cp">{{ view.annualizedPct.original.toFixed(2) }}% a year</span>
                  <span class="cm">{{ whole(START_USD) }} → {{ whole(end(view.original)) }}</span>
                </div>
                <div v-if="hasExclusions" class="cr mine">
                  <i class="sw" style="background: var(--cream)" />
                  <span class="cn">Without {{ leftOutWords }}</span>
                  <span class="cp">{{ view.annualizedPct.filtered.toFixed(2) }}% a year</span>
                  <span class="cm">{{ whole(START_USD) }} → {{ whole(end(view.filtered)) }}</span>
                </div>
              </div>
              <p class="note">Past results don’t predict future returns.</p>
            </template>
            <div v-else class="sk" style="height: 236px" />
          </section>

          <!-- Performance and risk over 1, 3 and 5 years -->
          <CostOfValues v-if="bt" :backtest="bt" :has-exclusions="hasExclusions" :pending="whatIf.pending.value" />
        </template>
      </div>

      <aside class="side">
        <section class="card switches" aria-labelledby="companies-h">
          <div class="sh">
            <h3 id="companies-h">Companies</h3>
            <span>{{ excludedRows.length ? `${excludedRows.length} left out` : 'None left out' }}</span>
          </div>
          <p v-if="!companyRows.length" class="note">Nothing in {{ fundLabel }} crosses your lines.</p>
          <div v-for="c in companyRows" :key="c.ticker" class="sr">
            <span class="box mono">{{ c.ticker }}</span>
            <span class="t">
              <b>{{ c.name }}</b>
              <small><i class="dot" :style="{ background: c.color, width: '7px', height: '7px' }" />{{ c.sub }}</small>
            </span>
            <Toggle compact :model-value="c.on" :disabled="c.locked" :label="`Leave out ${c.name}`" @update:model-value="toggleCompany(c.ticker)" />
          </div>
          <p v-if="excludedRows.length" class="note">Their {{ share(leftOutShare) }} is spread across the other {{ kept.toLocaleString('en-US') }} companies in {{ fundLabel }}.</p>
          <p v-else-if="companyRows.length" class="note">
            The biggest companies on your {{ plural(lineRows.length, 'line') }}. See them all in <RouterLink to="/basket" class="lnk">Basket</RouterLink>.
          </p>
        </section>

        <section class="card switches" aria-labelledby="lines-h">
          <div class="sh">
            <h3 id="lines-h">Whole lines</h3>
            <span>{{ linesOff ? `${linesOff} left out` : 'None left out' }}</span>
          </div>
          <p v-if="!lineRows.length" class="note">Nothing in {{ fundLabel }} crosses your lines. <RouterLink to="/lines" class="lnk">Change Lines</RouterLink></p>
          <div v-for="l in lineRows" :key="l.id" class="sr">
            <span class="box"><i class="dot" :style="{ background: l.color, width: '12px', height: '12px' }" /></span>
            <span class="t"><b>{{ l.label }}</b><small>{{ l.sub }}</small></span>
            <Toggle compact :model-value="l.on" :label="`Leave out every ${l.label} company`" @update:model-value="demo.toggleExcludedCategory(l.id)" />
          </div>
        </section>

        <div class="build">
          <RouterLink v-if="hasExclusions" to="/basket" class="btn btn-primary btn-block">Build This Basket</RouterLink>
          <button v-else class="btn btn-primary btn-block" disabled>Build This Basket</button>
          <p>{{ hasExclusions ? 'You’ll see every trade before anything is placed.' : 'Leave out at least one company to build a basket.' }}</p>
        </div>
      </aside>
    </div>
  </AppShell>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: 800px 456px; justify-content: space-between; gap: 24px; align-items: start; }
.col, .side { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.side { position: sticky; top: 100px; }
.card { display: flex; flex-direction: column; }

/* The answer */
.answer { padding: 28px 32px; gap: 16px; }
.answer.pending .big-row, .answer.pending .money { opacity: 0.45; transition: opacity 0.15s; }
.eyebrow { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.eb { font-family: var(--mono); font-weight: 500; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dim); }
.flags { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; background: #2f2c39; font-family: var(--body); font-weight: 500; font-size: 12px; letter-spacing: 0; text-transform: none; color: var(--dim); white-space: nowrap; }
.big-row { display: flex; align-items: center; gap: 24px; }
.big { font-family: var(--display); font-size: 120px; line-height: 1; color: var(--cream); white-space: nowrap; transition: color 0.3s; }
.big.up { color: var(--green); }
.sentence { flex: 1; font-weight: 500; font-size: 22px; line-height: 1.4; color: var(--white); }
.none { font-weight: 600; font-size: 40px; line-height: 1.3; color: var(--cream); }
.money { font-size: 16px; color: var(--dim); }
.btns { display: flex; gap: 10px; flex-wrap: wrap; }

/* Growth of $10,000 */
.growth { padding: 24px 32px; gap: 18px; }
.growth h3, .sh h3 { font-weight: 600; font-size: 20px; letter-spacing: -0.01em; color: var(--white); }
.chart { width: 100%; height: auto; overflow: visible; }
.grid-l { stroke: var(--line); stroke-width: 1; }
.ax { fill: var(--dim); font-family: var(--mono); font-weight: 500; font-size: 12px; }
.ln { fill: none; stroke-linejoin: round; stroke-linecap: round; }
.ln.original { stroke: #8c8797; stroke-width: 2.5; }
.ln.filtered { stroke: var(--cream); stroke-width: 3; }
.en { font-weight: 600; font-size: 12px; }
.ev { font-family: var(--mono); font-weight: 500; font-size: 12px; }
.end.original text { fill: var(--mute); }
.end.filtered text { fill: var(--cream); }
.compare { display: flex; flex-direction: column; }
.cr { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--line); font-size: 15px; color: var(--dim); }
.sw { width: 14px; height: 3px; border-radius: 2px; flex: none; }
.cn { flex: 1; min-width: 0; }
.cp { width: 130px; text-align: right; }
.cm { width: 180px; text-align: right; font-family: var(--mono); font-weight: 500; color: var(--white); }
.cr.mine .cn { font-weight: 500; color: var(--white); }
.cr.mine .cm { color: var(--cream); }
.note { font-size: 13px; line-height: 1.5; color: var(--dim); }

/* Switches */
.switches { padding: 18px 18px 14px; gap: 4px; }
.sh { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 6px; }
.sh span { font-size: 13px; color: var(--dim); white-space: nowrap; }
.sr { display: flex; align-items: center; gap: 12px; padding: 10px 0; }
.box { width: 52px; height: 40px; border-radius: 10px; background: #2f2c39; display: grid; place-items: center; font-weight: 500; font-size: 11px; color: var(--cream); flex: none; }
.t { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.t b { font-weight: 500; font-size: 15px; color: var(--white); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.t small { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--dim); }
.lnk { color: var(--link); }
.build { display: flex; flex-direction: column; gap: 10px; }
.build .btn { height: 56px; font-size: 16px; }
.build .btn:disabled { background: #6b5a2c; color: rgba(23, 22, 29, 0.75); cursor: not-allowed; filter: none; transform: none; }
.build p { font-size: 13px; color: var(--dim); text-align: center; }

.empty { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; margin-top: 20px; }
.empty .display { font-size: 72px; color: var(--cream); }
.err { gap: 12px; max-width: 640px; }
.err b { font-size: 20px; color: var(--white); }
.sk { border-radius: 20px; background: linear-gradient(90deg, #2a2832, #34313d, #2a2832); background-size: 200% 100%; animation: shimmer 1.4s linear infinite; }
@keyframes shimmer { to { background-position: -200% 0; } }

@media (max-width: 1330px) {
  .grid { grid-template-columns: minmax(0, 1fr); }
  .side { position: static; }
}
/* Phone and narrow windows: the number sits above its sentence, and the comparison rows wrap. */
@media (max-width: 640px) {
  .answer { padding: 22px 20px; }
  .eyebrow { flex-wrap: wrap; gap: 8px 16px; }
  .big-row { flex-wrap: wrap; gap: 8px; }
  .big { font-size: 84px; }
  .sentence { flex-basis: 100%; font-size: 18px; }
  .cr { flex-wrap: wrap; row-gap: 4px; }
  .cn { flex-basis: calc(100% - 24px); }
  .cp, .cm { width: auto; text-align: left; }
  .cm { margin-left: auto; }
  .empty .display { font-size: 48px; }
}
</style>
