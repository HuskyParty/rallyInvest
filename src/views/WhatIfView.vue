<script setup lang="ts">
// What-if: leave out companies or whole lines and see what it would have cost in the back-test.
// One signed answer up top, the growth of $10,000 next to the fund as it is and the S&P 500, and
// the switches on the right. Nothing is bought or sold here.
//
// Every number is for the whole back-test, the same one Basket and Basket review read, so the
// pages agree. A cost always carries a minus sign and a gain a plus sign: colour alone never
// tells them apart.
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import AppShell from '@/components/v7/AppShell.vue'
import CostOfValues from '@/components/v7/CostOfValues.vue'
import Toggle from '@/components/v7/Toggle.vue'
import Modal from '@/components/v7/Modal.vue'
import { usePortfolioData } from '@/composables/usePortfolioData'
import { useWhatIf } from '@/composables/useWhatIf'
import { share, whole } from '@/composables/useLinesResult'
import { provider } from '@/data'
import { TAGS_STATUS } from '@/data/lines'
import { START_USD } from '@/domain/backtest'
import { categoriesByTicker } from '@/domain/exposure'
import { shortName } from '@/domain/portfolio'
import { useCatalogStore } from '@/state/catalog'
import { useDemoStore } from '@/state/demo'
import type { Security } from '@/types'
import { companyShortName, plural, signedPct } from '@/utils/format'
import { useTween } from '@/v7/tween.js'

const demo = useDemoStore()
const catalog = useCatalogStore()
const data = usePortfolioData()
const whatIf = useWhatIf(data)

const name = computed(() => (data.portfolio.value ? shortName(data.portfolio.value) : ''))
const isFund = computed(() => data.portfolio.value?.origin === 'fund')
/** "VOO" for a fund, "your portfolio" for a list of holdings or an account. */
const fundLabel = computed(() => (isFund.value ? name.value : 'your portfolio'))
const loaded = computed(() => data.status.value === 'ready')
const bt = computed(() => whatIf.backtest.value)
const failed = computed(() => loaded.value && whatIf.status.value === 'error')
const hasExclusions = computed(() => whatIf.excluded.value.size > 0)
/** "Broadcom, Palantir and Micron"; past `max`, "Broadcom, Palantir and 3 more". */
function andList(names: string[], max = 3): string {
  if (names.length <= 1) return names.join('')
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `${names.slice(0, max - 1).join(', ')} and ${names.length - max + 1} more`
}
/** "Palantir", not "Palantir Technologies Inc." */
const nameOf = (ticker: string) => companyShortName(data.nameOf(ticker))
const ofMoney = (usd: number) => (data.portfolio.value?.totalUsd ? usd / data.portfolio.value.totalUsd : 0)
/** A share of the fund, never "0.0%" for something that is there. */
const pctOf = (n: number) => (n > 0 && n < 0.0005 ? '<0.1%' : share(n))

// Whole lines: the selected lines that something you hold crosses, biggest first.
const linesOf = computed(() => categoriesByTicker(data.tags.value, data.selectedIds.value))
const lineRows = computed(() =>
  whatIf.exposuresBefore.value
    .filter((e) => e.count > 0)
    .sort((a, b) => b.usd - a.usd)
    .map((e) => ({
      id: e.category,
      label: catalog.label(e.category),
      color: catalog.color(e.category),
      sub: `${plural(e.count, 'company', 'companies')} · ${pctOf(ofMoney(e.usd))} of ${fundLabel.value}`,
      on: demo.exclusions.categories.includes(e.category),
    })),
)
const linesOff = computed(() => lineRows.value.filter((l) => l.on).length)

// Companies: everything on your lines (or left out by hand), biggest first. The first few show;
// "Show All" opens the rest in place. A company left out by hand always shows.
const SHOW = 5
const showAll = ref(false)
const viaLine = (ticker: string) => (linesOf.value.get(ticker) ?? []).filter((c) => demo.exclusions.categories.includes(c))
const candidates = computed(() =>
  data.rows.value.filter((row) => linesOf.value.has(row.ticker) || demo.exclusions.tickers.includes(row.ticker)).sort((a, b) => b.weight - a.weight),
)
const companyRows = computed(() =>
  candidates.value
    .filter((row, i) => showAll.value || i < SHOW || demo.exclusions.tickers.includes(row.ticker))
    .map((row) => {
      const lines = linesOf.value.get(row.ticker) ?? []
      const via = viaLine(row.ticker)
      const swap = whatIf.plan.value.swaps[row.ticker]
      const on = whatIf.excluded.value.has(row.ticker)
      let sub = `${lines.length ? lines.map(catalog.label).join(', ') : 'Not on your lines now'} · ${pctOf(row.weight)}`
      if (swap) sub = `Swapped for ${swap}`
      else if (via.length) sub = `Left out with ${andList(via.map(catalog.label))}`
      return { ticker: row.ticker, name: nameOf(row.ticker), color: lines[0] ? catalog.color(lines[0]) : 'var(--mute)', sub, on, locked: via.length > 0, swap }
    }),
)
const excludedRows = computed(() => data.rows.value.filter((r) => whatIf.excluded.value.has(r.ticker)))
const leftOutShare = computed(() => excludedRows.value.reduce((sum, row) => sum + row.weight, 0))

/** What was left out, in words: whole lines first, then companies switched off by hand. */
const leftOutWords = computed(() =>
  andList([
      ...lineRows.value.filter((l) => l.on).map((l) => `${l.label} companies`),
      ...excludedRows.value
        .filter((row) => !viaLine(row.ticker).length)
        .sort((a, b) => b.weight - a.weight)
        .map((row) => nameOf(row.ticker)),
  ]),
)

// The answer: the yearly return with what you left out, minus the yearly return as it is.
const points = computed(() => whatIf.points.value)
const shown = useTween(points)
const FLAT = 0.005
const direction = computed(() => (Math.abs(points.value) < FLAT ? 'flat' : points.value < 0 ? 'down' : 'up'))
/** Always signed: "−0.56%" or "+0.75%". Flat is a plain "0.00%". */
const bigNumber = computed(() => (direction.value === 'flat' ? '0.00%' : signedPct(direction.value === 'down' ? -Math.abs(shown.value) : Math.abs(shown.value))))
const period = computed(() => {
  const d = bt.value?.dates
  if (!d || d.length < 2) return null
  const month = (s: string) => new Date(s).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  const years = (Date.parse(d[d.length - 1]) - Date.parse(d[0])) / (365.25 * 864e5)
  const whole = Math.round(years)
  const length = whole >= 1 && Math.abs(years - whole) < 0.2 ? plural(whole, 'year') : plural(Math.max(1, Math.round(years * 12)), 'month')
  return { length, from: month(d[0]), to: month(d[d.length - 1]) }
})
const sentence = computed(() => {
  const size = `${Math.abs(points.value).toFixed(2)}% a year`
  if (direction.value === 'flat') return `Leaving out ${leftOutWords.value} would have made almost no difference.`
  return `Leaving out ${leftOutWords.value} would have ${direction.value === 'down' ? 'cost you' : 'added'} ${size}.`
})
const endOf = (s: number[] | undefined) => s?.at(-1) ?? START_USD
const dollarLine = computed(() => {
  if (!bt.value || !period.value) return ''
  const gap = endOf(bt.value.filtered) - endOf(bt.value.original)
  const where = `On ${whole(START_USD)} in ${fundLabel.value}`
  if (Math.abs(gap) < 1) return `${where}, that’s about the same after ${period.value.length}.`
  return `${where}, that’s ${whole(Math.abs(gap))} ${gap < 0 ? 'less' : 'more'} after ${period.value.length}.`
})

// Growth of $10,000, drawn at the card's real width so the labels stay readable on a phone.
const tracksBenchmark = computed(() => !!bt.value && bt.value.original.every((v, i) => Math.abs(v - bt.value!.benchmark[i]) < 0.5))
const series = computed(() => {
  if (!bt.value) return []
  const out = [{ key: 'original', label: isFund.value ? `${name.value} as it is` : 'Your portfolio as it is', values: bt.value.original, pct: bt.value.annualizedPct.original }]
  if (hasExclusions.value) out.push({ key: 'filtered', label: `Without ${leftOutWords.value}`, values: bt.value.filtered, pct: bt.value.annualizedPct.filtered })
  if (!tracksBenchmark.value) out.push({ key: 'benchmark', label: 'S&P 500', values: bt.value.benchmark, pct: bt.value.annualizedPct.benchmark })
  return out
})
const W = ref(736)
const H = 240
const PAD = { l: 46, r: 6, t: 10, b: 26 }
const chartBox = ref<HTMLElement | null>(null)
const sizer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => (W.value = Math.max(240, Math.round(entry.contentRect.width))))
watch(chartBox, (el, old) => {
  if (old) sizer?.unobserve(old)
  if (el) sizer?.observe(el)
})
onBeforeUnmount(() => sizer?.disconnect())
const N = computed(() => bt.value?.dates.length ?? 0)
const range = computed(() => {
  const all = series.value.flatMap((s) => s.values)
  if (!all.length) return { lo: 0, hi: 1, ticks: [] as number[] }
  const min = Math.min(...all)
  const max = Math.max(...all)
  // The smallest round step that covers the range in five gaps or fewer.
  const step = [500, 1000, 2000, 2500, 5000, 10000, 20000].find((s) => Math.ceil(max / s) - Math.floor(min / s) <= 5) ?? 50000
  const lo = Math.floor(min / step) * step
  const hi = Math.max(Math.ceil(max / step) * step, lo + step)
  const ticks: number[] = []
  for (let t = lo; t <= hi; t += step) ticks.push(t)
  return { lo, hi, ticks }
})
const x = (i: number) => PAD.l + (N.value > 1 ? i / (N.value - 1) : 0) * (W.value - PAD.l - PAD.r)
const y = (v: number) => PAD.t + (1 - (v - range.value.lo) / (range.value.hi - range.value.lo)) * (H - PAD.t - PAD.b)
/** Every day of the back-test: the drops along the way are part of the answer. */
const path = (s: number[]) => s.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
const tickLabel = (t: number) => `$${(t / 1000).toFixed(t % 1000 ? 1 : 0)}K`
/** The first trading day of each calendar year, skipping any too close to the last one drawn. */
const yearTicks = computed(() => {
  const d = bt.value?.dates ?? []
  const out: { yr: string; i: number }[] = []
  d.forEach((s, i) => {
    if (i > 0 && d[i - 1].slice(0, 4) !== s.slice(0, 4) && (!out.length || x(i) - x(out[out.length - 1].i) > 44)) out.push({ yr: s.slice(0, 4), i })
  })
  return out
})
// Reading a date: hover, drag or the arrow keys. The rows under the chart show that day's values.
const at = ref(0)
const reading = ref(false)
watch(N, (n) => (at.value = Math.max(0, n - 1)), { immediate: true })
const dateAt = computed(() => (bt.value?.dates[at.value] ? new Date(bt.value.dates[at.value]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''))
function read(e: PointerEvent) {
  const box = (e.currentTarget as SVGElement).getBoundingClientRect()
  const px = ((e.clientX - box.left) / box.width) * W.value
  at.value = Math.max(0, Math.min(N.value - 1, Math.round(((px - PAD.l) / (W.value - PAD.l - PAD.r)) * (N.value - 1))))
  reading.value = true
}
function step(by: number) {
  at.value = Math.max(0, Math.min(N.value - 1, at.value + by))
  reading.value = true
}
function stopReading() {
  reading.value = false
  at.value = Math.max(0, N.value - 1)
}
const chartSummary = computed(() => (bt.value ? `Growth of ${whole(START_USD)} over the back-test. ${series.value.map((s) => `${s.label}: ${whole(endOf(s.values))}`).join('. ')}. Use the left and right arrow keys to read a date.` : ''))

// Options for an excluded company: same sector, nothing on your lines
const optionsFor = ref<string | null>(null)
const optRow = computed(() => excludedRows.value.find((r) => r.ticker === optionsFor.value) ?? null)
const options = shallowRef<{ security: Security; effect: number | null }[] | 'loading' | 'error'>('loading')
let request = 0
async function loadOptions() {
  const ticker = optionsFor.value
  const portfolio = data.portfolio.value
  const mine = ++request
  if (!ticker || !portfolio) return
  options.value = 'loading'
  const { [ticker]: _own, ...otherSwaps } = demo.exclusions.swaps
  const exclusions = { ...demo.exclusions, swaps: otherSwaps }
  try {
    const found = await provider.getAlternatives(ticker, data.selectedIds.value)
    if (mine !== request) return
    options.value = found.map((security) => ({ security, effect: null }))
    const [base, ...each] = await Promise.all([
      provider.getBacktest(portfolio, exclusions),
      ...found.map((alt) => provider.getBacktest(portfolio, { ...exclusions, swaps: { ...otherSwaps, [ticker]: alt.ticker } })),
    ])
    if (mine !== request) return
    options.value = found.map((security, i) => ({ security, effect: each[i].annualizedPct.filtered - base.annualizedPct.filtered }))
  } catch {
    if (mine === request) options.value = 'error'
  }
}
watch(optionsFor, loadOptions)
watch(excludedRows, (rows) => {
  if (optionsFor.value && !rows.some((r) => r.ticker === optionsFor.value)) optionsFor.value = null
})
const optList = computed(() => (Array.isArray(options.value) ? options.value : []))
</script>

<template>
  <AppShell active="whatif" title="What would it cost?" body="Leave out companies or whole lines and see how you would have done without them. Nothing is bought or sold.">
    <p v-if="demo.portfolio" class="label crumb">{{ name }} · What-if · {{ demo.dataLabel }}</p>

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
      <div class="col"><div class="sk" style="height: 230px" /><div class="sk" style="height: 440px" /></div>
      <aside class="side"><div class="sk" style="height: 380px" /><div class="sk" style="height: 300px" /></aside>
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
              <p class="eb">{{ period ? `Past ${period.length} · ${period.from} to ${period.to}` : 'Running the back-test…' }}</p>
              <span class="flags" :title="TAGS_STATUS.basis"><i class="dot" style="background: var(--sun); width: 6px; height: 6px" />Flags in review</span>
            </div>
            <div v-if="!bt" class="sk" style="height: 120px; width: 70%" />
            <template v-else-if="hasExclusions">
              <div class="big-row">
                <p class="big" :class="direction">{{ bigNumber }}</p>
                <div class="say">
                  <p class="kind" :class="direction">{{ direction === 'down' ? 'Cost' : direction === 'up' ? 'Gain' : 'No real difference' }}</p>
                  <p class="sentence">{{ sentence }}</p>
                </div>
              </div>
              <p class="money">{{ dollarLine }}</p>
            </template>
            <template v-else>
              <p class="none">Nothing is left out yet.</p>
              <p class="money">Switch off a company or a whole line to see what it would have cost.</p>
            </template>
          </section>

          <!-- Growth of $10,000 -->
          <section class="card growth">
            <div class="gh">
              <h3>Growth of {{ whole(START_USD) }}</h3>
              <span class="eb">{{ reading ? dateAt : 'Point at the chart to read a date' }}</span>
            </div>
            <template v-if="bt">
              <div ref="chartBox" class="chart-box">
                <svg
                  :viewBox="`0 0 ${W} ${H}`"
                  :width="W"
                  :height="H"
                  class="chart"
                  role="img"
                  tabindex="0"
                  :aria-label="chartSummary"
                  @pointermove="read"
                  @pointerdown="read"
                  @pointerleave="stopReading"
                  @blur="stopReading"
                  @keydown.left.prevent="step(-5)"
                  @keydown.right.prevent="step(5)"
                >
                  <g v-for="t in range.ticks" :key="t">
                    <line :x1="PAD.l" :x2="W - PAD.r" :y1="y(t)" :y2="y(t)" class="grid-l" />
                    <text :x="PAD.l - 8" :y="y(t) + 4" class="ax" text-anchor="end">{{ tickLabel(t) }}</text>
                  </g>
                  <text v-for="yy in yearTicks" :key="yy.yr" :x="x(yy.i)" :y="H - 6" class="ax" text-anchor="middle">{{ yy.yr }}</text>
                  <path v-for="s in series" :key="s.key" :d="path(s.values)" class="ln" :class="s.key" />
                  <template v-if="reading">
                    <line :x1="x(at)" :x2="x(at)" :y1="PAD.t" :y2="H - PAD.b" class="cursor" />
                    <circle v-for="s in series" :key="s.key" :cx="x(at)" :cy="y(s.values[at])" r="4.5" class="pt" :class="s.key" />
                  </template>
                </svg>
              </div>
              <div class="compare">
                <div v-for="s in series" :key="s.key" class="cr" :class="s.key">
                  <i class="sw" />
                  <span class="cn">{{ s.label }}</span>
                  <span class="cp">{{ s.pct.toFixed(2) }}% a year</span>
                  <span class="cm">{{ whole(START_USD) }} → {{ whole(s.values[at] ?? endOf(s.values)) }}</span>
                </div>
              </div>
              <p class="note">
                Back-tested on Alpaca historical prices. Past results don’t predict future returns.
                <template v-if="tracksBenchmark"> {{ name }} tracks the S&amp;P 500, so they are the same line here.</template>
              </p>
            </template>
            <div v-else class="sk" style="height: 240px" />
          </section>

          <!-- For anyone who wants more: 1, 3 and 5 years, with volatility and the worst drop -->
          <details v-if="bt" class="more">
            <summary>More detail: 1, 3 and 5 years, with ups and downs</summary>
            <CostOfValues :backtest="bt" :has-exclusions="hasExclusions" :pending="whatIf.pending.value" />
          </details>
        </template>
      </div>

      <aside class="side">
        <section class="card switches" aria-labelledby="companies-h">
          <div class="sh">
            <h3 id="companies-h">Companies</h3>
            <span>{{ excludedRows.length ? `${excludedRows.length} left out` : 'None left out' }}</span>
          </div>
          <p v-if="!candidates.length" class="note">Nothing in {{ fundLabel }} crosses your lines.</p>
          <div v-for="c in companyRows" :key="c.ticker" class="sr">
            <span class="box mono">{{ c.ticker }}</span>
            <span class="t">
              <b>{{ c.name }}</b>
              <small>
                <i class="dot" :style="{ background: c.color, width: '7px', height: '7px' }" /><span class="st">{{ c.sub }}</span>
                <button v-if="c.on" type="button" class="opt-link" @click="optionsFor = c.ticker">{{ c.swap ? 'Change' : 'Options' }}</button>
              </small>
            </span>
            <Toggle :model-value="c.on" :disabled="c.locked" :label="`Leave out ${c.name}`" @update:model-value="demo.toggleExcludedTicker(c.ticker)" />
          </div>
          <button v-if="candidates.length > companyRows.length || showAll" type="button" class="btn-link all" :aria-expanded="showAll" @click="showAll = !showAll">
            {{ showAll ? 'Show Fewer' : `Show All ${candidates.length}` }}
          </button>
          <p v-if="excludedRows.length" class="note">Their {{ pctOf(leftOutShare) }} is spread across what you keep, unless you swap something in under Options.</p>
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
            <Toggle :model-value="l.on" :label="`Leave out every ${l.label} company`" @update:model-value="demo.toggleExcludedCategory(l.id)" />
          </div>
          <button v-if="hasExclusions" type="button" class="btn-link all" @click="demo.clearExclusions()">Clear Everything</button>
        </section>

        <div class="build">
          <RouterLink v-if="hasExclusions" to="/basket" class="btn btn-primary btn-block">Build This Basket</RouterLink>
          <button v-else class="btn btn-primary btn-block" disabled>Build This Basket</button>
          <p>{{ hasExclusions ? 'You’ll see every trade before anything is placed. Selling can trigger a tax bill.' : 'Leave out at least one company to build a basket.' }}</p>
        </div>
      </aside>
    </div>
  </AppShell>

  <Modal v-if="optRow" :title="`Options for ${nameOf(optRow.ticker)}`" @close="optionsFor = null">
    <p class="dim bs">Same sector, nothing on your lines. These are options, not recommendations.</p>
    <p v-if="options === 'loading'" class="caption">Looking for options…</p>
    <p v-else-if="options === 'error'" class="caption">The options didn’t load. <button class="btn-link" @click="loadOptions()">Try Again</button></p>
    <p v-else-if="!optList.length" class="caption">No company in the same sector is clear of your lines.</p>
    <div v-else class="list">
      <div v-for="o in optList" :key="o.security.ticker" class="opt in-modal">
        <span class="tk mono">{{ o.security.ticker }}</span>
        <span class="t">
          <b>{{ companyShortName(o.security.name) }}</b>
          <small>{{ o.security.sector }} · would take {{ share(optRow.weight, 2) }}<template v-if="o.effect !== null"> · {{ signedPct(o.effect) }} a year</template></small>
        </span>
        <button
          class="btn btn-sm"
          :class="whatIf.plan.value.swaps[optRow.ticker] === o.security.ticker ? 'btn-primary' : 'btn-secondary'"
          @click="whatIf.plan.value.swaps[optRow.ticker] === o.security.ticker ? demo.undoSwap(optRow.ticker) : demo.swap(optRow.ticker, o.security.ticker)"
        >
          {{ whatIf.plan.value.swaps[optRow.ticker] === o.security.ticker ? 'Swapped In' : 'Swap In' }}
        </button>
      </div>
    </div>
    <button class="btn btn-primary btn-block" @click="optionsFor = null">Done</button>
    <p class="caption">The effect compares the back-test with this swap against the back-test without it. Live prices. Flags are AI-researched and still in review.</p>
  </Modal>
</template>

<style scoped>
.crumb { margin-top: -18px; }
.grid { display: grid; grid-template-columns: 800px 456px; justify-content: space-between; gap: 24px; align-items: start; }
.col, .side { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.side { position: sticky; top: 100px; }
.card { display: flex; flex-direction: column; }

/* The answer */
.answer { padding: 28px 32px; gap: 16px; }
.answer.pending .big-row, .answer.pending .money { opacity: 0.45; transition: opacity 0.15s; }
.eyebrow, .gh { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.eb { font-family: var(--mono); font-weight: 500; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dim); }
.flags { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; background: #2f2c39; font-family: var(--body); font-weight: 500; font-size: 12px; letter-spacing: 0; text-transform: none; color: var(--dim); white-space: nowrap; }
.big-row { display: flex; align-items: center; gap: 28px; }
.big { font-family: var(--display); font-size: 112px; line-height: 1; color: var(--cream); white-space: nowrap; transition: color 0.3s; }
/* The sign carries the meaning; the colour only backs it up. #ff8a62 is the lighter flare used for "Sell". */
.big.down { color: #ff8a62; }
.big.up { color: var(--green); }
.say { flex: 1; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.kind { font-family: var(--mono); font-weight: 500; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dim); }
.kind.down { color: #ff8a62; }
.kind.up { color: var(--green); }
.sentence { font-weight: 500; font-size: 21px; line-height: 1.4; color: var(--white); }
.none { font-weight: 600; font-size: 40px; line-height: 1.3; color: var(--cream); }
.money { font-size: 16px; color: var(--dim); }
.btns { display: flex; gap: 10px; flex-wrap: wrap; }

/* Growth of $10,000 */
.growth { padding: 24px 32px; gap: 16px; }
.growth h3, .sh h3 { font-weight: 600; font-size: 20px; letter-spacing: -0.01em; color: var(--white); }
.chart-box { width: 100%; min-width: 0; overflow: hidden; }
.chart { display: block; cursor: crosshair; touch-action: pan-y; border-radius: 6px; }
.chart:focus-visible { outline: 2px solid var(--link); outline-offset: 4px; }
.grid-l { stroke: var(--line); stroke-width: 1; }
.ax { fill: var(--dim); font-family: var(--mono); font-weight: 500; font-size: 12px; }
.ln { fill: none; stroke-linejoin: round; stroke-linecap: round; }
.ln.original { stroke: #8c8797; stroke-width: 2; }
.ln.filtered { stroke: var(--cream); stroke-width: 2.6; }
.ln.benchmark { stroke: var(--link); stroke-width: 1.6; stroke-dasharray: 2 5; }
.cursor { stroke: rgba(255, 255, 255, 0.25); stroke-dasharray: 3 4; }
.pt { stroke: var(--surf); stroke-width: 2; }
.pt.original { fill: #8c8797; }
.pt.filtered { fill: var(--cream); }
.pt.benchmark { fill: var(--link); }
.compare { display: flex; flex-direction: column; }
.cr { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--line); font-size: 15px; color: var(--dim); }
.sw { width: 14px; height: 3px; border-radius: 2px; flex: none; background: #8c8797; }
.cr.filtered .sw { background: var(--cream); }
.cr.benchmark .sw { background: var(--link); }
.cn { flex: 1; min-width: 0; }
.cp { width: 130px; text-align: right; white-space: nowrap; }
.cm { width: 180px; text-align: right; font-family: var(--mono); font-weight: 500; color: var(--white); white-space: nowrap; }
.cr.filtered .cn { font-weight: 500; color: var(--white); }
.cr.filtered .cm { color: var(--cream); }
.note { font-size: 13px; line-height: 1.5; color: var(--dim); }
.more summary { cursor: pointer; font-weight: 500; font-size: 15px; color: var(--link); padding: 4px 2px; }
.more[open] summary { margin-bottom: 16px; }

/* Switches */
.switches { padding: 18px 18px 14px; gap: 4px; }
.sh { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 6px; }
.sh span { font-size: 13px; color: var(--dim); white-space: nowrap; }
.sr { display: flex; align-items: center; gap: 12px; padding: 10px 0; }
.box { width: 52px; height: 40px; border-radius: 10px; background: #2f2c39; display: grid; place-items: center; font-weight: 500; font-size: 11px; color: var(--cream); flex: none; }
.t { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.t b { font-weight: 500; font-size: 15px; color: var(--white); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.t small { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--dim); min-width: 0; }
.t small .dot { flex: none; }
.st { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.opt-link { flex: none; color: var(--link); font-size: 13px; font-weight: 500; }
.all { align-self: flex-start; height: auto; padding: 8px 0 4px; font-size: 14px; }
.lnk { color: var(--link); }
.build { display: flex; flex-direction: column; gap: 10px; }
.build .btn { height: 56px; font-size: 16px; }
.build .btn:disabled { opacity: 0.45; cursor: not-allowed; filter: none; transform: none; }
.build p { font-size: 13px; color: var(--dim); text-align: center; }

/* Options dialog */
.bs { font-size: 15px; line-height: 1.45; }
.opt { display: flex; align-items: center; gap: 14px; padding: 12px 16px 12px 0; border-top: 1px solid var(--line); }
.opt:first-child { border-top: 0; }
.tk { width: 44px; height: 44px; border-radius: 12px; background: #34313d; display: grid; place-items: center; font-weight: 500; font-size: 11px; color: var(--cream); flex: none; }
.opt .t b { font-weight: 600; font-size: 16px; }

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
  .growth { padding: 20px; }
  .eyebrow, .gh { flex-wrap: wrap; gap: 8px 16px; }
  .big-row { flex-direction: column; align-items: flex-start; gap: 10px; }
  .big { font-size: 80px; }
  .sentence { font-size: 18px; }
  .cr { flex-wrap: wrap; row-gap: 4px; }
  .cn { flex-basis: calc(100% - 26px); }
  .cp, .cm { width: auto; text-align: left; }
  .cp { margin-left: 26px; }
  .cm { margin-left: auto; }
  .st { white-space: normal; }
  .empty .display { font-size: 48px; }
}
</style>
