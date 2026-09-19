// supabase/functions/stripe-credits/index.ts
//
// Buy a block of credits. A one-time payment, not a subscription — the
// customer pays up front and the credits never expire.
//
// The account is credited by the WEBHOOK, not here. This function only creates
// the Checkout session. Crediting on the redirect back would hand out free
// credits to anyone who can construct the success URL.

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

    const { packId, returnUrl } = await req.json().catch(() => ({}))
    if (!packId) return json({ error: 'pack_required' }, 400)

    const db        = serviceClient()
    const accountId = await accountIdForUser(db, user.id)
    if (!accountId) return json({ error: 'no_account' }, 403)

    // Read the pack from OUR table, never from the request body. Trusting a
    // client-supplied price or credit amount is how you sell $100 of credit
    // for one cent.
    const { data: pack, error: packErr } = await db
      .from('credit_packs')
      .select('*')
      .eq('id', packId)
      .eq('active', true)
      .maybeSingle()

    if (packErr || !pack) return json({ error: 'pack_not_found' }, 404)
    if (!pack.stripe_price_id) {
      return json({ error: 'pack_not_configured', message: 'This pack has no Stripe price set.' }, 500)
    }

    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
      apiVersion: '2024-06-20',
      httpClient: Stripe.createFetchHttpClient(),
    })

    // Reuse the subscription customer so credit purchases and the subscription
    // sit on one Stripe customer and one card.
    const { data: sub } = await db
      .from('subscriptions')
      .select('stripe_customer_id')
      .eq('account_id', accountId)
      .maybeSingle()

    let customerId = sub?.stripe_customer_id ?? null
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email ?? undefined,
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
      mode: 'payment',
      customer: customerId,
      line_items: [{ price: pack.stripe_price_id, quantity: 1 }],
      // The webhook reads these back. credit_micros travels with the session so
      // a later change to the pack cannot retroactively alter what was bought.
      metadata: {
        account_id: accountId,
        user_id: user.id,
        pack_id: pack.id,
        credit_micros: String(pack.credit_micros),
        kind: 'credit_pack',
      },
      payment_intent_data: {
        metadata: {
          account_id: accountId,
          credit_micros: String(pack.credit_micros),
          kind: 'credit_pack',
        },
      },
      success_url: `${base}/settings?credits=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/settings?credits=cancelled`,
    })

    return json({ url: session.url })
  } catch (err) {
    console.error('[stripe-credits]', err)
    return json({ error: 'checkout_failed', message: (err as Error).message }, 500)
  }
})
