// supabase/functions/stripe-portal/index.ts
//
// Returns a Stripe Customer Portal URL for the caller's account. The portal
// handles cancellation, payment-method updates, invoice history and proration
// — an entire screen of billing UI that does not have to be built or kept
// correct as Stripe changes.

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

    const { returnUrl } = await req.json().catch(() => ({}))

    const db        = serviceClient()
    const accountId = await accountIdForUser(db, user.id)
    if (!accountId) return json({ error: 'no_account' }, 403)

    const { data: sub } = await db
      .from('subscriptions')
      .select('stripe_customer_id')
      .eq('account_id', accountId)
      .maybeSingle()

    if (!sub?.stripe_customer_id) {
      // No Stripe customer means they have never checked out — a forever pass
      // holder, or someone still on free. Nothing to manage.
      return json({ error: 'no_customer' }, 404)
    }

    const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
      apiVersion: '2024-06-20',
      httpClient: Stripe.createFetchHttpClient(),
    })

    const base = returnUrl || Deno.env.get('APP_URL') || 'http://localhost:3000'

    const session = await stripe.billingPortal.sessions.create({
      customer: sub.stripe_customer_id,
      return_url: `${base}/settings`,
    })

    return json({ url: session.url })
  } catch (err) {
    console.error('[stripe-portal]', err)
    return json({ error: 'portal_failed', message: (err as Error).message }, 500)
  }
})
