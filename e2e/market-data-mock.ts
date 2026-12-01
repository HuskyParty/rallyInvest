// Alpaca and TickerInside answers for end-to-end tests, so they run without credentials.
import type { Page } from '@playwright/test'

const ASSETS = [
  { ticker: 'AAPL', name: 'Apple Inc. Common Stock', exchange: 'NASDAQ', assetClass: 'us_equity', kind: 'stock', tradable: true, fractionable: true },
  { ticker: 'MSFT', name: 'Microsoft Corporation Common Stock', exchange: 'NASDAQ', assetClass: 'us_equity', kind: 'stock', tradable: true, fractionable: true },
  { ticker: 'NVDA', name: 'NVIDIA Corporation Common Stock', exchange: 'NASDAQ', assetClass: 'us_equity', kind: 'stock', tradable: true, fractionable: true },
  { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'ARCA', assetClass: 'us_equity', kind: 'etf', tradable: true, fractionable: true },
  { ticker: 'VOO', name: 'Vanguard S&P 500 ETF', exchange: 'ARCA', assetClass: 'us_equity', kind: 'etf', tradable: true, fractionable: true },
  { ticker: 'VTI', name: 'Vanguard Total Stock Market ETF', exchange: 'ARCA', assetClass: 'us_equity', kind: 'etf', tradable: true, fractionable: true },
]
const PRICE: Record<string, number> = { AAPL: 225, MSFT: 510, NVDA: 180, SPY: 675, VOO: 620, VTI: 300 }
const DATE = '2026-11-21T20:00:00Z'
const HISTORY: Record<string, number[]> = {
  AAPL: [100, 150, 165],
  MSFT: [100, 90, 95],
  NVDA: [100, 160, 210],
  SPY: [100, 110, 121],
  VOO: [100, 111, 122],
  VTI: [100, 109, 120],
}
const SPY_HOLDINGS = {
  ticker: 'SPY',
  name: 'SPDR S&P 500 ETF Trust',
  holdingsAsOf: '2026-11-19',
  sourceLayer: 'issuer',
  positions: 3,
  zeroWeightPositions: 0,
  listedWeight: 0.2,
  unrepresentedWeight: 0.8,
  unmappedWeight: 0,
  citation: 'TickerInside, SPDR S&P 500 ETF Trust, CC BY 4.0',
  pageUrl: 'https://tickerinside.com/etf/spy/',
  sourceUrl: null,
  license: 'CC BY 4.0',
  holdings: [
    { ticker: 'AAPL', weight: 0.08 },
    { ticker: 'MSFT', weight: 0.07 },
    { ticker: 'NVDA', weight: 0.05 },
  ],
}

export async function mockMarketData(page: Page) {
  await page.route('**/api/market-data**', async (route) => {
    const url = new URL(route.request().url())
    const mode = url.searchParams.get('mode') ?? 'latest'
    if (mode === 'assets') {
      const query = url.searchParams.get('query')?.toLowerCase()
      const symbols = url.searchParams.get('symbols')?.split(',') ?? []
      const assets = query
        ? ASSETS.filter((asset) => asset.ticker.toLowerCase().startsWith(query) || asset.name.toLowerCase().includes(query)).slice(0, 8)
        : ASSETS.filter((asset) => symbols.includes(asset.ticker))
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ source: 'alpaca', assets }) })
      return
    }
    if (mode === 'profiles') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          source: 'tickerinside',
          profiles: [
            { ticker: 'AAPL', name: 'Apple Inc.', sector: 'Information Technology', sourceUrl: 'https://tickerinside.com/stock/aapl/', asOf: DATE.slice(0, 10) },
            { ticker: 'MSFT', name: 'Microsoft', sector: 'Information Technology', sourceUrl: 'https://tickerinside.com/stock/msft/', asOf: DATE.slice(0, 10) },
            { ticker: 'NVDA', name: 'Nvidia', sector: 'Information Technology', sourceUrl: 'https://tickerinside.com/stock/nvda/', asOf: DATE.slice(0, 10) },
          ],
        }),
      })
      return
    }
    const symbols = url.searchParams.get('symbols')!.split(',')
    if (mode === 'holdings') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ source: 'tickerinside', funds: Object.fromEntries(symbols.map((symbol) => [symbol, symbol === 'SPY' ? SPY_HOLDINGS : null])) }),
      })
      return
    }
    if (mode === 'latest') {
      const prices = Object.fromEntries(symbols.map((symbol) => [symbol, { price: PRICE[symbol], asOf: DATE }]))
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ source: 'alpaca', prices }) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        source: 'alpaca',
        dates: ['2024-01-02', '2025-01-02', '2026-01-02'],
        closes: Object.fromEntries(symbols.map((symbol) => [symbol, HISTORY[symbol]])),
        benchmark: 'SPY',
      }),
    })
  })
}
