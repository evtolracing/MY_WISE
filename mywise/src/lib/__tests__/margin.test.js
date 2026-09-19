import { describe, it, expect } from 'vitest'
import {
  MICROS, DEFAULT_STRIPE,
  marginFromMarkup, markupForMargin, costForBilled, billedForCost,
  stripeFeeMicros, packEconomics, subscriptionEconomics,
  breakevenPriceMicros, blendedMonthly, pct, usd,
} from '../margin'

const $ = (d) => Math.round(d * MICROS)

describe('markup vs margin', () => {
  it('turns a 30% markup into a 23.1% margin, not 30%', () => {
    // The single most expensive confusion in this whole system.
    expect(marginFromMarkup(0.30)).toBeCloseTo(0.2308, 4)
  })

  it('agrees with the textbook values', () => {
    expect(marginFromMarkup(0.25)).toBeCloseTo(0.20, 4)
    expect(marginFromMarkup(0.50)).toBeCloseTo(0.3333, 4)
    expect(marginFromMarkup(1.00)).toBeCloseTo(0.50, 4)
    expect(marginFromMarkup(0)).toBe(0)
  })

  it('inverts cleanly', () => {
    for (const m of [0.1, 0.2308, 0.3, 0.5]) {
      expect(marginFromMarkup(markupForMargin(m))).toBeCloseTo(m, 6)
    }
  })

  it('says a 30% MARGIN needs a 42.9% markup', () => {
    expect(markupForMargin(0.30)).toBeCloseTo(0.4286, 4)
  })

  it('treats a 100% margin as unreachable rather than returning nonsense', () => {
    expect(markupForMargin(1)).toBe(Infinity)
  })

  it('shrugs off garbage input instead of producing NaN money', () => {
    expect(marginFromMarkup(NaN)).toBe(0)
    expect(marginFromMarkup(-2)).toBe(0)
  })
})

describe('cost and billed round-trip', () => {
  it('recovers cost from billed value at the same markup', () => {
    const cost = $(10)
    const billed = billedForCost(cost, 0.30)
    expect(billed).toBe($(13))
    expect(costForBilled(billed, 0.30)).toBe(cost)
  })

  it('prices $10 of credit at $7.69 of our cost', () => {
    expect(costForBilled($(10), 0.30)).toBe(7_692_308)
  })

  it('is the identity at zero markup', () => {
    expect(costForBilled($(5), 0)).toBe($(5))
    expect(billedForCost($(5), 0)).toBe($(5))
  })
})

describe('stripe fees', () => {
  it('charges 2.9% plus 30 cents', () => {
    expect(stripeFeeMicros($(10))).toBe($(0.59))
    expect(stripeFeeMicros($(100))).toBe($(3.20))
  })

  it('charges nothing on nothing', () => {
    expect(stripeFeeMicros(0)).toBe(0)
  })

  it('accepts a different rate for international cards', () => {
    expect(stripeFeeMicros($(100), { pct: 0.044, fixedMicros: 300_000 })).toBe($(4.70))
  })
})

describe('credit packs at 30% markup', () => {
  it('nets 17.2% on a $10 pack — the fixed fee bites hardest here', () => {
    const e = packEconomics($(10), 0.30)
    expect(e.costMicros).toBe(7_692_308)
    expect(e.stripeMicros).toBe($(0.59))
    expect(e.netMargin).toBeCloseTo(0.172, 3)
  })

  it('nets 19.9% on a $100 pack', () => {
    expect(packEconomics($(100), 0.30).netMargin).toBeCloseTo(0.199, 3)
  })

  it('always nets less than the gross margin, because Stripe', () => {
    for (const amount of [10, 25, 50, 100]) {
      const e = packEconomics($(amount), 0.30)
      expect(e.netMargin).toBeLessThan(e.grossMargin)
      expect(e.grossMargin).toBeCloseTo(0.2308, 3)
    }
  })

  it('gets better with pack size, since the 30c is amortised', () => {
    const small = packEconomics($(10), 0.30).netMargin
    const large = packEconomics($(100), 0.30).netMargin
    expect(large).toBeGreaterThan(small)
  })

  it('loses money on a pack too small to cover the fixed fee', () => {
    // $1 of credit: 23c of gross margin against a 33c fee.
    expect(packEconomics($(1), 0.30).netMicros).toBeLessThan(0)
  })
})

describe('subscription economics', () => {
  const allowance = $(24)

  it('is nearly all profit when the allowance goes unused', () => {
    const e = subscriptionEconomics({
      priceMicros: $(29), allowanceMicros: allowance, utilization: 0, markup: 0.30,
    })
    expect(e.costMicros).toBe(0)
    expect(e.netMargin).toBeCloseTo(0.961, 3)
  })

  it('falls to 32% when the subscriber uses the whole allowance', () => {
    const e = subscriptionEconomics({
      priceMicros: $(29), allowanceMicros: allowance, utilization: 1, markup: 0.30,
    })
    expect(e.costMicros).toBe(18_461_538)
    expect(e.netMargin).toBeCloseTo(0.324, 3)
  })

  it('loses money at a price below breakeven', () => {
    const e = subscriptionEconomics({
      priceMicros: $(15), allowanceMicros: allowance, utilization: 1, markup: 0.30,
    })
    expect(e.netMicros).toBeLessThan(0)
  })

  it('clamps utilization to the 0–1 range', () => {
    const over = subscriptionEconomics({
      priceMicros: $(29), allowanceMicros: allowance, utilization: 5, markup: 0.30,
    })
    const full = subscriptionEconomics({
      priceMicros: $(29), allowanceMicros: allowance, utilization: 1, markup: 0.30,
    })
    expect(over.netMicros).toBe(full.netMicros)
  })
})

describe('breakeven', () => {
  it('puts the floor at $19.32 for a $24 allowance at 30% markup', () => {
    // Exact value is $19.3219 — assert what a person would actually be shown.
    expect(usd(breakevenPriceMicros({ allowanceMicros: $(24), markup: 0.30 })))
      .toBe('$19.32')
  })

  it('actually breaks even there', () => {
    const price = breakevenPriceMicros({ allowanceMicros: $(24), markup: 0.30 })
    const e = subscriptionEconomics({
      priceMicros: price, allowanceMicros: $(24), utilization: 1, markup: 0.30,
    })
    // Within a cent, allowing for the ceil.
    expect(Math.abs(e.netMicros)).toBeLessThan(10_000)
  })

  it('drops as the markup rises, because the allowance costs less', () => {
    const at30 = breakevenPriceMicros({ allowanceMicros: $(24), markup: 0.30 })
    const at60 = breakevenPriceMicros({ allowanceMicros: $(24), markup: 0.60 })
    expect(at60).toBeLessThan(at30)
  })
})

describe('blended monthly', () => {
  it('improves the margin when a subscriber also tops up', () => {
    const base = blendedMonthly({
      priceMicros: $(29), allowanceMicros: $(24), utilization: 1,
      topUpMicros: 0, markup: 0.30,
    })
    const withTopUp = blendedMonthly({
      priceMicros: $(29), allowanceMicros: $(24), utilization: 1,
      topUpMicros: $(50), markup: 0.30,
    })
    expect(withTopUp.netMicros).toBeGreaterThan(base.netMicros)
  })

  it('sums revenue across the subscription and the top-up', () => {
    const b = blendedMonthly({
      priceMicros: $(29), allowanceMicros: $(24), utilization: 1,
      topUpMicros: $(50), markup: 0.30,
    })
    expect(b.revenueMicros).toBe($(79))
  })
})

describe('formatting', () => {
  it('formats percentages and dollars', () => {
    expect(pct(0.2308)).toBe('23.1%')
    expect(usd($(19.32))).toBe('$19.32')
  })

  it('shows an em dash rather than NaN', () => {
    expect(pct(Infinity)).toBe('—')
  })
})

// ─── Markup actually retained after Stripe ────────────────────────────────────

import { retainedMarkup, markupToRetain, minViableRevenueMicros } from '../margin'

describe('the markup is applied exactly', () => {
  it('bills cost + the set percentage, always', () => {
    // This is the contract the user stated: set 30%, make 30% of cost.
    for (const cost of [$(0.10), $(1), $(7.69), $(100)]) {
      const billed = billedForCost(cost, 0.30)
      expect((billed - cost) / cost).toBeCloseTo(0.30, 3)
    }
  })
})

describe('retainedMarkup — what survives Stripe', () => {
  it('keeps 22.3% of cost on a $10 pack when 30% is set', () => {
    expect(retainedMarkup($(10), 0.30)).toBeCloseTo(0.223, 3)
  })

  it('keeps more on bigger transactions, as the 30c amortises', () => {
    const small = retainedMarkup($(10), 0.30)
    const large = retainedMarkup($(100), 0.30)
    expect(large).toBeGreaterThan(small)
    expect(large).toBeCloseTo(0.258, 3)
  })

  it('never exceeds the markup that was set', () => {
    for (const amount of [10, 25, 50, 100, 1000]) {
      expect(retainedMarkup($(amount), 0.30)).toBeLessThan(0.30)
    }
  })

  it('goes negative on a transaction too small to clear the fee', () => {
    expect(retainedMarkup($(1), 0.30)).toBeLessThan(0)
  })
})

describe('markupToRetain — set this to really keep that', () => {
  it('says 38.2% on a $10 pack to truly keep 30%', () => {
    expect(markupToRetain(0.30, $(10))).toBeCloseTo(0.382, 3)
  })

  it('round-trips: setting its answer retains the target', () => {
    for (const amount of [10, 25, 50, 100]) {
      const needed = markupToRetain(0.30, $(amount))
      expect(retainedMarkup($(amount), needed)).toBeCloseTo(0.30, 4)
    }
  })

  it('converges toward the target as the fixed fee stops mattering', () => {
    const big = markupToRetain(0.30, $(100000))
    expect(big).toBeGreaterThan(0.30)
    expect(big).toBeLessThan(0.35)
  })

  it('is unreachable when the fee exceeds the transaction', () => {
    expect(markupToRetain(0.30, $(0.20))).toBe(Infinity)
  })
})

describe('minViableRevenueMicros', () => {
  it('puts the floor near $1.49 at a 30% markup', () => {
    const floor = minViableRevenueMicros(0.30)
    expect(usd(floor)).toBe('$1.49')
  })

  it('actually breaks even there', () => {
    const floor = minViableRevenueMicros(0.30)
    expect(Math.abs(packEconomics(floor, 0.30).netMicros)).toBeLessThan(20_000)
  })

  it('falls as the markup rises', () => {
    expect(minViableRevenueMicros(1.0)).toBeLessThan(minViableRevenueMicros(0.30))
  })
})
