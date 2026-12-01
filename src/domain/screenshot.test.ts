import { describe, expect, it } from 'vitest'
import { bestNameMatch, candidateTickers, holdingsFromText, mergeReads, namedHoldingsFromText, resolveTickers, rowsFromLines, weightsFor } from './screenshot'

describe('holdingsFromText', () => {
  it('reads a ticker, shares and market value from one line', () => {
    const text = `Holdings
AAPL Apple Inc 10 shares $1,892.30 +$12.40
MSFT Microsoft 4.5 shares $1,701.00 -$3.10`
    expect(holdingsFromText(text)).toEqual([
      { ticker: 'AAPL', shares: 10, valueUsd: 1892.3 },
      { ticker: 'MSFT', shares: 4.5, valueUsd: 1701 },
    ])
  })

  it('takes the value from the next line when the ticker sits on its own line', () => {
    const text = `VOO
12.004 shares $5,410.22
NVDA
3 shares $420.10`
    expect(holdingsFromText(text)).toEqual([
      { ticker: 'VOO', shares: 12.004, valueUsd: 5410.22 },
      { ticker: 'NVDA', shares: 3, valueUsd: 420.1 },
    ])
  })

  it('skips screen chrome and keeps tickers without amounts', () => {
    const text = `9:41 LTE
Investing
TOTAL VALUE $12,000.00
1D 1W 1M 3M 1Y ALL
BUY SELL
TSLA
GOOGL`
    expect(holdingsFromText(text)).toEqual([
      { ticker: 'TSLA', valueUsd: undefined, shares: undefined },
      { ticker: 'GOOGL', valueUsd: undefined, shares: undefined },
    ])
  })

  it('adds up a ticker held twice', () => {
    expect(holdingsFromText('VTI $100.00\nVTI $50.50')).toEqual([{ ticker: 'VTI', valueUsd: 150.5, shares: undefined }])
  })

  it('accepts class shares and a single-letter ticker that opens a line', () => {
    expect(holdingsFromText('BRK.B 2 shares $900\nF 100 shares $1,200').map((h) => h.ticker)).toEqual(['BRK.B', 'F'])
  })
})

describe('holdingsFromText on messier reads', () => {
  it('offers other readings of a doubtful word, and the asset list picks the real one', () => {
    const read = holdingsFromText('vVOO 2 shares $1,200.00\nQQ0 $500.00\nwMT $90.00')
    expect(candidateTickers(read)).toEqual(['VVOO', 'VOO', 'QQO', 'WMT', 'MT'])
    expect(resolveTickers(read, new Set(['VOO', 'WMT', 'MT'])).map((h) => h.ticker)).toEqual(['VOO', 'WMT'])
  })

  it('combines two readings that resolve to the same ticker', () => {
    const read = [{ ticker: 'VVOO', alternatives: ['VOO'], valueUsd: 10 }, { ticker: 'VOO', shares: 2 }]
    expect(resolveTickers(read, new Set(['VOO']))).toEqual([{ ticker: 'VOO', valueUsd: 10, shares: 2 }])
  })

  it('skips table headers and chart range buttons', () => {
    expect(holdingsFromText('SYMBOL COST VALUE\n1D 1W 1M 3M 1Y ALL\nCOST 5 $4,615.00').map((h) => h.ticker)).toEqual(['COST'])
  })

  it('skips a watchlist and picks holdings back up after it', () => {
    const text = `Stocks
AAPL $1,000.00
Watchlist
TSLA $412.10
Holdings
MSFT $2,000.00`
    expect(holdingsFromText(text).map((h) => h.ticker)).toEqual(['AAPL', 'MSFT'])
  })

  it('reads values written without a dollar sign, but not percentages or share counts', () => {
    expect(holdingsFromText('MSFT 12.004 4,099.20 1.25%')).toEqual([{ ticker: 'MSFT', valueUsd: 4099.2, shares: undefined }])
  })

  it('ignores percentages after a dollar sign rule', () => {
    expect(holdingsFromText('NVDA $1,804.10 +12.5%')[0].valueUsd).toBe(1804.1)
  })

  it('believes a lone single letter only in a list of lone tickers', () => {
    expect(holdingsFromText('TSLA\nTesla\nGOOGL\nAlphabet\nF\nFord Motor').map((h) => h.ticker)).toEqual(['TSLA', 'GOOGL', 'F'])
    expect(holdingsFromText('Q\nAAPL $10.00').map((h) => h.ticker)).toEqual(['AAPL'])
  })
})

describe('rowsFromLines', () => {
  const line = (text: string, y0: number, y1: number, x0: number) => ({ text, bbox: { x0, y0, y1, x1: x0 + 100 } })
  it('joins a ticker, its share count and the value centred beside them into one row', () => {
    const rows = rowsFromLines([line('VOO', 100, 120, 10), line('12 shares', 124, 140, 10), line('$6,410.22', 108, 134, 300), line('AAPL', 160, 180, 10)])
    expect(rows).toBe('VOO  12 shares  $6,410.22\nAAPL')
  })
})

describe('mergeReads', () => {
  it('keeps every ticker any read found and fills gaps from the others', () => {
    expect(mergeReads([[{ ticker: 'VOO' }, { ticker: 'AAPL', valueUsd: 5 }], [{ ticker: 'VOO', valueUsd: 9, shares: 1 }, { ticker: 'XOM' }]])).toEqual([
      { ticker: 'VOO', valueUsd: 9, shares: 1 },
      { ticker: 'AAPL', valueUsd: 5 },
      { ticker: 'XOM' },
    ])
  })
})

describe('weightsFor', () => {
  it('sizes by dollar value when every holding has one', () => {
    expect(weightsFor([{ ticker: 'A', valueUsd: 300 }, { ticker: 'B', valueUsd: 100 }])).toEqual({ weights: { A: 0.75, B: 0.25 }, totalUsd: 400 })
  })

  it('falls back to equal shares when any amount is missing', () => {
    expect(weightsFor([{ ticker: 'A', valueUsd: 300 }, { ticker: 'B' }])).toEqual({ weights: { A: 0.5, B: 0.5 }, totalUsd: null })
  })
})

describe('holdingsFromText with items', () => {
  it('gives an item its value wherever the value sits, and never across items', () => {
    const text = `Apple  $3,412.50
AAPL - 15 shares  +1.24%

Vanguard Total Stock Market  $9,120.40
ETF  +0.61%
VTI - 30.4 shares`
    expect(holdingsFromText(text)).toEqual([
      { ticker: 'AAPL', valueUsd: 3412.5, shares: 15 },
      { ticker: 'VTI', valueUsd: 9120.4, shares: 30.4 },
    ])
  })

  it('leaves account totals out of a holding', () => {
    expect(holdingsFromText('Buying power $1,203.11\nSCHD 160 shares $441.00')[0].valueUsd).toBe(441)
  })

  it('reads a value whose dollar sign was dropped, next to one that kept it', () => {
    expect(holdingsFromText('MSFT MICROSOFT CORP 8 $512.40 4,099.20 +$22.40')[0].valueUsd).toBe(4099.2)
  })

  it('reads capitals misread as lowercase', () => {
    const read = holdingsFromText('cosT Costco 702.00 4,615.00\nwMT Walmart 2,290.00')
    expect(resolveTickers(read, new Set(['COST', 'WMT', 'MT'])).map((h) => h.ticker)).toEqual(['COST', 'WMT'])
  })
})

describe('rowsFromLines with noise', () => {
  it('drops a tall noise line instead of letting it join every row', () => {
    const line = (text: string, y0: number, y1: number, x0 = 10) => ({ text, bbox: { x0, y0, y1, x1: x0 + 100 } })
    const rows = rowsFromLines([line('os The shares ar', 0, 600, 200), line('VOO', 100, 120), line('AAPL', 200, 220), line('MSFT', 300, 320)])
    expect(rows).toBe('VOO\n\nAAPL\n\nMSFT')
  })
})

describe('holdingsFromText edge cases', () => {
  it('takes the ticker, not a logo letter in front of it or of a name', () => {
    expect(holdingsFromText('M  MSFT  Microsoft  $2,000.00\nA  Apple  $3,000.00').map((h) => h.ticker)).toEqual(['MSFT'])
  })

  it('reads abbreviated thousands', () => {
    expect(holdingsFromText('NVDA  $3.4K  12%')[0].valueUsd).toBe(3400)
  })

  it('reads a share of portfolio without taking it for money', () => {
    expect(holdingsFromText('AAPL  23.4%  $3,412.50')[0].valueUsd).toBe(3412.5)
  })
})

describe('namedHoldingsFromText', () => {
  it('reads company names and their values from a screenshot without tickers', () => {
    const text = `Investing
$14,875.85
Today +$84.22
Buying power $1,203.11
Apple  $3,412.50
Johnson & Johnson  $812.20  +0.10%
C  Coca-Cola  $1,380.00
Vanguard S&P 500 ETF  $6,200.00  -1.2%
Vanguard Total Stock Market ETF
$9,120.40
Watchlist
Tesla  $412.10`
    expect(namedHoldingsFromText(text)).toEqual([
      { name: 'Apple', valueUsd: 3412.5 },
      { name: 'Johnson & Johnson', valueUsd: 812.2 },
      { name: 'Coca-Cola', valueUsd: 1380 },
      { name: 'Vanguard S&P 500 ETF', valueUsd: 6200 },
      { name: 'Vanguard Total Stock Market ETF', valueUsd: 9120.4 },
    ])
  })
})

describe('namedHoldingsFromText on messy reads', () => {
  it('trims stray marks after a name', () => {
    expect(namedHoldingsFromText('$3,150.00\nvisa  “04%')).toEqual([{ name: 'visa', valueUsd: 3150 }])
  })
})

describe('bestNameMatch', () => {
  const r = (name: string) => ({ name })
  it('prefers the company itself over a longer name that starts the same way', () => {
    expect(bestNameMatch('Apple', [r('Apple Hospitality REIT, Inc. Common Stock'), r('Apple Inc. Common Stock')])?.name).toBe('Apple Inc. Common Stock')
  })
  it('ignores spacing and punctuation differences', () => {
    expect(bestNameMatch('JPMorgan Chase', [r('JP Morgan Chase & Co. Common Stock')])?.name).toBe('JP Morgan Chase & Co. Common Stock')
    expect(bestNameMatch('Coca-Cola', [r('Coca-Cola Company (The) Common Stock')])).toBeTruthy()
  })
  it('finds nothing when no result starts with the name', () => {
    expect(bestNameMatch('Visa', [r('Avis Budget Group')])).toBeUndefined()
  })
})
