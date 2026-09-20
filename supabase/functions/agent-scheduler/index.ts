// supabase/functions/agent-scheduler/index.ts
//
// The thing that makes "every morning at 7am" true.
//
// The Agents page has offered schedules since March. You could pick one, the
// card displayed it, the Dashboard counted it — and nothing ran. There was no
// scheduler anywhere in the product, and `agents.next_run_at` had never been
// written to by any line of code. This is that missing piece.
//
// ── How it is reached ──
//
// Something outside has to poke it, because nothing inside Postgres may hold
// the service-role key (see 20260920010000_agent_schedule.sql). Any scheduler
// will do — a Vercel cron, a GitHub Actions schedule, Supabase's own — as
// long as it sends:
//
//     POST /functions/v1/agent-scheduler
//     x-scheduler-secret: <AGENT_SCHEDULER_SECRET>
//
// Every five minutes is a sensible cadence. The finest granularity a cron
// expression can ask for is a minute, so a five-minute sweep means an agent
// set for 07:00 runs somewhere in 07:00–07:05. For a morning briefing that is
// indistinguishable from on time; if it ever needs to be exact, sweep more
// often — the work is idempotent and a sweep with nothing due is two cheap
// queries.
//
// ── What it does not do ──
//
// It does not decide whether an agent may run. Entitlement, the daily run
// budget, credit and the spending cap are all enforced inside agent-runner,
// on the same path a person pressing Run Now takes. Duplicating any of that
// here would mean two answers to "can this run", and the wrong one winning at
// three in the morning.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { nextRunAfter, isValidCron } from '../_shared/cron.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-scheduler-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

/** How many agents one sweep will take on. */
const BATCH = 20

/**
 * Compare two secrets without leaking their contents through timing.
 *
 * `a === b` returns as soon as the first byte differs, which is enough to
 * recover a secret one byte at a time given enough attempts.
 */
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  const secret = Deno.env.get('AGENT_SCHEDULER_SECRET')
  if (!secret) {
    // Refuse rather than run unauthenticated. An open endpoint that runs
    // everybody's agents is worse than one that does not run at all, and a
    // missing secret is a deployment mistake that should be loud.
    console.error('[agent-scheduler] AGENT_SCHEDULER_SECRET is not set')
    return json({ error: 'scheduler_not_configured' }, 503)
  }

  const offered = req.headers.get('x-scheduler-secret') ?? ''
  if (!timingSafeEqual(offered, secret)) {
    return json({ error: 'unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  )

  // Opened before any work, so a sweep that dies leaves a row with no
  // finished_at — which is how you tell "nothing was due" from "the sweep
  // fell over", a distinction that matters at 7am on a Monday.
  const { data: sweep } = await admin
    .from('agent_sweeps')
    .insert({})
    .select()
    .single()

  const detail: Array<Record<string, unknown>> = []
  let succeeded = 0
  let failed = 0

  try {
    const { data: due, error: claimErr } = await admin.rpc('claim_due_agents', { p_limit: BATCH })
    if (claimErr) throw claimErr

    const agents = due ?? []

    for (const agent of agents) {
      const entry: Record<string, unknown> = { agent_id: agent.id, name: agent.name }

      // ── When should it run next? ──
      // Worked out BEFORE the run, so an agent whose run fails still gets its
      // next time set and does not fall out of the schedule because of one
      // bad morning.
      let next: Date | null = null
      if (!isValidCron(agent.schedule_cron)) {
        // Unparseable. Stop scheduling it and say why, rather than retrying a
        // broken expression every five minutes for ever. The claim already
        // pushed next_run_at out by the lease; clearing it here takes the
        // agent out of the queue until somebody edits it.
        entry.error = `cannot read the schedule "${agent.schedule_cron}"`
        await admin.from('agents').update({ next_run_at: null }).eq('id', agent.id)
        await admin.from('notifications').insert({
          user_id: agent.user_id,
          type: 'agent',
          title: `${agent.name} has a schedule I can't read`,
          body: `"${agent.schedule_cron}" is not a schedule this can run, so the agent has been taken off its timer. Editing it on the Agents page will put it back.`,
          read: false,
          source: 'agent',
        })
        failed++
        detail.push(entry)
        continue
      }

      next = nextRunAfter(agent.schedule_cron, new Date(), agent.timezone ?? 'UTC')
      entry.next_run_at = next ? next.toISOString() : null

      // ── Run it ──
      // Through agent-runner, on the same path Run Now takes, so entitlement,
      // the daily budget, credit and the spending cap are all enforced once
      // and in one place.
      try {
        const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/agent-runner`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-scheduler-secret': secret,
            'x-run-as-user': agent.user_id,
          },
          body: JSON.stringify({ agentId: agent.id, triggerData: { via: 'schedule' } }),
        })

        if (res.ok) {
          succeeded++
          entry.status = 'ok'
        } else {
          failed++
          entry.status = res.status
          entry.error = (await res.text().catch(() => '')).slice(0, 300)
        }
      } catch (err) {
        failed++
        entry.status = 'threw'
        entry.error = String((err as Error)?.message ?? err).slice(0, 300)
      }

      // Written after the run either way. A refused run — out of credit, over
      // the daily limit — is not a reason to stop scheduling: the account may
      // well be fine again tomorrow, and an agent that silently left the
      // queue is the bug this whole thing exists to fix.
      await admin.from('agents').update({ next_run_at: next }).eq('id', agent.id)

      detail.push(entry)
    }

    await admin.from('agent_sweeps').update({
      finished_at: new Date().toISOString(),
      claimed: agents.length,
      succeeded,
      failed,
      detail,
    }).eq('id', sweep?.id)

    return json({ claimed: agents.length, succeeded, failed })
  } catch (err) {
    console.error('[agent-scheduler] sweep failed', err)
    await admin.from('agent_sweeps').update({
      finished_at: new Date().toISOString(),
      succeeded,
      failed,
      detail: [...detail, { error: String((err as Error)?.message ?? err) }],
    }).eq('id', sweep?.id)

    return json({ error: 'sweep_failed' }, 500)
  }
})
