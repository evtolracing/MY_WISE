import { describe, it, expect } from 'vitest'

import {
  formatPrice, minorUnitsPer, monthlyEquivalent, annualSaving,
  planPricing, bestAnnualSaving,
} from '@/lib/pricing'

describe('formatPrice', () => {
  it('drops the .00 on a whole amount', () => {
    // "$99" is what a price looks like. "$99.00" is what an invoice looks like.
    expect(formatPrice(9900, 'usd')).toBe('$99')
  })

  it('keeps the cents when there are any', () => {
    expect(formatPrice(4999, 'usd')).toBe('$49.99')
  })

  it('handles a currency with no minor unit', () => {
    // ¥1000 is a thousand yen, not ten. Dividing by 100 would be a 100x error
    // in the customer's favour on the page and not on the bill.
    expect(minorUnitsPer('jpy')).toBe(1)
    expect(formatPrice(1000, 'jpy')).toBe('¥1,000')
  })

  it('does not blank the page on an unknown currency', () => {
    expect(formatPrice(1234, 'zzz')).toMatch(/12\.34|ZZZ/)
  })

  it('returns nothing for a missing amount rather than "$0"', () => {
    // A confident "$0" is worse than an honest blank.
    expect(formatPrice(null)).toBeNull()
    expect(formatPrice(undefined)).toBeNull()
    expect(formatPrice(NaN)).toBeNull()
  })
})

describe('monthlyEquivalent', () => {
  it('divides an annual price by twelve', () => {
    expect(monthlyEquivalent(119988)).toEqual({ amount: 9999, approximate: false })
  })

  it('flags when the division is not exact', () => {
    // 49900 / 12 = 4158.33…, so the card must say "about" rather than state a
    // figure that does not multiply back up.
    const r = monthlyEquivalent(49900)
    expect(r.amount).toBe(4158)
    expect(r.approximate).toBe(true)
  })
})

describe('annualSaving', () => {
  it('works out the saving from the two real amounts', () => {
    // $9.99/mo vs $99/yr.
    const s = annualSaving(999, 9900)
    expect(s.twelveMonths).toBe(11988)
    expect(s.amount).toBe(2088)
    expect(s.percent).toBe(17)
  })

  it('rounds the percentage DOWN', () => {
    // 19.6% must never be shown as 20%. Claiming a discount larger than the
    // one given is the one error on this page that costs trust outright.
    const s = annualSaving(1000, 9650)   // 19.58% saved
    expect(s.percent).toBe(19)
  })

  it('returns nothing when annual is not actually cheaper', () => {
    // No badge at all, rather than "Save 0%".
    expect(annualSaving(1000, 12000)).toBeNull()
    expect(annualSaving(1000, 13000)).toBeNull()
  })

  it('returns nothing rather than a wrong answer for nonsense input', () => {
    expect(annualSaving(0, 9900)).toBeNull()
    expect(annualSaving(null, 9900)).toBeNull()
    expect(annualSaving(999, undefined)).toBeNull()
  })
})

describe('planPricing', () => {
  const prices = {
    plus: {
      month: { amount: 4999, currency: 'usd', interval: 'month' },
      year:  { amount: 49900, currency: 'usd', interval: 'year' },
    },
    pro: {
      month: { amount: 9900, currency: 'usd', interval: 'month' },
      year:  { amount: 99000, currency: 'usd', interval: 'year' },
    },
    pro_unlimited: {
      month: { amount: 19900, currency: 'usd', interval: 'month' },
    },
  }

  it('shows the monthly price plainly', () => {
    const p = planPricing(prices, 'pro', 'month')
    expect(p.available).toBe(true)
    expect(p.headline).toBe('$99')
    expect(p.unit).toBe('/month')
    expect(p.billedAs).toBeNull()
  })

  it('shows the per-month figure on the annual tab, and says what is charged', () => {
    // People compare plans per month. Showing $990 beside $49 makes annual
    // look like a different product rather than a cheaper way to buy this one
    // — but the amount actually charged has to be right there too.
    const p = planPricing(prices, 'pro', 'year')
    expect(p.headline).toBe('$82.50')
    expect(p.billedAs).toBe('$990 billed yearly')
    expect(p.saving.percent).toBe(16)
  })

  it('marks a rounded per-month figure as approximate', () => {
    const p = planPricing(prices, 'plus', 'year')
    expect(p.headlineApproximate).toBe(true)
  })

  it('says pricing is unavailable rather than inventing a number', () => {
    // pro_unlimited has no annual price configured.
    expect(planPricing(prices, 'pro_unlimited', 'year')).toEqual({ available: false })
    expect(planPricing(prices, 'nonexistent', 'month')).toEqual({ available: false })
    expect(planPricing({}, 'pro', 'month')).toEqual({ available: false })
    expect(planPricing(undefined, 'pro', 'month')).toEqual({ available: false })
  })
})

describe('bestAnnualSaving', () => {
  it('reports the SMALLEST saving across the plans', () => {
    // The badge sits next to the toggle, so it is read as a promise about
    // whichever plan the person goes on to pick. Only the smallest is true of
    // all of them.
    const prices = {
      plus: { month: { amount: 1000 }, year: { amount: 10000 } },   // 16%
      pro:  { month: { amount: 1000 }, year: { amount: 9000 } },    // 25%
    }
    expect(bestAnnualSaving(prices)).toBe(16)
  })

  it('returns nothing when no plan has an annual price', () => {
    expect(bestAnnualSaving({ pro: { month: { amount: 9900 } } })).toBeNull()
    expect(bestAnnualSaving({})).toBeNull()
    expect(bestAnnualSaving(undefined)).toBeNull()
  })
})
