/// <reference types="node" />
// Screenshot import end to end: a mock brokerage screen is read in the browser, reviewed, and
// becomes a portfolio sized by the values it showed. Nothing about the image leaves the page.
import { type Browser, type Route, expect, test } from '@playwright/test'
import { mockMarketData } from './market-data-mock'

/** A generic dark-mode holdings list: values on coloured badges, and a watchlist below. */
const HOLDINGS_SCREEN = `<body style="margin:0;background:#000;color:#fff;font-family:Helvetica,Arial;width:390px;padding:16px;box-sizing:border-box">
<div style="display:flex;justify-content:space-between;font-size:15px;font-weight:600"><span>9:41</span><span>LTE 87%</span></div>
<div style="font-size:30px;font-weight:700;margin:18px 0 2px">$12,330.00</div>
<div style="color:#5ac53b;font-size:14px;margin-bottom:18px">+$84.22 (0.68%) Today</div>
<div style="font-size:20px;font-weight:700;margin:10px 0">Stocks &amp; ETFs</div>
${[
  ['SPY', '10 shares', '$6,750.00'],
  ['AAPL', '10 shares', '$2,250.00'],
  ['MSFT', '3 shares', '$1,530.00'],
  ['NVDA', '10 shares', '$1,800.00'],
]
  .map(
    ([t, s, v]) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid #222">
  <div><div style="font-weight:700;font-size:16px">${t}</div><div style="color:#999;font-size:13px">${s}</div></div>
  <div style="background:#5ac53b;color:#000;border-radius:6px;padding:6px 10px;font-weight:600;font-size:14px">${v}</div></div>`,
  )
  .join('')}
<div style="font-size:20px;font-weight:700;margin:22px 0 8px">Watchlist</div>
<div style="display:flex;justify-content:space-between;padding:10px 0"><b>VTI</b><span>$300.00</span></div>
</body>`

test.beforeEach(({ page }) => mockMarketData(page))

/** The mock brokerage screen as a phone screenshot. */
async function phoneScreenshot(browser: Browser) {
  const shooter = await browser.newPage({ viewport: { width: 390, height: 560 }, deviceScaleFactor: 3 })
  await shooter.setContent(HOLDINGS_SCREEN)
  const image = await shooter.screenshot({ fullPage: true })
  await shooter.close()
  return image
}

test('reads a holdings screenshot on the device and checks it at the values shown', async ({ page, browser, baseURL }) => {
  const image = await phoneScreenshot(browser)

  const outside: string[] = []
  const sent: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(baseURL!) && !url.startsWith('data:') && !url.startsWith('blob:')) outside.push(url)
    if (request.method() !== 'GET') sent.push(`${request.method()} ${url}`)
  })

  await page.goto('/check')
  await page.getByTestId('screenshot-file').setInputFiles({ name: 'holdings.png', mimeType: 'image/png', buffer: image })
  const list = page.getByTestId('screenshot-holdings')
  await expect(list).toBeVisible({ timeout: 90_000 })

  // Every holding with its value; the watchlist below is left out.
  const rows = list.locator('.row')
  await expect(rows).toHaveCount(4)
  await expect(rows.locator('.tk')).toHaveText(['SPY', 'AAPL', 'MSFT', 'NVDA'])
  await expect(rows.locator('.val')).toHaveText(['$6,750', '$2,250', '$1,530', '$1,800'])
  await expect(page.getByText('Each holding is sized by the dollar value shown.')).toBeVisible()

  // Remove one in review, then continue: the amount is the total of what is left.
  await page.getByRole('button', { name: 'Remove MSFT' }).click()
  await page.getByRole('button', { name: 'Continue with 3 Holdings' }).click()
  await expect(page).toHaveURL(/\/check\/lines$/)
  await page.getByRole('link', { name: 'Continue' }).click()
  await expect(page.getByLabel('Amount in dollars')).toHaveValue('10,800')
  await page.getByRole('button', { name: 'Show My Receipt' }).click()
  await expect(page).toHaveURL(/\/check\/receipt$/, { timeout: 20_000 })

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('rally.demo.v1') ?? '{}'))
  const holdings: { ticker: string; valueUsd: number }[] = saved.portfolio.holdings
  expect(holdings.map((h) => [h.ticker, Math.round(h.valueUsd)])).toEqual([
    ['SPY', 6750],
    ['AAPL', 2250],
    ['NVDA', 1800],
  ])

  // The image was read in the page: no upload, and nothing fetched from anywhere but Rally.
  expect(sent).toEqual([])
  expect(outside).toEqual([])
})

test('says market data is down instead of blaming the image, and tries again', async ({ page, browser }) => {
  const image = await phoneScreenshot(browser)
  // Market data unavailable, as on a deployment without Alpaca keys.
  const down = (route: Route) => route.fulfill({ status: 503, json: { error: 'alpaca_not_configured' } })
  await page.route('**/api/market-data**', down)

  await page.goto('/check')
  await page.getByTestId('screenshot-file').setInputFiles({ name: 'holdings.png', mimeType: 'image/png', buffer: image })
  await expect(page.getByText('Couldn’t check the holdings in your screenshot.')).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('That image couldn’t be read.')).toHaveCount(0)

  // Market data is back: the same image is read again without choosing it again.
  await page.unroute('**/api/market-data**', down)
  await page.getByRole('button', { name: 'Try Again' }).click()
  await expect(page.getByTestId('screenshot-holdings').locator('.tk')).toHaveText(['SPY', 'AAPL', 'MSFT', 'NVDA'], { timeout: 90_000 })
})

test('says market data is not set up when the server has no keys', async ({ page, browser }) => {
  const image = await phoneScreenshot(browser)
  await page.route('**/api/market-data**', (route) =>
    route.fulfill({ status: 503, json: { error: { code: 'alpaca_not_configured', message: 'Alpaca market data is not configured.' } } }),
  )
  await page.goto('/check')
  await page.getByTestId('screenshot-file').setInputFiles({ name: 'holdings.png', mimeType: 'image/png', buffer: image })
  await expect(page.getByText('Market data isn’t set up on this site yet', { exact: false })).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('button', { name: 'Try Again' })).toHaveCount(0)
})
