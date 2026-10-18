import { describe, it, expect } from 'vitest'
import {
  usageFraction, formatQuota, isUnlimited, isUpgradeError,
  PLAN_FEATURES, USAGE_METERS, PLAN_COPY, PLAN_ORDER, PURCHASABLE_PLANS,
} from '../plans'

describe('isUnlimited', () => {
  it('treats null and undefined as unlimited', () => {
    expect(isUnlimited(null)).toBe(true)
    expect(isUnlimited(undefined)).toBe(true)
  })

  it('does not treat zero as unlimited', () => {
    // This one matters: agents_max = 0 means "none", not "infinite".
    expect(isUnlimited(0)).toBe(false)
  })

  it('does not treat a positive number as unlimited', () => {
    expect(isUnlimited(25)).toBe(false)
  })
})

describe('usageFraction', () => {
  it('is zero for an unlimited quota however much is used', () => {
    expect(usageFraction(9999, null)).toBe(0)
  })

  it('is zero for a zero quota rather than dividing by zero', () => {
    expect(usageFraction(5, 0)).toBe(0)
  })

  it('reports partial use', () => {
    expect(usageFraction(5, 20)).toBe(0.25)
  })

  it('clamps at 1 when over quota', () => {
    // Usage can exceed quota: the counter is incremented on attempt, and a
    // request already in flight when the limit is hit still lands.
    expect(usageFraction(30, 25)).toBe(1)
  })
})

describe('formatQuota', () => {
  it('names unlimited', () => {
    expect(formatQuota(null)).toBe('Unlimited')
  })

  it('renders a number as a string', () => {
    expect(formatQuota(25)).toBe('25')
    expect(formatQuota(0)).toBe('0')
  })
})

describe('isUpgradeError', () => {
  it('ignores nothing', () => {
    expect(isUpgradeError(null)).toBe(false)
    expect(isUpgradeError(undefined)).toBe(false)
  })

  it('recognises the trigger hint', () => {
    expect(isUpgradeError({ hint: 'upgrade_required' })).toBe(true)
  })

  it('recognises the Pro message from a gating trigger', () => {
    expect(isUpgradeError({
      message: 'Agents are available on MY WISE Pro',
    })).toBe(true)
  })

  it('recognises the agent cap message', () => {
    expect(isUpgradeError({ message: 'Your plan allows 10 agents' })).toBe(true)
  })

  it('leaves unrelated errors alone', () => {
    expect(isUpgradeError({ message: 'network request failed' })).toBe(false)
  })
})

describe('plan metadata', () => {
  it('gives every usage meter a limit key that a feature row also references', () => {
    const featureKeys = new Set(PLAN_FEATURES.map((f) => f.limit).filter(Boolean))
    for (const meter of USAGE_METERS) {
      expect(featureKeys.has(meter.limitKey)).toBe(true)
    }
  })

  it('gives every feature row both a free and a pro value', () => {
    for (const f of PLAN_FEATURES) {
      expect(f.free).toBeTruthy()
      expect(f.pro).toBeTruthy()
    }
  })
})

// ─── Credits ──────────────────────────────────────────────────────────────────

import {
  formatMicros, dollarsToMicros, microsToDollars,
  creditFraction, daysOfCreditLeft, isCreditError,
  MICROS_PER_DOLLAR, PLANS, PLAN_RANK, isUpgrade, nextPlan,
} from '../plans'

describe('money conversion', () => {
  it('round-trips dollars through micros without drift', () => {
    for (const d of [0, 0.01, 1, 9.99, 25, 100, 1234.56]) {
      expect(microsToDollars(dollarsToMicros(d))).toBeCloseTo(d, 6)
    }
  })

  it('converts at a million micros to the dollar', () => {
    expect(dollarsToMicros(1)).toBe(MICROS_PER_DOLLAR)
    expect(dollarsToMicros(0.000001)).toBe(1)
  })

  it('rounds fractional micros rather than truncating', () => {
    // 0.0000005 is half a micro — must not silently become zero.
    expect(dollarsToMicros(0.0000005)).toBe(1)
  })
})

describe('formatMicros', () => {
  it('shows two decimals for ordinary amounts', () => {
    expect(formatMicros(1_000_000)).toBe('$1.00')
    expect(formatMicros(24_000_000)).toBe('$24.00')
    expect(formatMicros(0)).toBe('$0.00')
  })

  it('shows more precision for sub-cent balances', () => {
    // "$0.00 left" when there is real credit remaining reads as a bug.
    expect(formatMicros(4000)).toBe('$0.0040')
  })

  it('does not over-precision an exact zero', () => {
    expect(formatMicros(0)).toBe('$0.00')
  })

  it('handles negative balances, which arrears produce', () => {
    expect(formatMicros(-1_500_000)).toBe('$-1.50')
  })
})

describe('creditFraction', () => {
  it('is zero when there is no allowance', () => {
    expect(creditFraction({ allowance_micros: 0, allowance_used_micros: 0 })).toBe(0)
    expect(creditFraction(null)).toBe(0)
  })

  it('reports partial use of the allowance', () => {
    expect(creditFraction({ allowance_micros: 100, allowance_used_micros: 25 })).toBe(0.25)
  })

  it('clamps at 1 when the allowance is overspent', () => {
    expect(creditFraction({ allowance_micros: 100, allowance_used_micros: 150 })).toBe(1)
  })
})

describe('daysOfCreditLeft', () => {
  it('says nothing in the first days of a period', () => {
    // Two days of data is not a burn rate worth showing.
    expect(daysOfCreditLeft({ allowance_used_micros: 100, total_left_micros: 900 }, 1)).toBeNull()
  })

  it('projects from the run rate so far', () => {
    // $10 used over 10 days = $1/day; $20 left = 20 days.
    expect(daysOfCreditLeft(
      { allowance_used_micros: 10_000_000, total_left_micros: 20_000_000 }, 10,
    )).toBe(20)
  })

  it('says nothing when nothing has been used', () => {
    expect(daysOfCreditLeft({ allowance_used_micros: 0, total_left_micros: 100 }, 15)).toBeNull()
  })

  it('says nothing when the balance is empty', () => {
    expect(daysOfCreditLeft({ allowance_used_micros: 100, total_left_micros: 0 }, 15)).toBeNull()
  })
})

describe('isCreditError', () => {
  it('recognises both 402 shapes the edge functions return', () => {
    expect(isCreditError({ error: 'out_of_credits' })).toBe(true)
    expect(isCreditError({ error: 'spend_cap_reached' })).toBe(true)
  })

  it('ignores anything else', () => {
    expect(isCreditError({ error: 'quota_exceeded' })).toBe(false)
    expect(isCreditError(null)).toBe(false)
  })
})

describe('plan set', () => {
  it('lists every plan the database allows', () => {
    expect(PLAN_ORDER).toEqual(['free', 'plus', 'pro', 'pro_unlimited'])
    for (const key of PLAN_ORDER) {
      expect(PLANS[key]).toBeDefined()
      expect(PLANS[key].key).toBe(key)
    }
  })

  it('gives every feature row a value for every plan', () => {
    // A missing cell renders as an empty gap in the comparison table, which
    // reads as "this plan does not have it" whatever the truth is.
    for (const f of PLAN_FEATURES) {
      for (const plan of PLAN_ORDER) {
        expect(f[plan], `${f.label} has no value for ${plan}`).toBeTruthy()
      }
      expect(f.free).toBeTruthy()
      expect(f.pro).toBeTruthy()
      expect(f.pro_unlimited).toBeTruthy()
    }
  })

  it('never hardcodes a price — those live in Stripe', () => {
    for (const p of Object.values(PLANS)) {
      expect(p.price).toBeUndefined()
    }
  })
})

// ─── The plan ladder ──────────────────────────────────────────────────────────

describe('the plan ladder', () => {
  it('puts Plus between Free and Pro', () => {
    expect(PLAN_RANK.free).toBeLessThan(PLAN_RANK.plus)
    expect(PLAN_RANK.plus).toBeLessThan(PLAN_RANK.pro)
    expect(PLAN_RANK.pro).toBeLessThan(PLAN_RANK.pro_unlimited)
  })

  it('ranks by position, not alphabetically', () => {
    // 'plus' < 'pro' as strings by luck, and 'pro_unlimited' > 'pro' by luck
    // too. The next tier name would not be so lucky, so nothing may rely on it.
    expect(PLAN_RANK).toEqual({ free: 0, plus: 1, pro: 2, pro_unlimited: 3 })
  })

  it('knows an upgrade from a downgrade', () => {
    expect(isUpgrade('free', 'plus')).toBe(true)
    expect(isUpgrade('plus', 'pro')).toBe(true)
    expect(isUpgrade('pro', 'plus')).toBe(false)
    expect(isUpgrade('plus', 'plus')).toBe(false)
  })

  it('does not call an unknown plan an upgrade', () => {
    expect(isUpgrade('free', 'enterprise')).toBe(false)
    expect(isUpgrade('enterprise', 'pro')).toBe(false)
  })

  it('walks one step up the ladder', () => {
    expect(nextPlan('free')).toBe('plus')
    expect(nextPlan('plus')).toBe('pro')
    expect(nextPlan('pro')).toBe('pro_unlimited')
  })

  it('has nothing above the top', () => {
    expect(nextPlan('pro_unlimited')).toBeNull()
  })

  it('sends an unknown plan to the first paid tier', () => {
    expect(nextPlan('mystery')).toBe('plus')
  })
})

describe('the comparison table', () => {
  const row = (label) => PLAN_FEATURES.find((f) => f.label === label)

  it('never shows a lower tier beating a higher one on messages', () => {
    // The failure this guards against is a pricing mistake, not a crash: a
    // Plus row that looks better than Pro is how Pro customers downgrade.
    const r = row('WISE chat messages')
    expect(r.free).toBe('25 / month')
    expect(r.plus).toBe('150 / month')
    expect(r.pro).toBe('500 / month')
  })

  it('keeps webhooks as a reason to reach Pro', () => {
    const r = row('Webhooks')
    expect(r.free).toBe('—')
    expect(r.plus).toBe('—')
    expect(r.pro).toBe('Yes')
  })

  it('gives Plus the two things Free users leave over', () => {
    expect(row('Agents').plus).toBe('3')
    expect(row('Google Calendar sync').plus).toBe('Yes')
  })

  it('lets Plus top up, and says so', () => {
    const r = row('Top up when you run out')
    expect(r.plus).toBe('Yes')
    // The row reads may_purchase_credits, not metered. Plus counts messages
    // rather than credits, so keying this off `metered` would have shown a
    // dash next to the thing Plus users most want.
    expect(r.limit).toBe('may_purchase_credits')
  })

  it('keeps the frontier model as a Pro benefit', () => {
    const r = row('AI model')
    expect(r.plus).toBe('Standard')
    expect(r.pro).toBe('Frontier')
  })
})

// ─── The plan copy ────────────────────────────────────────────────────────────
//
// Marketing copy drifts away from the product silently: the limit changes in
// SQL, the table is updated, and the sentence promising the old number stays
// exactly where it was. These assertions are what tie the two together.

describe('PLAN_COPY', () => {
  it('covers every plan, in the same set as PLANS', () => {
    expect(Object.keys(PLAN_COPY).sort())
      .toEqual(['free', ...PURCHASABLE_PLANS].sort())
  })

  it('gives each plan a summary and some points', () => {
    for (const key of Object.keys(PLAN_COPY)) {
      const c = PLAN_COPY[key]
      expect(c.summary, key).toBeTruthy()
      expect(c.points.length, key).toBeGreaterThanOrEqual(4)
      for (const p of c.points) expect(typeof p).toBe('string')
    }
  })

  it('keeps the summaries short enough to read on a phone', () => {
    for (const key of Object.keys(PLAN_COPY)) {
      expect(PLAN_COPY[key].summary.length, key).toBeLessThanOrEqual(220)
    }
  })

  it('says out loud what each paid plan does not do', () => {
    // A pricing page that only lists what you get is a pricing page people
    // stop believing. The top tier is the only one with nothing to warn about.
    for (const key of ['free', 'plus', 'pro']) {
      expect(PLAN_COPY[key].catch, key).toBeTruthy()
    }
    expect(PLAN_COPY.pro_unlimited.catch).toBeNull()
  })

  it('has every tier above Free build on the one below', () => {
    // "Everything in X" is the promise the ladder rests on; without it people
    // read each tier as a separate product and assume they lose things.
    expect(PLAN_COPY.plus.points[0]).toMatch(/Everything in Free/i)
    expect(PLAN_COPY.pro.points[0]).toMatch(/Everything in Plus/i)
    expect(PLAN_COPY.pro_unlimited.points[0]).toMatch(/Everything in Pro/i)
  })

  it('quotes numbers that match the comparison table', () => {
    // The specific drift this catches: chat_messages_per_month changes in SQL,
    // PLAN_FEATURES is updated, and the sentence promising the old number is
    // left behind — so the page and the product disagree about what was sold.
    const row = PLAN_FEATURES.find((f) => f.limit === 'chat_messages_per_month')

    for (const key of ['free', 'plus', 'pro']) {
      const promised = row[key].match(/^([\d,]+)/)?.[1]
      const inCopy = PLAN_COPY[key].points.join(' ')
      expect(inCopy, `${key} copy should mention ${promised} messages`).toContain(promised)
    }
  })

  it('agrees with the table about which plans get agents', () => {
    const row = PLAN_FEATURES.find((f) => f.limit === 'agents_max')
    expect(row.free).toBe('—')
    // Free's copy must not promise agents, and must say so in the catch.
    expect(PLAN_COPY.free.points.join(' ')).not.toMatch(/\bagents?\b/i)
    expect(PLAN_COPY.free.catch).toMatch(/agent/i)

    for (const key of ['plus', 'pro', 'pro_unlimited']) {
      expect(PLAN_COPY[key].points.join(' '), key).toMatch(/agent/i)
    }
  })

  it('keeps bring-your-own-key off the upgrade ladder', () => {
    // It is a different arrangement, not a rung. Ranking it would let some
    // comparison call it an upgrade from Pro, which is not a claim that means
    // anything — it buys less of ours and all of theirs.
    expect(PLAN_ORDER).not.toContain('byok')
    expect(PLAN_RANK.byok).toBeUndefined()
    expect(isUpgrade('pro', 'byok')).toBe(false)
    expect(isUpgrade('byok', 'pro')).toBe(false)
    expect(PURCHASABLE_PLANS).toContain('byok')
  })

  it('says out loud that bring-your-own-key bills the customer', () => {
    // The one thing somebody must not be surprised by after paying.
    expect(PLAN_COPY.byok.catch).toMatch(/pay your provider/i)
  })

  it('only claims the frontier model where the table gives it', () => {
    const row = PLAN_FEATURES.find((f) => f.limit === 'model_tier')
    for (const key of PLAN_ORDER) {
      const claims = /frontier/i.test(PLAN_COPY[key].points.join(' '))
      const has = /frontier/i.test(row[key])
      // Pro Unlimited inherits it through "Everything in Pro" rather than
      // repeating it, so claiming is allowed to be narrower than having —
      // never wider.
      if (claims) expect(has, `${key} claims the frontier model`).toBe(true)
    }
  })
})
