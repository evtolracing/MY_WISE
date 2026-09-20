// supabase/functions/webhook-dispatcher/index.ts
//
// The thing that actually POSTs.
//
// The Integrations page has saved webhooks since March and nothing has ever
// been sent to one. There was no dispatcher in the product at all — no
// function, no trigger, no queue — so `fire_count` was never written and the
// "N fires" chip on each row could never appear.
//
// Database triggers enqueue (20260920020000_webhook_delivery.sql); this
// drains the queue. Nothing in SQL makes the request, because a webhook URL
// is typed in by a user and a database that can POST to an arbitrary URL is a
// database that can be pointed at anything on the network.
//
// ── How it is reached ──
//
//     POST /functions/v1/webhook-dispatcher
//     x-scheduler-secret: <AGENT_SCHEDULER_SECRET>
//
// Same secret as the agent scheduler, same external cron. A minute apart is
// a reasonable cadence: webhooks are not interactive, and a sweep with an
// empty queue is one cheap query.

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-scheduler-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

/** How many deliveries one sweep will attempt. */
const BATCH = 50

/** How long a receiver gets before we give up and retry later. */
const TIMEOUT_MS = 10_000

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

/**
 * Sign the body so a receiver can tell it came from us.
 *
 * HMAC-SHA256 over `<timestamp>.<body>`, sent as
 * `x-mywise-signature: t=<ts>,v1=<hex>`. The timestamp is inside the signed
 * material on purpose: without it, anyone who captures one request can replay
 * it for ever, because the signature over the body alone stays valid.
 */
async function sign(secret: string, timestamp: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${body}`),
  )
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Is this a URL we are willing to POST to?
 *
 * The URL comes from a form, so it is attacker-controlled, and this function
 * runs inside the platform's network. Refusing anything but public HTTPS
 * keeps a webhook from being used to reach the metadata service, a database
 * on a private range, or localhost.
 *
 * Hostname checks cannot catch a public name that RESOLVES to a private
 * address; that needs resolution before connection, which fetch does not
 * expose. This is the cheap, real improvement over no check at all, and it is
 * worth saying plainly rather than implying the hole is closed.
 */
function isDeliverable(raw: string): { ok: true } | { ok: false; why: string } {
  let url: URL
  try { url = new URL(raw) } catch { return { ok: false, why: 'not a URL' } }

  if (url.protocol !== 'https:') return { ok: false, why: 'only https URLs are delivered to' }

  const host = url.hostname.toLowerCase()
  if (
    host === 'localhost' || host.endsWith('.localhost') || host === '::1' ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host) ||            // link-local, incl. cloud metadata
    /^0\./.test(host) || host === '0.0.0.0'
  ) {
    return { ok: false, why: 'that address is on a private network' }
  }
  return { ok: true }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  const secret = Deno.env.get('AGENT_SCHEDULER_SECRET')
  if (!secret) {
    console.error('[webhook-dispatcher] AGENT_SCHEDULER_SECRET is not set')
    return json({ error: 'dispatcher_not_configured' }, 503)
  }
  if (!timingSafeEqual(req.headers.get('x-scheduler-secret') ?? '', secret)) {
    return json({ error: 'unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  )

  const { data: due, error } = await admin.rpc('claim_webhook_deliveries', { p_limit: BATCH })
  if (error) {
    console.error('[webhook-dispatcher] could not claim', error)
    return json({ error: 'claim_failed' }, 500)
  }

  const deliveries = due ?? []
  let delivered = 0
  let failed = 0

  // Sequential on purpose. A burst of parallel requests to an endpoint that
  // is already struggling is how a retry queue turns into an outage for
  // somebody else's server.
  for (const d of deliveries) {
    const allowed = isDeliverable(d.url)
    if (!allowed.ok) {
      failed++
      // No retry: the URL will not become deliverable by waiting. Six
      // attempts against it would just be six pointless requests.
      await admin.rpc('record_webhook_attempt', {
        p_id: d.id, p_ok: false, p_status: null,
        p_error: `${allowed.why} — not sent`,
      })
      continue
    }

    const body = JSON.stringify(d.payload)
    const timestamp = Math.floor(Date.now() / 1000)

    try {
      const signature = await sign(d.secret ?? '', timestamp, body)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

      let res: Response
      try {
        res = await fetch(d.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'MY-WISE-Webhooks/1',
            'x-mywise-event': d.event,
            'x-mywise-delivery': d.id,
            'x-mywise-signature': `t=${timestamp},v1=${signature}`,
          },
          body,
          signal: controller.signal,
          // A receiver that answers with a redirect to somewhere else is not
          // a receiver we follow — that is the private-network check undone
          // by one Location header.
          redirect: 'manual',
        })
      } finally {
        clearTimeout(timer)
      }

      const ok = res.status >= 200 && res.status < 300
      if (ok) delivered++
      else failed++

      await admin.rpc('record_webhook_attempt', {
        p_id: d.id,
        p_ok: ok,
        p_status: res.status,
        p_error: ok ? null : (await res.text().catch(() => '')).slice(0, 400),
      })
    } catch (err) {
      failed++
      const message = (err as Error)?.name === 'AbortError'
        ? `no answer within ${TIMEOUT_MS / 1000}s`
        : String((err as Error)?.message ?? err)
      await admin.rpc('record_webhook_attempt', {
        p_id: d.id, p_ok: false, p_status: null, p_error: message.slice(0, 400),
      })
    }
  }

  return json({ claimed: deliveries.length, delivered, failed })
})
