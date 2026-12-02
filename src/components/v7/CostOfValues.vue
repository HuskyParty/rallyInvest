<script setup lang="ts">
// "The cost of your values": the fund as it is, the version without the dropped companies and
// the S&P 500 side by side over 1, 3 and 5 years: yearly return, volatility and worst drop,
// from the same price history as the back-test. Past results only: the one sentence describes
// what the back-test showed, in whichever direction it went, and is never advice.
import { computed } from 'vue'
import { SERIES_COLORS as C } from '@/config/chart'
import { PERIOD_YEARS, allPeriods, costSentence, type SeriesKey } from '@/domain/performance'
import type { BacktestResult } from '@/types'
import { signed } from '@/utils/format'

const props = defineProps<{
  backtest: BacktestResult
  /** Whether anything is switched off; with nothing dropped the two versions are the same */
  hasExclusions: boolean
  /** Dims the numbers while a newer back-test is on its way */
  pending?: boolean
  /** Shorter layout for the narrow basket review column */
  compact?: boolean
}>()

const periods = computed(() => allPeriods(props.backtest))
/** The longest window the history covers: the one the sentence talks about. */
const longest = computed(() => periods.value.filter((p) => p !== null).at(-1) ?? null)
const sentence = computed(() => {
  if (props.pending) return 'Recalculating for your latest change…'
  if (!longest.value) return 'There isn’t a full year of price history yet, so there is nothing to compare.'
  if (!props.hasExclusions) return 'Nothing is switched off yet, so both versions are the same.'
  return costSentence(longest.value)
})
const missing = computed(() => PERIOD_YEARS.filter((_, i) => !periods.value[i]))

const ROWS: { key: SeriesKey; label: string; color: string }[] = [
  { key: 'original', label: 'As it is', color: C.original },
  { key: 'filtered', label: 'With your exclusions', color: C.filtered },
  { key: 'benchmark', label: 'S&P 500', color: C.benchmark },
]
const pct = (n: number) => `${n.toFixed(1)}%`
</script>

<template>
  <section class="card-pad cov" :class="{ pending, compact }" aria-labelledby="cov-title">
    <div class="ch">
      <h3 id="cov-title">The cost of your values</h3>
      <span class="label">Past 1, 3 and 5 years</span>
    </div>
    <p class="say" role="status">{{ sentence }}</p>

    <div class="scroll">
      <table>
        <caption class="sr-only">
          Yearly return, volatility and worst drop over the past 1, 3 and 5 years
        </caption>
        <thead>
          <tr>
            <td />
            <th v-for="(y, i) in PERIOD_YEARS" :key="y" scope="colgroup" colspan="3" class="grp" :class="{ na: !periods[i] }">{{ y }} {{ y === 1 ? 'year' : 'years' }}</th>
          </tr>
          <tr class="sub">
            <td />
            <template v-for="y in PERIOD_YEARS" :key="y">
              <th scope="col" class="first">Return</th>
              <th scope="col">Volatility</th>
              <th scope="col">Worst drop</th>
            </template>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in ROWS" :key="r.key" :class="r.key">
            <th scope="row" class="lg"><i :style="{ background: r.color }" />{{ r.label }}</th>
            <template v-for="(p, i) in periods" :key="i">
              <template v-if="p">
                <td class="mono first">{{ pct(p.stats[r.key].annualizedPct) }}</td>
                <td class="mono">{{ pct(p.stats[r.key].volatilityPct) }}</td>
                <td class="mono">{{ pct(p.stats[r.key].maxDrawdownPct) }}</td>
              </template>
              <td v-else colspan="3" class="mono first na">Not enough history</td>
            </template>
          </tr>
          <tr class="diff">
            <th scope="row">Difference, points a year</th>
            <template v-for="(p, i) in periods" :key="i">
              <td v-if="p" class="mono first" colspan="3">{{ hasExclusions ? signed(p.differencePts) : '0.00' }}</td>
              <td v-else colspan="3" class="mono first na">–</td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>

    <p class="caption">
      <b>Past results don’t predict future returns.</b> This is a back-test on Alpaca historical prices, not advice. “Return” is the yearly (annualized) return. “Difference” is the yearly return with your exclusions minus the fund as it
      is. Volatility is how much the value swung, scaled to a year (higher means a bumpier ride). Worst drop is the largest fall from a high to a later low.
      <template v-if="missing.length"> The price history doesn’t reach back {{ missing.join(' or ') }} years, so those columns are left empty.</template>
    </p>
  </section>
</template>

<style scoped>
.cov { padding: 22px 22px 20px; gap: 14px; }
.ch { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; }
.ch h3 { font-weight: 600; font-size: 20px; color: var(--white); }
.say { font-weight: 500; font-size: 18px; line-height: 1.4; color: var(--cream); }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; color: var(--white); transition: opacity 0.15s; }
.pending table, .pending .say { opacity: 0.45; }
th, td { padding: 9px 4px; text-align: right; white-space: nowrap; font-weight: 400; }
.grp { text-align: left; padding-left: 10px; font-weight: 600; font-size: 14px; color: var(--white); border-bottom: 1px solid var(--line); }
.grp.na { color: var(--mute); }
.sub th { font-family: var(--mono); font-weight: 500; font-size: 10px; letter-spacing: 0.02em; text-transform: uppercase; color: var(--mute); padding-top: 8px; padding-bottom: 6px; white-space: normal; vertical-align: bottom; }
.first { padding-left: 10px; border-left: 1px solid var(--line); }
tbody th { text-align: left; padding-left: 0; white-space: normal; }
tbody td { font-size: 13px; border-top: 1px solid var(--line); }
tbody th { border-top: 1px solid var(--line); }
.lg { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 13px; }
.lg i { width: 14px; height: 3px; border-radius: 2px; flex: none; }
tr.filtered td { color: var(--sun); }
.diff th { font-size: 13px; color: var(--dim); }
.diff td { text-align: left; color: var(--cream); }
.na { color: var(--mute) !important; text-align: left; font-size: 12px; }
.caption b { color: var(--white); font-weight: 600; }
.compact .say { font-size: 16px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
