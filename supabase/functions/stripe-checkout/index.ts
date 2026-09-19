// supabase/functions/stripe-checkout/index.ts
//
// Creates a Stripe Checkout session for the caller's account and returns its
// URL. The client only redirects — no card data ever touches our code.
//
// The Stripe customer is created lazily, here, on first checkout. Creating one
// for every free signup fills the Stripe dashboard with empty customers and
// makes its metrics useless.

import Stripe from 'npm:stripe@16.2.0'
import {
  serviceClient,
  userFromRequest,
  accountIdForUser,
} from '../_shared/entitlements.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const user = await userFromRequest(req)
    if (!user) return json({ error: 'unauthorized' }, 401)

    const { plan = 'pro', interval = 'month', returnUrl } = await req.json().catch(() => ({}))

    // A table rather than nested ternaries. Three plans and two intervals is
    // where a chain of ?: stops being readable and starts hiding a wrong pair
    // — and a wrong pair here charges someone the other plan's price.
    const PRICE_ENV: Record<string, Record<string, string>> = {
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
    }

    if (!PRICE_ENV[plan]) {
      return json({ error: 'unknown_plan', plan }, 400)
    }
    if (interval !== 'month' && interval !== 'year') {
      return json({ error: 'unknown_interval', interval }, 400)
    }

    const priceEnv = PRICE_ENV[plan][interval]

    const priceId = Deno.env.get(priceEnv)
    if (!priceId) {
      return json({ error: 'price_not_configured', plan, interval, expected_env: priceEnv }, 500)
    }

    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
      apiVersion: '2024-06-20',
      httpClient: Stripe.createFetchHttpClient(),
    })

    const db        = serviceClient()
    const accountId = await accountIdForUser(db, user.id)
    if (!accountId) return json({ error: 'no_account' }, 403)

    // Reuse the customer if this account has checked out before.
    const { data: existing } = await db
      .from('subscriptions')
      .select('stripe_customer_id')
      .eq('account_id', accountId)
      .maybeSingle()

    let customerId = existing?.stripe_customer_id ?? null

    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email ?? undefined,
        // The account id is how the webhook finds its way home. Without it, a
        // webhook arriving before the checkout response has nothing to key on.
        metadata: { account_id: accountId, user_id: user.id },
      })
      customerId = customer.id

      await db.from('subscriptions').upsert(
        { account_id: accountId, stripe_customer_id: customerId, status: 'incomplete' },
        { onConflict: 'account_id' },
      )
    }

    const base = returnUrl || Deno.env.get('APP_URL') || 'http://localhost:3000'

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      allow_promotion_codes: true,
      success_url: `${base}/settings?billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/settings?billing=cancelled`,
      // plan travels with the subscription so the webhook knows which tier was
      // bought without having to map price ids back to plans.
      subscription_data: {
        metadata: { account_id: accountId, user_id: user.id, plan },
      },
      metadata: { account_id: accountId, user_id: user.id, plan },
    })

    return json({ url: session.url })
  } catch (err) {
    console.error('[stripe-checkout]', err)
    return json({ error: 'checkout_failed', message: (err as Error).message }, 500)
  }
})
