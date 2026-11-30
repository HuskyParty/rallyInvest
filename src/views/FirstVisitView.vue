<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ImageUp, Search, X } from '@lucide/vue'
import FlowShell from '@/components/v7/FlowShell.vue'
import Row from '@/components/v7/Row.vue'
import { holdingsFromScreenshot, LookupUnavailable, type ScreenshotHolding } from '@/composables/useHoldingsCheck'
import { SHOW_SCREENSHOT_UPLOAD } from '@/config/flags'
import { warmUp } from '@/data/ocr'
import { provider } from '@/data'
import { weightsFor } from '@/domain/screenshot'
import { useCheckStore } from '@/state/check'
import type { Security } from '@/types'

const router = useRouter()
const check = useCheckStore()
const FUNDS = [
  { tk: 'VOO', name: 'Vanguard S&P 500 ETF', sub: 'Vanguard · S&P 500 index' },
  { tk: 'SPY', name: 'SPDR S&P 500 ETF Trust', sub: 'State Street · S&P 500 index' },
  { tk: 'IVV', name: 'iShares Core S&P 500 ETF', sub: 'BlackRock · S&P 500 index' },
]
const pick = ref(FUNDS.some((f) => f.tk === check.input) ? check.input : 'VOO')
const query = ref(FUNDS.some((f) => f.tk === check.input) ? '' : check.input)
const results = ref<Security[]>([])
let timer: ReturnType<typeof setTimeout> | undefined
let request = 0

watch(query, (q) => {
  clearTimeout(timer)
  const text = q.trim()
  if (!text || text.includes(',')) {
    results.value = []
    return
  }
  timer = setTimeout(async () => {
    const mine = ++request
    try {
      const found = await provider.searchSecurities(text)
      if (mine === request) results.value = found.slice(0, 5)
    } catch {
      if (mine === request) results.value = []
    }
  }, 220)
})
onBeforeUnmount(() => clearTimeout(timer))

// Screenshot import: read on this device, then the person checks the list before continuing.
const fileInput = ref<HTMLInputElement | null>(null)
const shot = ref<'off' | 'reading' | 'review' | 'empty' | 'error' | 'offline' | 'unconfigured'>('off')
let lastShot: Blob | null = null
const progress = ref(0)
const found = ref<ScreenshotHolding[]>([])
const reviewing = computed(() => shot.value === 'review' && found.value.length > 0)
const allValued = computed(() => found.value.every((h) => h.valueUsd))
const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
const subFor = (h: ScreenshotHolding) =>
  [h.kind === 'etf' ? 'Fund' : 'Stock', h.shares ? `${h.shares.toLocaleString('en-US')} shares` : '', h.byName ? 'Matched by name, check it' : '']
    .filter(Boolean)
    .join(' · ')

function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) readShot(file)
}
// On a computer, a screenshot copied to the clipboard can be pasted anywhere on this screen.
function onPaste(e: ClipboardEvent) {
  const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
  if (!SHOW_SCREENSHOT_UPLOAD || !file || shot.value === 'reading') return
  e.preventDefault()
  readShot(file)
}
onMounted(() => window.addEventListener('paste', onPaste))
onBeforeUnmount(() => window.removeEventListener('paste', onPaste))

async function readShot(file: Blob) {
  lastShot = file
  shot.value = 'reading'
  progress.value = 0
  try {
    found.value = await holdingsFromScreenshot(file, (p) => (progress.value = p))
    shot.value = found.value.length ? 'review' : 'empty'
  } catch (error) {
    console.warn('Screenshot import failed', error)
    shot.value = !(error instanceof LookupUnavailable) ? 'error' : error.notSetUp ? 'unconfigured' : 'offline'
  }
}
function pickShot() {
  // Start loading the text reader while the person chooses a file.
  warmUp().catch(() => {})
  fileInput.value?.click()
}
function removeFound(tk: string) {
  found.value = found.value.filter((h) => h.ticker !== tk)
  if (!found.value.length) shot.value = 'off'
}
function clearShot() {
  shot.value = 'off'
  found.value = []
  lastShot = null
}
function retryShot() {
  if (lastShot) readShot(lastShot)
}

function choose(tk: string) {
  if (reviewing.value) {
    // While reviewing a screenshot, search adds a holding Rally missed.
    const s = results.value.find((r) => r.ticker === tk)
    if (s && !found.value.some((h) => h.ticker === tk)) found.value = [...found.value, { ticker: tk, name: s.name, kind: s.kind }]
  } else pick.value = tk
  query.value = ''
  results.value = []
}
function next() {
  check.weights = null
  if (reviewing.value) {
    const { weights, totalUsd } = weightsFor(found.value)
    check.input = found.value.map((h) => h.ticker).join(', ')
    check.weights = weights
    if (totalUsd) check.amount = totalUsd
  } else check.input = query.value.trim() ? query.value.trim().toUpperCase() : pick.value
  router.push('/check/lines')
}
const cta = computed(() => {
  if (reviewing.value) return `Continue with ${found.value.length} ${found.value.length === 1 ? 'Holding' : 'Holdings'}`
  return `Continue with ${query.value.trim() ? query.value.trim().toUpperCase() : pick.value}`
})
</script>

<template>
  <FlowShell :steps="3" :step="1" back="/" title="Pick your fund." body="Choose the fund you own and Rally will show you what’s inside. It won’t tell you what to buy.">
    <div class="section-head"><h3>Choose a fund</h3></div>
    <label class="search">
      <Search :size="18" color="var(--dim)" />
      <input v-model="query" role="combobox" aria-label="Fund or tickers" :aria-expanded="results.length > 0" :placeholder="reviewing ? 'Search to add a holding Rally missed' : 'Search any US fund or stock, or type tickers like AAPL, MSFT'" @keydown.enter.prevent="reviewing || next()" />
    </label>
    <template v-if="SHOW_SCREENSHOT_UPLOAD">
      <input ref="fileInput" type="file" accept="image/*" hidden data-testid="screenshot-file" @change="onFile" />
      <div v-if="shot === 'off'" class="shot-row">
        <button type="button" class="btn-link" @click="pickShot"><ImageUp :size="18" /> Or upload a screenshot of your holdings</button>
        <p class="caption paste">Read on your device, never uploaded.<span class="desk"> You can also paste a screenshot here.</span></p>
      </div>
      <div v-else-if="shot === 'reading'" class="card-pad" role="status">
        <p class="t">Reading your screenshot…</p>
        <div class="bar"><span :style="{ width: `${Math.round(progress * 100)}%` }" /></div>
        <p class="caption">This happens on your device. The image is never uploaded.</p>
      </div>
      <div v-else-if="shot === 'empty' || shot === 'error'" class="card-pad" role="alert">
        <p class="t">{{ shot === 'empty' ? 'No holdings found in that image.' : 'That image couldn’t be read.' }}</p>
        <p class="dim">{{ shot === 'empty' ? 'Try a screenshot of your holdings list where the tickers or company names are visible, or type them in the search box.' : 'Use a PNG or JPG screenshot, or type your tickers in the search box.' }}</p>
        <div class="shot-actions">
          <button type="button" class="btn-link" @click="pickShot">Try Another Screenshot</button>
          <button type="button" class="btn-link" @click="clearShot">Cancel</button>
        </div>
      </div>
      <div v-else-if="shot === 'offline'" class="card-pad" role="alert">
        <p class="t">Couldn’t check the holdings in your screenshot.</p>
        <p class="dim">Rally read the image but couldn’t reach market data to look up what it found. Try again in a moment, or type your tickers in the search box.</p>
        <div class="shot-actions">
          <button type="button" class="btn-link" @click="retryShot">Try Again</button>
          <button type="button" class="btn-link" @click="clearShot">Cancel</button>
        </div>
      </div>
      <div v-else-if="shot === 'unconfigured'" class="card-pad" role="alert">
        <p class="t">Couldn’t check the holdings in your screenshot.</p>
        <p class="dim">Market data isn’t set up on this site yet, so Rally can’t look up what it read. Type your tickers in the search box instead.</p>
        <div class="shot-actions">
          <button type="button" class="btn-link" @click="clearShot">OK</button>
        </div>
      </div>
    </template>
    <template v-if="reviewing && !results.length">
      <div class="section-head"><h3>From your screenshot</h3><span class="meta">{{ found.length }}</span></div>
      <div class="list" data-testid="screenshot-holdings">
        <Row v-for="h in found" :key="h.ticker" :tk="h.ticker" :title="h.name" :sub="subFor(h)">
          <template #right>
            <span v-if="h.valueUsd" class="val mono">{{ usd(h.valueUsd) }}</span>
            <button type="button" class="rm" :aria-label="`Remove ${h.ticker}`" @click="removeFound(h.ticker)"><X :size="18" /></button>
          </template>
        </Row>
      </div>
      <p class="caption">
        Check this against your screenshot. Remove anything that’s wrong, or search above to add one Rally missed.
        {{ allValued ? 'Each holding is sized by the dollar value shown.' : 'Not every amount was readable, so each holding gets an equal share.' }}
        <button type="button" class="btn-link inline" @click="clearShot">Start over</button>
      </p>
    </template>
    <div v-else-if="results.length" class="list" role="listbox">
      <Row v-for="s in results" :key="s.ticker" :tk="s.ticker" :title="s.name" :sub="s.kind === 'etf' ? 'Fund' : 'Stock'" role="option" class="pickable" @click="choose(s.ticker)" />
    </div>
    <div v-else class="list">
      <Row v-for="f in FUNDS" :key="f.tk" :tk="f.tk" :title="f.name" :sub="f.sub" :icon="!query && pick === f.tk ? 'check' : undefined" class="pickable" @click="choose(f.tk)" />
    </div>
    <p v-if="!reviewing" class="caption">No account needed.</p>
    <button class="btn btn-primary btn-block" :disabled="shot === 'reading'" @click="next">{{ cta }}</button>

    <div class="section-head" style="margin-top: 12px"><h3>Or connect your account</h3></div>
    <div class="card-pad">
      <p class="t">See the funds you already own</p>
      <p class="dim">Connect your investing app to pull in your holdings. Read-only, on Plus.</p>
      <RouterLink to="/connect" class="btn btn-secondary btn-block">Connect an Account</RouterLink>
    </div>
  </FlowShell>
</template>

<style scoped>
.search { height: 52px; border-radius: 16px; background: var(--surf); border: 1px solid var(--line); display: flex; align-items: center; gap: 10px; padding: 0 16px; }
.search:focus-within { border-color: var(--sun); }
.search input { flex: 1; background: none; border: 0; outline: none; font-size: 15px; color: var(--white); }
.search input::placeholder { color: var(--mute); }
.pickable { cursor: pointer; }
.shot-row { margin-top: -4px; }
.shot-row .paste { margin: -6px 0 0 8px; }
@media (hover: none) { .desk { display: none; } }
.shot-actions { display: flex; gap: 8px; margin-left: -8px; }
.bar { height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
.bar span { display: block; height: 100%; background: var(--brand-400); transition: width 0.2s; }
.val { font-size: 14px; color: var(--cream); }
.rm { width: 36px; height: 36px; display: grid; place-items: center; border-radius: 10px; color: var(--dim); flex: none; }
.rm:hover { color: var(--white); background: var(--raise); }
.btn-link.inline { height: auto; padding: 0; font-size: 13px; }
.t { font-weight: 600; font-size: 18px; color: var(--white); }
.card-pad .dim { font-size: 15px; line-height: 1.45; }
</style>
