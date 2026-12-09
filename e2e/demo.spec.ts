/// <reference types="node" />
import { expect, test } from '@playwright/test'
import { mockMarketData } from './market-data-mock'

test.beforeEach(({ page }) => mockMarketData(page))

test('runs the V7 demo script on Alpaca quotes and TickerInside ETF holdings', async ({ page, baseURL }) => {
  const consoleErrors: string[] = []
  const outside: string[] = []
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(baseURL!) && !url.startsWith('data:') && !url.startsWith('blob:')) outside.push(url)
  })
  // The demo script runs on the simulated account: keep the live Alpaca endpoint (set up on some machines) out of it.
  await page.route('**/api/alpaca', (route) => route.fulfill({ json: { configured: false } }))

  // Landing, then the check flow: fund, lines, amount (skipped), printing, receipt.
  await page.goto('/')
  await page.goto('/check')
  await expect(page.locator('.sample-banner')).toContainText('Live market data')
  const input = page.getByRole('combobox', { name: 'Fund or tickers' })
  await input.fill('SPY')
  await input.press('Enter')
  await expect(page).toHaveURL(/\/check\/lines$/)
  await page.getByRole('link', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Skip for Now' }).click()
  await expect(page).toHaveURL(/\/check\/receipt$/, { timeout: 20_000 })
  await expect(page.locator('h1.title')).toContainText('crosses')
  await expect(page.locator('h1.title span')).not.toHaveText('…')

  // Save the lines with a free account, then the dashboard and the breakdown with its source line.
  await page.getByRole('button', { name: 'See What’s Inside' }).click()
  await page.getByLabel('Email').fill('alex@example.com')
  await page.getByRole('button', { name: 'Create Free Account' }).click()
  await expect(page).toHaveURL(/\/home$/)
  await expect(page.getByRole('heading', { name: 'Who crosses your lines' })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('per $100')
  await page.getByRole('link', { name: 'See Breakdown' }).click()
  await expect(page.locator('.col > .label').first()).toHaveText('SPY · SPDR S&P 500 ETF Trust · live market data')
  // Percentages stand alone: no "$X of every $100" beside them (the dot chart keeps its title).
  await expect(page.locator('.col .s')).toHaveText(/^\s*That’s \$[\d,]+ of your \$[\d,]+, spread across\s+\d+ of its \d+ companies\.\s*$/)
  await expect(page.locator('.col')).not.toContainText('per $100')
  await expect(page.getByText('Where every $100 goes')).toBeVisible()
  await page.locator('.col .list a').first().click()
  await expect(page.getByRole('dialog').locator('.why-sub')).toHaveText(/^\d+\.\d\d% of SPY$/)
  await page.goto('/breakdown')
  await expect(page.locator('.holdings tbody .group')).toHaveCount(1)
  await expect(page.locator('.holdings')).toContainText('SPY')
  await expect(page.locator('.holdings')).toContainText('2026-11-19')
  await expect(page.locator('.holdings')).toContainText('TickerInside')

  // Nvidia's ties are all minor: it is not in "Who crosses your lines", and its detail says why.
  await expect(page.locator('.col .list')).not.toContainText('NVDA')
  await expect(page.locator('.col .list')).toContainText('MSFT')
  const nvda = page.locator('.holdings tbody tr', { hasText: 'NVDA' })
  await nvda.getByRole('link', { name: '1 minor tie' }).click()
  const why = page.getByRole('dialog')
  await expect(why).toContainText('minor ties only')
  await expect(why.locator('.why.minor')).toHaveCount(1)
  await expect(why.locator('.why.minor')).toContainText('Military & defense')
  await expect(why.locator('.why.minor')).toContainText('Minor tie')
  await expect(why).toContainText('doesn’t count toward crossing a line')
  await expect(why.locator('.why.minor a')).toHaveAttribute('href', /^https?:/)
  await page.goto('/breakdown')

  // A ticker list: two companies held directly, no fund rows.
  await page.goto('/check')
  await input.fill('AAPL, MSFT')
  await input.press('Enter')
  await page.getByRole('link', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Skip for Now' }).click()
  await expect(page).toHaveURL(/\/check\/receipt$/, { timeout: 20_000 })
  await page.getByRole('button', { name: 'See What’s Inside' }).click()
  await expect(page).toHaveURL(/\/home$/)
  await page.goto('/breakdown')
  await expect(page.locator('.holdings tbody tr:not(.group)')).toHaveCount(2)
  await expect(page.locator('.holdings table')).toContainText('AAPL')
  await expect(page.locator('.holdings table')).toContainText('MSFT')

  // What-if: nothing left out yet, so there is no answer: the portfolio (Apple and Microsoft) next to the S&P 500.
  await page.locator('.nav-pill').getByRole('link', { name: 'What-if' }).click()
  await expect(page.locator('.answer')).toContainText('Nothing is left out yet.')
  await expect(page.locator('.chart .ln')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Build This Basket' })).toBeDisabled()
  // Leave Microsoft out: the answer is one signed number, a word for its direction and a sentence that agree.
  await page.getByRole('switch', { name: /Microsoft/ }).first().click()
  await expect(page.getByRole('switch', { name: /Microsoft/ }).first()).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.chart .ln')).toHaveCount(3)
  await expect(page.locator('.answer .big')).toHaveText(/^[−+]\d+\.\d\d%$/)
  const isCost = (await page.locator('.answer .big').innerText()).startsWith('−')
  await expect(page.locator('.answer .kind')).toHaveText(isCost ? 'Cost' : 'Gain')
  await expect(page.locator('.answer .sentence')).toHaveText(new RegExp(`^Leaving out Microsoft would have ${isCost ? 'cost you' : 'added'} \\d+\\.\\d\\d% a year\\.$`))
  await expect(page.locator('.answer .money')).toHaveText(new RegExp(`^On \\$10,000 in your portfolio, that’s \\$[\\d,]+ ${isCost ? 'less' : 'more'} after 2 years\\.$`))
  // The rows under the chart carry the same yearly returns Basket shows.
  await expect(page.locator('.compare .cr')).toHaveCount(3)
  await expect(page.locator('.compare .cr').first()).toContainText('Your portfolio as it is')
  await expect(page.locator('.compare .cr.filtered')).toContainText('Without Microsoft')
  await expect(page.locator('.compare .cr.benchmark')).toContainText('S&P 500')
  await expect(page.locator('.compare .cr.benchmark')).toContainText('$10,000 → $12,100')
  // A company left out can still be swapped for another one.
  await expect(page.locator('.switches').first().getByRole('button', { name: 'Options' })).toHaveCount(1)
  await page.getByText('More detail').click()

  // The cost of your values: return, volatility and worst drop side by side, one plain sentence
  // in whichever direction the number went, and the disclosure. The test history is two years
  // long, so only the 1-year window is filled in.
  const cost = page.getByRole('region', { name: 'The cost of your values' })
  await expect(cost.locator('tbody tr')).toHaveCount(4)
  await expect(cost.locator('tbody tr').nth(0)).toContainText('As it is')
  await expect(cost.locator('tbody tr').nth(1)).toContainText('With your exclusions')
  await expect(cost.locator('tbody tr').nth(2)).toContainText('S&P 500')
  await expect(cost.locator('tbody tr').nth(2)).toContainText('10.0%') // SPY: 110 to 121 over the year
  await expect(cost.locator('tbody tr').nth(2)).toContainText('Not enough history')
  await expect(cost.locator('.say')).toHaveText(/^Over the past year, dropping these companies would have (cost|added) about \d+\.\d points a year\.$/)
  await expect(cost).toContainText('The price history doesn’t reach back 3 or 5 years')

  // Basket: review, then the trades behind the Plus gate, handed over as a list.
  await page.locator('.nav-pill').getByRole('link', { name: 'Basket' }).click()
  await expect(page.locator('.list').first()).toContainText('MSFT')
  await page.getByRole('link', { name: 'Build My Basket' }).click()
  await expect(page).toHaveURL(/\/basket\/review$/)
  await page.getByRole('link', { name: /See the Trades/ }).click()
  await expect(page).toHaveURL(/\/upgrade\?next=/)
  await expect(page.locator('.price').nth(1)).toHaveText('$7.99/month')
  await page.getByRole('button', { name: 'Try Plus' }).click()
  await expect(page).toHaveURL(/\/trades$/)
  await expect(page.locator('table tbody tr').first()).toContainText('MSFT')
  await page.getByRole('link', { name: 'I’ve Got the List' }).click()
  await expect(page.getByRole('heading', { name: 'Your list is ready.' })).toBeVisible()

  // Reset clears everything saved on this device.
  await page.getByRole('button', { name: 'Reset demo' }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate(() => localStorage.getItem('rally.demo.v1'))).toBeNull()

  expect(consoleErrors).toEqual([])
  expect(outside).toEqual([])
})

test('places Alpaca paper orders only from the order review', async ({ page }) => {
  // A paper account with three positions. Every order request is recorded.
  const positions = [
    { symbol: 'AAPL', qty: 20, marketValue: 4500, price: 225 },
    { symbol: 'MSFT', qty: 10, marketValue: 5100, price: 510 },
    { symbol: 'NVDA', qty: 10, marketValue: 1800, price: 180 },
  ]
  const posted: { side: string; symbol: string; qty: number }[][] = []
  await page.route('**/api/alpaca', async (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      const { orders } = request.postDataJSON()
      posted.push(orders)
      await route.fulfill({ json: { results: orders.map((o: { side: string; symbol: string }) => ({ symbol: o.symbol, side: o.side, ok: true, status: 'accepted' })) } })
      return
    }
    await route.fulfill({ json: { configured: true, account: { status: 'ACTIVE', equity: 11400, cash: 0, buyingPower: 0 }, positions, openOrders: posted.flat().length } })
  })

  // Connect the paper account (Plus), then switch Microsoft off in What-if.
  await page.goto('/connect?b=alpaca')
  await expect(page).toHaveURL(/\/upgrade\?next=/)
  await page.getByRole('button', { name: 'Try Plus' }).click()
  await page.getByRole('link', { name: 'Continue With Alpaca' }).click()
  await page.getByRole('button', { name: 'Continue to Alpaca' }).click()
  await expect(page).toHaveURL(/\/connect\/3/)
  // The source line names the account once.
  await page.goto('/breakdown')
  await expect(page.locator('.col > .label').first()).toHaveText('Alpaca paper account · Live positions · Values tags researched with sources')
  await page.goto('/whatif')
  await page.getByRole('switch', { name: /Microsoft/ }).first().click()
  await page.goto('/trades')
  await expect(page.locator('#trades-title')).toContainText('proposed trade')
  const count = await page.locator('table[aria-labelledby="trades-title"] tbody tr').count()
  expect(count).toBeGreaterThan(1)

  // The list offers a review, not a send. Opening the review sends nothing.
  await expect(page.getByRole('button', { name: /^Approve/ })).toHaveCount(0)
  await page.getByRole('button', { name: /^Review All/ }).click()
  const review = page.getByRole('dialog', { name: `Review ${count} orders` })
  await expect(review).toContainText('These are paper orders on the connected Alpaca account.')
  await expect(review.locator('tbody tr')).toHaveCount(count)
  await expect(review.locator('tbody tr').first()).toContainText('Sell')
  await expect(review.locator('tbody tr').first()).toContainText('MSFT')
  await expect(review.locator('tbody tr').first()).toContainText('10.0000')
  await expect(review.locator('tbody tr').first()).toContainText('$5,100.00')
  await expect(review).toContainText('Total sells')
  await expect(review).toContainText('Total buys')
  expect(posted).toEqual([])

  // Backing out sends nothing either.
  await review.getByRole('button', { name: 'Back to the List' }).click()
  await expect(review).toHaveCount(0)
  await expect(page.locator('.status')).toContainText('Nothing has been sent')
  expect(posted).toEqual([])

  // Only "Place N orders" sends them, once, and each row then shows what Alpaca answered.
  await page.getByRole('button', { name: /^Review All/ }).click()
  await page.getByRole('button', { name: `Place ${count} orders` }).click()
  await expect(page.locator('.status')).toContainText('Sent to Alpaca paper account')
  expect(posted).toHaveLength(1)
  expect(posted[0]).toHaveLength(count)
  expect(posted[0][0]).toMatchObject({ side: 'sell', symbol: 'MSFT', qty: 10 })
  for (const row of await page.locator('table[aria-labelledby="trades-title"] tbody tr').all()) await expect(row.locator('.st')).toHaveText('Placed · waits for market')
  await expect(page.getByRole('button', { name: /^Review All/ })).toBeDisabled()
})
