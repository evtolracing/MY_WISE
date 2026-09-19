// supabase/functions/stripe-prices/index.ts
//
// What each plan actually costs, according to Stripe.
//
// WHY THIS EXISTS RATHER THAN A CONSTANT. An amount typed into the frontend is
// a number that can disagree with what the card is charged. When it does, the
// person saw one price, paid another, and is entitled to be angry about it —
// and nothing in the codebase would have flagged it, because both numbers are
// perfectly valid on their own. So the page asks Stripe.
//
// Cached in memory for a few minutes. Prices change about once a year; asking
// Stripe on every page load would add a round trip to the slowest screen in
// the app for information that is effectively static.

import Stripe from 'npm:stripe@16.2.0'
import { PAID_PLANS, PRICE_ENV, type Interval } from '../_shared/stripePrices.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      // A short public cache as well, so a reload inside the window does not
      // even reach the function.
      'Cache-Control': 'public, max-age=300',
    },
  })

interface PriceInfo {
  id: string
  /** Smallest currency unit, exactly as Stripe reports it. Never a float. */
  amount: number
  currency: string
  interval: Interval
}

interface Cached { at: number; body: unknown }
let cache: Cached | null = null
const TTL_MS = 5 * 60_000

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    if (cache && Date.now() - cache.at < TTL_MS) {
      return json(cache.body)
    }

    const key = Deno.env.get('STRIPE_SECRET_KEY')
    if (!key) {
      // Not an error the page should die on: it can still show what each plan
      // DOES, and say that pricing is unavailable, which is far better than a
      // blank screen.
      return json({ plans: {}, unavailable: 'stripe_not_configured' })
    }

    const stripe = new Stripe(key, { apiVersion: '2024-06-20' })

    const plans: Record<string, Record<string, PriceInfo>> = {}
    const missing: string[] = []

    for (const plan of PAID_PLANS) {
      for (const interval of ['month', 'year'] as Interval[]) {
        const envName = PRICE_ENV[plan][interval]
        const priceId = Deno.env.get(envName)
        if (!priceId) { missing.push(envName); continue }

        try {
          const price = await stripe.prices.retrieve(priceId)

          // A price that is not recurring, or recurs on the wrong interval, is
          // a misconfiguration that would otherwise show up as a plausible
          // number on the page and a surprise on the bill.
          if (price.recurring?.interval !== interval) {
            console.error(
              `[stripe-prices] ${envName} recurs ${price.recurring?.interval ?? 'never'}, ` +
              `expected ${interval}`,
            )
            continue
          }
          if (price.unit_amount == null) {
            console.error(`[stripe-prices] ${envName} has no unit_amount (tiered pricing?)`)
            continue
          }

          plans[plan] ??= {}
          plans[plan][interval] = {
            id: price.id,
            amount: price.unit_amount,
            currency: price.currency,
            interval,
          }
        } catch (e) {
          // One bad ID must not take the whole page down — the other plans are
          // still worth showing.
          console.error(`[stripe-prices] could not read ${envName}:`, (e as Error).message)
        }
      }
    }

    const body = {
      plans,
      // Surfaced so a half-configured project is visible in the admin area
      // rather than quietly showing two plans and no third.
      missing: missing.length ? missing : undefined,
    }

    cache = { at: Date.now(), body }
    return json(body)
  } catch (err) {
    console.error('[stripe-prices]', err)
    return json({ plans: {}, unavailable: 'lookup_failed' }, 200)
  }
})
