// supabase/functions/_shared/stripePrices.ts
//
// Which Stripe price backs which plan, in one place.
//
// This table used to live inside stripe-checkout. Now that a second function
// needs it — the plans page has to show what each tier costs — it has to be
// shared, because two copies of a plan→price mapping is a way to display one
// price and charge another. That is the single worst bug this area can have:
// it is a chargeback, and the person is right.
//
// The IDs themselves stay in function secrets. A price ID in the repo is a
// price ID that gets copied into a test project and quietly charges the wrong
// account.

export type Interval = 'month' | 'year'

export const PRICE_ENV: Record<string, Record<Interval, string>> = {
  plus: {
    month: 'STRIPE_PRICE_ID_PLUS_MONTHLY',
    year:  'STRIPE_PRICE_ID_PLUS_ANNUAL',
  },
  pro: {
    month: 'STRIPE_PRICE_ID_MONTHLY',
    year:  'STRIPE_PRICE_ID_ANNUAL',
  },
  pro_unlimited: {
    month: 'STRIPE_PRICE_ID_UNLIMITED_MONTHLY',
    year:  'STRIPE_PRICE_ID_UNLIMITED_ANNUAL',
  },
  byok: {
    month: 'STRIPE_PRICE_ID_BYOK_MONTHLY',
    year:  'STRIPE_PRICE_ID_BYOK_ANNUAL',
  },
}

/** The paid plans, in the order they are shown. Free has no price. */
export const PAID_PLANS = ['plus', 'pro', 'pro_unlimited', 'byok'] as const

export function priceEnvFor(plan: string, interval: string): string | null {
  if (!PRICE_ENV[plan]) return null
  if (interval !== 'month' && interval !== 'year') return null
  return PRICE_ENV[plan][interval as Interval]
}

export function priceIdFor(plan: string, interval: string): string | null {
  const env = priceEnvFor(plan, interval)
  return env ? (Deno.env.get(env) ?? null) : null
}
