import { describe, expect, it } from 'vitest'
import { FREE_FEATURES, PAID_FEATURES, PLAN_PRICE_USD, planPriceLabel } from './plan'

describe('plan', () => {
  it('has one flat monthly price, set in one place', () => {
    expect(PLAN_PRICE_USD).toBe(7.99)
    expect(planPriceLabel()).toBe('$7.99')
  })

  it('writes whole and fractional prices', () => {
    expect(planPriceLabel(5)).toBe('$5')
    expect(planPriceLabel(9.99)).toBe('$9.99')
    expect(planPriceLabel(7.5)).toBe('$7.50')
  })

  it('lists what Plus adds: a connected account, updates, approval-gated trades (PRD F5)', () => {
    expect(PAID_FEATURES.map((f) => f.title)).toEqual(['Connect your account', 'Updates on what you own', 'Build a basket'])
    expect(FREE_FEATURES.length).toBeGreaterThan(0)
  })
})
