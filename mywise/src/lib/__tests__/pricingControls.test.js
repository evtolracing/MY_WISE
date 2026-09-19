import { describe, it, expect } from 'vitest'
import {
  parsePercent, previewTurn, priceChange, isDirty, parseMultipliers,
  toFraction, MAX_MARKUP_PCT, REASON_TEXT, TIERS,
} from '../pricingControls'

describe('parsePercent', () => {
  it('reads a plain number', () => {
    expect(parsePercent('30')).toMatchObject({ valid: true, value: 30 })
    expect(parsePercent('37.5')).toMatchObject({ valid: true, value: 37.5 })
  })

  it('tolerates what people actually type', () => {
    expect(parsePercent(' 30 ').value).toBe(30)
    expect(parsePercent('30%').value).toBe(30)
    expect(parsePercent('37,5').value).toBe(37.5)
  })

  it('treats an empty box as unset, not as zero', () => {
    // Zero would mean "sell at cost". For the instant between clearing the
    // field and typing a new number, every preview on screen would say you are
    // selling at cost — and the save button must never be live in that state.
    const p = parsePercent('')
    expect(p.valid).toBe(false)
    expect(p.empty).toBe(true)
    expect(p.value).toBeNull()
  })

  it('allows an explicit zero, which means bill at cost', () => {
    expect(parsePercent('0')).toMatchObject({ valid: true, value: 0 })
  })

  it('refuses a negative markup', () => {
    expect(parsePercent('-10')).toMatchObject({ valid: false, reason: 'negative' })
  })

  it('refuses nonsense', () => {
    for (const v of ['abc', '--', '1.2.3']) {
      expect(parsePercent(v).valid, v).toBe(false)
    }
  })

  it('caps a fat-fingered extra zero', () => {
    // 3000% is far more likely to be a typo than an intention.
    expect(parsePercent('3000')).toMatchObject({ valid: false, reason: 'too_high' })
    expect(parsePercent(String(MAX_MARKUP_PCT)).valid).toBe(true)
  })

  it('rounds to what the column can store', () => {
    // markup_pct is NUMERIC(6,2); more precision would be silently rounded by
    // the database and the screen would disagree with the invoice.
    expect(parsePercent('30.456').value).toBe(30.46)
  })

  it('has a message for every failure it can report', () => {
    for (const v of ['', 'abc', '-1', '9999']) {
      const p = parsePercent(v)
      expect(REASON_TEXT[p.reason], `no message for ${p.reason}`).toBeTruthy()
    }
  })
})

describe('toFraction', () => {
  it('converts percentage points to the fraction margin.js expects', () => {
    // The 3000% bug: margin.js works in fractions, billing_settings stores
    // percentage points, and mixing them renders a plausible-looking lie.
    expect(toFraction(30)).toBeCloseTo(0.3, 10)
    expect(toFraction(0)).toBe(0)
  })
})

describe('isDirty', () => {
  it('is false when the value is unchanged', () => {
    expect(isDirty('30', 30)).toBe(false)
    expect(isDirty('30.00', 30)).toBe(false)
  })

  it('is true for a real change', () => {
    expect(isDirty('40', 30)).toBe(true)
  })

  it('is false while the input is invalid, so save cannot fire mid-typing', () => {
    // The reason this exists: a debounce that fires between the '3' and the
    // '0' of '30' bills every customer at 3%.
    expect(isDirty('', 30)).toBe(false)
    expect(isDirty('-', 30)).toBe(false)
    expect(isDirty('3', 30)).toBe(true)   // valid, and genuinely different
  })
})

describe('previewTurn', () => {
  it('applies the markup the way the database does', () => {
    // apply_markup() uses CEIL. Rounding down here would show a number a cent
    // below what the customer is actually charged.
    const p = previewTurn(100000, '30')
    expect(p.billed).toBe(130000)
    expect(p.profit).toBe(30000)
  })

  it('rounds up rather than down', () => {
    expect(previewTurn(1, '30').billed).toBe(2)
  })

  it('reports margin, not markup', () => {
    // The distinction people get wrong: 30% markup is a 23.1% margin.
    expect(previewTurn(100000, '30').margin).toBeCloseTo(0.2308, 3)
    expect(previewTurn(100000, '0').margin).toBe(0)
  })

  it('bills at cost when the markup is zero', () => {
    const p = previewTurn(100000, '0')
    expect(p.billed).toBe(100000)
    expect(p.profit).toBe(0)
  })

  it('returns nothing rather than a wrong number while typing', () => {
    expect(previewTurn(100000, '')).toBeNull()
    expect(previewTurn(100000, 'abc')).toBeNull()
  })

  it('handles a missing cost without producing NaN on screen', () => {
    expect(previewTurn(undefined, '30')).toMatchObject({ cost: 0, billed: 0 })
  })
})

describe('priceChange', () => {
  it('reports the change in the BILL, not in the markup', () => {
    // 30% -> 40% is not a 10% price rise. It is 7.7%, and that is the number
    // that turns up on a customer's invoice.
    expect(priceChange(30, 40)).toBeCloseTo(0.0769, 4)
  })

  it('is negative for a cut', () => {
    expect(priceChange(40, 30)).toBeCloseTo(-0.0714, 4)
  })

  it('is zero for no change', () => {
    expect(priceChange(30, 30)).toBe(0)
  })

  it('is null when either side is not a usable number', () => {
    expect(priceChange(30, '')).toBeNull()
    expect(priceChange('x', 30)).toBeNull()
  })

  it('doubles the bill going from 0% to 100%', () => {
    expect(priceChange(0, 100)).toBeCloseTo(1, 10)
  })
})

describe('parseMultipliers', () => {
  const ok = { frontier: '1', standard: '0.45', fast: '0.2' }

  it('accepts a sane set', () => {
    const r = parseMultipliers(ok)
    expect(r.valid).toBe(true)
    expect(r.values).toEqual({ frontier: 1, standard: 0.45, fast: 0.2 })
  })

  it('refuses zero, which would bill a whole tier at nothing', () => {
    // The quiet one: nobody notices until the month closes.
    const r = parseMultipliers({ ...ok, fast: '0' })
    expect(r.valid).toBe(false)
    expect(r.errors.fast).toMatch(/above zero/)
  })

  it('refuses a negative or missing multiplier', () => {
    expect(parseMultipliers({ ...ok, fast: '-1' }).valid).toBe(false)
    expect(parseMultipliers({ frontier: '1', standard: '0.45' }).valid).toBe(false)
  })

  it('refuses an absurd one', () => {
    expect(parseMultipliers({ ...ok, frontier: '50' }).valid).toBe(false)
  })

  it('flags an out-of-order set without refusing it', () => {
    // Charging more for fast work than frontier work is probably a typo, but
    // it is not impossible that someone means it.
    const r = parseMultipliers({ frontier: '0.2', standard: '0.45', fast: '1' })
    expect(r.valid).toBe(true)
    expect(r.outOfOrder).toBe(true)
  })

  it('does not flag equal tiers', () => {
    const r = parseMultipliers({ frontier: '1', standard: '1', fast: '1' })
    expect(r.outOfOrder).toBe(false)
  })

  it('covers exactly the three tiers the database knows about', () => {
    expect(TIERS).toEqual(['frontier', 'standard', 'fast'])
  })
})
