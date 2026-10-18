// supabase/functions/stripe-webhook/index.ts
//
// The only thing that writes subscriptions, and the only thing that writes
// entitlements with source = 'stripe'.
//
// Three things that bite people here, all handled explicitly below:
//   1. The signature must be verified against the RAW body. Parsing JSON first
//      silently breaks it.
//   2. Events arrive out of order. We only apply an event newer than what is
//      already stored.
//   3. Stripe retries on any non-2xx, so a ledger stops double-application.
//
// This function must NOT require a JWT. Deploy it with:
//   supabase functions deploy stripe-webhook --no-verify-jwt

import Stripe from 'npm:stripe@16.2.0'
import { serviceClient } from '../_shared/entitlements.ts'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY')!, {
  apiVersion: '2024-06-20',
  httpClient: Stripe.createFetchHttpClient(),
})

// Deno's Web Crypto needs the async verifier.
const cryptoProvider = Stripe.createSubtleCryptoProvider()

const HANDLED = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'invoice.payment_succeeded',
  // Credit packs are refundable; claw the credit back when one is refunded.
  'charge.refunded',
])

Deno.serve(async (req) => {
  const signature = req.headers.get('stripe-signature')
  if (!signature) return new Response('missing signature', { status: 400 })

  // RAW body. Do not parse before verifying.
  const body = await req.text()

  let event: Stripe.Event
  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      Deno.env.get('STRIPE_WEBHOOK_SECRET')!,
      undefined,
      cryptoProvider,
    )
  } catch (err) {
    console.error('[stripe-webhook] signature verification failed:', (err as Error).message)
    return new Response('invalid signature', { status: 400 })
  }

  const db = serviceClient()

  // ── Idempotency ────────────────────────────────────────────────────────────
  // Insert first. A duplicate key means we have already applied this event, so
  // answer 200 and stop — a retry must not double-apply.
  const { error: ledgerErr } = await db
    .from('stripe_events')
    .insert({ event_id: event.id, type: event.type })

  if (ledgerErr) {
    if (ledgerErr.code === '23505') {
      return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200 })
    }
    console.error('[stripe-webhook] ledger write failed:', ledgerErr.message)
    // Non-2xx so Stripe retries — better a retry than a silently dropped event.
    return new Response('ledger error', { status: 500 })
  }

  if (!HANDLED.has(event.type)) {
    return new Response(JSON.stringify({ received: true, ignored: true }), { status: 200 })
  }

  try {
    await handleEvent(db, event)
  } catch (err) {
    console.error(`[stripe-webhook] ${event.type} failed:`, (err as Error).message)
    // Roll the ledger entry back so the retry is allowed to work.
    await db.from('stripe_events').delete().eq('event_id', event.id)
    return new Response('handler error', { status: 500 })
  }

  return new Response(JSON.stringify({ received: true }), { status: 200 })
})

// ─────────────────────────────────────────────────────────────────────────────

async function handleEvent(db: ReturnType<typeof serviceClient>, event: Stripe.Event) {
  const eventAt = new Date(event.created * 1000).toISOString()

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session
      const accountId = session.metadata?.account_id
      if (!accountId) break

      // A credit pack: a one-time payment, not a subscription.
      if (session.metadata?.kind === 'credit_pack') {
        if (session.payment_status !== 'paid') {
          console.log(`[stripe-webhook] credit pack not paid yet (${session.payment_status})`)
          break
        }

        const micros = Number(session.metadata?.credit_micros ?? 0)
        if (!Number.isFinite(micros) || micros <= 0) {
          console.error('[stripe-webhook] credit pack with no usable credit_micros', session.id)
          break
        }

        // add_credits is idempotent on external_id, so a Stripe retry of this
        // same session cannot credit the account twice.
        const { error } = await db.rpc('add_credits', {
          target_account: accountId,
          micros,
          kind: 'purchase',
          external_id: `checkout:${session.id}`,
          note: `Credit pack — ${(micros / 1_000_000).toFixed(2)} USD`,
        })
        if (error) {
          console.error('[stripe-webhook] add_credits failed:', error.message)
          throw new Error('credit top-up failed')
        }
        break
      }

      if (!session.customer) break
      await db.from('subscriptions').upsert(
        {
          account_id: accountId,
          stripe_customer_id: String(session.customer),
        },
        { onConflict: 'account_id' },
      )
      break
    }

    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription
      const accountId = await resolveAccount(db, sub)
      if (!accountId) {
        console.error('[stripe-webhook] could not resolve account for', sub.id)
        break
      }

      // ── Out-of-order guard ────────────────────────────────────────────────
      // Stripe does not promise ordering. An older event must not overwrite
      // newer state.
      const { data: current } = await db
        .from('subscriptions')
        .select('last_event_at')
        .eq('account_id', accountId)
        .maybeSingle()

      if (current?.last_event_at && current.last_event_at > eventAt) {
        console.log(`[stripe-webhook] skipping stale ${event.type} for ${accountId}`)
        break
      }

      const status = event.type === 'customer.subscription.deleted'
        ? 'canceled'
        : sub.status

      // Which tier. Checkout stamps it on the subscription; fall back to the
      // price id so a subscription created in the Stripe dashboard still lands
      // on the right plan.
      // Which plan did they actually buy?
      //
      // Metadata first, because we set it at checkout and it is unambiguous.
      // The price id is the fallback for a subscription created another way —
      // in the Stripe dashboard, by a customer-portal plan change, by an
      // import. Defaulting to 'pro' when neither matches is deliberate: it is
      // the middle paid tier, so an unrecognised price can never silently
      // grant the most expensive plan, nor drop a paying customer to the
      // cheapest.
      const PLAN_PRICES: Array<[string, string[]]> = [
        ['plus', [
          Deno.env.get('STRIPE_PRICE_ID_PLUS_MONTHLY'),
          Deno.env.get('STRIPE_PRICE_ID_PLUS_ANNUAL'),
        ].filter(Boolean) as string[]],
        ['pro_unlimited', [
          Deno.env.get('STRIPE_PRICE_ID_UNLIMITED_MONTHLY'),
          Deno.env.get('STRIPE_PRICE_ID_UNLIMITED_ANNUAL'),
        ].filter(Boolean) as string[]],
        ['byok', [
          Deno.env.get('STRIPE_PRICE_ID_BYOK_MONTHLY'),
          Deno.env.get('STRIPE_PRICE_ID_BYOK_ANNUAL'),
        ].filter(Boolean) as string[]],
        ['pro', [
          Deno.env.get('STRIPE_PRICE_ID_MONTHLY'),
          Deno.env.get('STRIPE_PRICE_ID_ANNUAL'),
        ].filter(Boolean) as string[]],
      ]

      const KNOWN_PLANS = ['plus', 'pro', 'pro_unlimited', 'byok']
      const priceId = sub.items.data[0]?.price?.id ?? null

      let plan = 'pro'
      if (typeof sub.metadata?.plan === 'string' && KNOWN_PLANS.includes(sub.metadata.plan)) {
        plan = sub.metadata.plan
      } else if (priceId) {
        const hit = PLAN_PRICES.find(([, ids]) => ids.includes(priceId))
        if (hit) {
          plan = hit[0]
        } else {
          // Loud: somebody is paying for something this code does not
          // recognise, and is about to be entitled to the default.
          console.error(
            `[stripe-webhook] price ${priceId} matches no configured plan — ` +
            `defaulting subscription ${sub.id} to 'pro'`,
          )
        }
      }

      await db.from('subscriptions').upsert(
        {
          account_id: accountId,
          stripe_customer_id: String(sub.customer),
          stripe_subscription_id: sub.id,
          status,
          plan,
          price_id: priceId,
          current_period_end: sub.current_period_end
            ? new Date(sub.current_period_end * 1000).toISOString()
            : null,
          cancel_at_period_end: sub.cancel_at_period_end ?? false,
          last_event_at: eventAt,
        },
        { onConflict: 'account_id' },
      )

      await syncEntitlement(db, accountId, event.id)
      break
    }

    case 'invoice.payment_failed':
    case 'invoice.payment_succeeded': {
      const invoice = event.data.object as Stripe.Invoice
      if (!invoice.customer) break

      const { data: row } = await db
        .from('subscriptions')
        .select('account_id, last_event_at')
        .eq('stripe_customer_id', String(invoice.customer))
        .maybeSingle()

      if (!row) break
      if (row.last_event_at && row.last_event_at > eventAt) break

      const status = event.type === 'invoice.payment_failed' ? 'past_due' : 'active'

      await db.from('subscriptions')
        .update({ status, last_event_at: eventAt })
        .eq('account_id', row.account_id)

      await syncEntitlement(db, row.account_id, event.id)
      break
    }

    case 'charge.refunded': {
      const charge = event.data.object as Stripe.Charge
      const accountId = charge.metadata?.account_id
      const micros = Number(charge.metadata?.credit_micros ?? 0)

      if (!accountId || charge.metadata?.kind !== 'credit_pack' || micros <= 0) break

      // Take back proportionally to what was actually refunded — a partial
      // refund should not claw back the whole pack.
      const refunded = charge.amount_refunded ?? 0
      const total    = charge.amount ?? 0
      if (total <= 0) break

      const clawback = Math.round((micros * refunded) / total)
      if (clawback <= 0) break

      // The ledger row is written FIRST and its unique external_id is what makes
      // this idempotent. Only decrement the balance if that insert actually
      // landed — otherwise a replayed refund event claws back twice.
      const { error: ledgerErr } = await db.from('credit_ledger').insert({
        account_id: accountId,
        kind: 'refund',
        micros: -clawback,
        external_id: `refund:${charge.id}:${refunded}`,
        note: 'Credit pack refunded',
      })

      if (ledgerErr) {
        if (ledgerErr.code === '23505') break   // already clawed back
        throw new Error(`refund ledger write failed: ${ledgerErr.message}`)
      }

      // The balance may already be spent; let it go negative rather than
      // silently absorbing the loss. An account in arrears shows up in admin.
      const { data: ca } = await db
        .from('credit_accounts')
        .select('purchased_micros')
        .eq('account_id', accountId)
        .maybeSingle()

      await db.from('credit_accounts').upsert(
        {
          account_id: accountId,
          purchased_micros: (ca?.purchased_micros ?? 0) - clawback,
        },
        { onConflict: 'account_id' },
      )
      break
    }
  }

  await db.from('stripe_events')
    .update({ payload: event.data.object as unknown as Record<string, unknown> })
    .eq('event_id', event.id)
}

/**
 * Find the account a subscription belongs to. Metadata first (set at checkout),
 * then the customer record, then our own mirror. Any one of the three is enough.
 */
async function resolveAccount(
  db: ReturnType<typeof serviceClient>,
  sub: Stripe.Subscription,
): Promise<string | null> {
  if (sub.metadata?.account_id) return sub.metadata.account_id

  try {
    const customer = await stripe.customers.retrieve(String(sub.customer))
    if (!customer.deleted && customer.metadata?.account_id) {
      return customer.metadata.account_id
    }
  } catch (err) {
    console.error('[stripe-webhook] customer lookup failed:', (err as Error).message)
  }

  const { data } = await db
    .from('subscriptions')
    .select('account_id')
    .eq('stripe_customer_id', String(sub.customer))
    .maybeSingle()

  return data?.account_id ?? null
}

async function syncEntitlement(
  db: ReturnType<typeof serviceClient>,
  accountId: string,
  eventId: string,
) {
  const { error } = await db.rpc('sync_stripe_entitlement', { target_account: accountId })
  if (error) {
    console.error(`[stripe-webhook] entitlement sync failed for ${accountId}:`, error.message)
    throw new Error(`entitlement sync failed (${eventId})`)
  }
  await db.from('stripe_events').update({ account_id: accountId }).eq('event_id', eventId)
}
