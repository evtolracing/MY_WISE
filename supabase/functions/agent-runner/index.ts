// supabase/functions/agent-runner/index.ts
// Executes an agent: loads its config, runs it against Claude, persists output

import {
  modelChainForSurface, streamWithFallback, quarantineModel, noteModelOk,
  ProviderError, byokChain, noteKeyRejected, noteKeyWorked,
} from '../_shared/providers/index.ts'
import { BYOK_PROVIDERS, describeKeyFailure } from '../_shared/byok.ts'
import { collectEvents, usageForBilling } from '../_shared/providers/collect.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
// Lets the scheduler run an agent for somebody who is not signed in, without
// handing the runner a client that can see every account. See the module.
import { userScoped } from '../_shared/userScoped.ts'
import {
  serviceClient,
  accountIdForUser,
  getEntitlement,
  checkQuota,
  recordUsage,
  recordTokens,
  modelFor,
  quotaExceeded,
  planRequired,
  checkCredit,
  chargeUsage,
  outOfCredits,
  isByok,
  byokKeyRequired,
} from '../_shared/entitlements.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// ─── Tool definitions (same as chat, but filtered per agent) ──────────────────
const ALL_TOOLS = [
  {
    name: 'get_tasks',
    description: 'Get the user\'s current tasks, optionally filtered by status or priority.',
    input_schema: {
      type: 'object',
      properties: {
        status:   { type: 'string', enum: ['todo','in_progress','done'] },
        priority: { type: 'string', enum: ['low','medium','high','urgent'] },
        limit:    { type: 'number' },
      },
    },
  },
  {
    name: 'get_events',
    description: 'Get upcoming calendar events.',
    input_schema: {
      type: 'object',
      properties: {
        days_ahead: { type: 'number', description: 'Days ahead to look, default 7' },
      },
    },
  },
  {
    name: 'create_task',
    description: 'Create a new task.',
    input_schema: {
      type: 'object',
      properties: {
        title:    { type: 'string' },
        priority: { type: 'string', enum: ['low','medium','high','urgent'] },
        due_date: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'create_event',
    description: 'Create a calendar event.',
    input_schema: {
      type: 'object',
      properties: {
        title:    { type: 'string' },
        start_at: { type: 'string' },
        end_at:   { type: 'string' },
      },
      required: ['title', 'start_at', 'end_at'],
    },
  },
  {
    name: 'search_web',
    description: 'Search the web for current information.',
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
  },
  {
    name: 'send_notification',
    description: 'Send a notification to the user.',
    input_schema: {
      type: 'object',
      properties: {
        title:   { type: 'string' },
        body:    { type: 'string' },
        type:    { type: 'string', enum: ['info','success','warning','alert'] },
      },
      required: ['title', 'body'],
    },
  },
]

async function executeTool(name, input, supabase) {
  switch (name) {
    case 'get_tasks': {
      let q = supabase.from('tasks').select('id,title,status,priority,due_date,tags')
        .neq('status','cancelled').order('priority').limit(input.limit ?? 20)
      if (input.status)   q = q.eq('status',   input.status)
      if (input.priority) q = q.eq('priority', input.priority)
      const { data } = await q
      return { tasks: data ?? [], count: data?.length ?? 0 }
    }
    case 'get_events': {
      const now    = new Date()
      const future = new Date()
      future.setDate(future.getDate() + (input.days_ahead ?? 7))
      const { data } = await supabase.from('events').select('id,title,start_at,end_at,location')
        .gte('start_at', now.toISOString()).lte('start_at', future.toISOString()).order('start_at')
      return { events: data ?? [], count: data?.length ?? 0 }
    }
    case 'create_task': {
      const { data, error } = await supabase.from('tasks').insert({
        title: input.title, priority: input.priority ?? 'medium',
        due_date: input.due_date ?? null, status: 'todo', ai_generated: true,
      }).select().single()
      if (error) return { success: false, error: error.message }
      return { success: true, task: data }
    }
    case 'create_event': {
      const { data, error } = await supabase.from('events').insert({
        title: input.title, start_at: input.start_at, end_at: input.end_at, source: 'agent',
      }).select().single()
      if (error) return { success: false, error: error.message }
      return { success: true, event: data }
    }
    case 'search_web': {
      const braveKey = Deno.env.get('BRAVE_SEARCH_API_KEY')
      if (!braveKey) {
        return { success: false, error: 'BRAVE_SEARCH_API_KEY not configured.' }
      }
      try {
        const searchUrl = new URL('https://api.search.brave.com/res/v1/web/search')
        searchUrl.searchParams.set('q', input.query)
        searchUrl.searchParams.set('count', '5')
        searchUrl.searchParams.set('text_decorations', 'false')

        const res = await fetch(searchUrl.toString(), {
          headers: {
            'Accept': 'application/json',
            'Accept-Encoding': 'gzip',
            'X-Subscription-Token': braveKey,
          },
        })

        if (!res.ok) return { success: false, error: `Brave API ${res.status}` }

        const data = await res.json()
        const results = (data.web?.results ?? []).slice(0, 5).map((r: any) => ({
          title: r.title, url: r.url, description: r.description,
        }))
        return { success: true, query: input.query, results, count: results.length }
      } catch (err) {
        return { success: false, error: err.message }
      }
    }
    case 'send_notification': {
      const { data, error } = await supabase.from('notifications').insert({
        type: input.type ?? 'info', title: input.title, body: input.body,
        read: false, source: 'agent',
      }).select().single()
      if (error) return { success: false, error: error.message }
      return { success: true, notification: data }
    }
    default: return { error: `Unknown tool: ${name}` }
  }
}

/**
 * Compare two secrets without leaking their length or contents through timing.
 *
 * `a === b` on a shared secret returns as soon as the first byte differs,
 * which is enough to recover it one byte at a time over enough requests.
 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  // ── Two ways in ──────────────────────────────────────────────────────────
  //
  // 1. A person pressing Run Now. Their JWT builds an anon client and
  //    row-level security does the scoping, which is why not one query below
  //    says whose tasks it wants. Unchanged.
  //
  // 2. The scheduler, at seven in the morning, when nobody is signed in. It
  //    proves itself with a shared secret held as a function secret — never
  //    in the database — and names the user it is acting for.
  //
  // The second path runs on the service key, which bypasses RLS and can read
  // every account in the system. It is therefore wrapped in `userScoped`,
  // which filters every read by user_id and stamps it onto every write, so
  // the body of this function cannot tell the difference and cannot reach
  // anybody else's rows.
  const schedulerSecret = Deno.env.get('AGENT_SCHEDULER_SECRET')
  const offered = req.headers.get('x-scheduler-secret')
  const runAsUser = req.headers.get('x-run-as-user')
  const viaScheduler = Boolean(
    schedulerSecret && offered && runAsUser && timingSafeEqual(offered, schedulerSecret)
  )

  let supabase: any
  let user: { id: string } | null = null

  if (viaScheduler) {
    supabase = userScoped(
      createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
        { auth: { persistSession: false } },
      ),
      runAsUser!,
    )
    user = { id: runAsUser! }
  } else {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return new Response('Unauthorized', { status: 401 })

    supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )

    const { data: { user: authed } } = await supabase.auth.getUser()
    user = authed
  }

  if (!user) return new Response('Unauthorized', { status: 401 })

  // Hoisted so the error handler can close the run out. Without it a run that
  // throws stays at status 'running' for ever: the row is inserted before the
  // work starts and only updated on the success path, so the user's history
  // fills with agents that look like they are still thinking.
  //
  // This declaration had been pasted into executeTool's `search_web` case
  // instead of here — a mis-landed edit. Everything still PARSED, so nothing
  // caught it: the assignment below simply referenced a name that did not
  // exist in this scope, which under module strict mode is a ReferenceError
  // at run time. It fired after the daily quota had been spent and after the
  // run row was inserted, and then the error handler threw on the same name
  // while trying to tidy up. Every single agent run failed, with a red toast
  // and a run stuck on "Running…" for ever. `deno check` names it in one
  // line; nothing had ever run it against this function.
  let runId = null

  try {
    const { agentId, triggerData = {} } = await req.json()

    // ── Entitlement and daily budget ─────────────────────────────────────────
    // Agents are the expensive feature: they run unattended on a schedule, so
    // an uncapped agent is an open tab. Everything here happens before the
    // agent row is even loaded.
    const admin     = serviceClient()
    const accountId = await accountIdForUser(admin, user.id)

    if (!accountId) {
      console.error('[agent-runner] no account for user', user.id)
      return new Response(JSON.stringify({ error: 'no_account' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const entitlement = await getEntitlement(admin, accountId)

    if ((entitlement.limits?.agents_max ?? 0) === 0) {
      return planRequired('Agents', corsHeaders)
    }

    // Credit gate first on a metered plan. An agent runs unattended on a
    // schedule, so this is the check that stops a loop billing all night.
    if (entitlement.limits?.metered === true) {
      const credit = await checkCredit(admin, accountId)
      if (!credit.allowed) {
        await admin.from('agents')
          .update({ active: false })
          .eq('account_id', accountId)
          .eq('active', true)

        await admin.from('notifications').insert({
          user_id: user.id,
          account_id: accountId,
          title: credit.reason === 'spend_cap'
            ? 'Agents paused — spending limit reached'
            : 'Agents paused — out of credit',
          body: credit.reason === 'spend_cap'
            ? 'Your agents hit this period\'s spending limit and have been paused. Raise the limit in Settings to restart them.'
            : 'Your agents ran out of credit and have been paused. Top up in Settings to restart them.',
          type: 'system',
        })

        return outOfCredits(credit, corsHeaders)
      }
    }

    const runQuota = await checkQuota(
      admin, accountId, 'agent_runs', 'agent_runs_per_day',
    )
    if (!runQuota.allowed) {
      // Pause the account's agents rather than failing the same run on a
      // schedule forever. Silent repeated failure is worse than a clear stop.
      await admin.from('agents')
        .update({ active: false })
        .eq('account_id', accountId)
        .eq('active', true)

      await admin.from('notifications').insert({
        user_id: user.id,
        account_id: accountId,
        title: 'Agents paused — daily limit reached',
        body: `Your agents used all ${runQuota.quota} runs available today and have been paused. They can be switched back on from the Agents page.`,
        type: 'system',
      })

      return quotaExceeded(runQuota, 'agent runs', corsHeaders)
    }

    // What can run this agent, in order. More than one candidate because a
    // scheduled agent fails at 3am with nobody watching — falling back to a
    // working model beats a run history full of 500s.
    const planModel = modelFor(entitlement)
    // Their own key or nothing: a BYOK account never reaches the platform's.
    const own   = isByok(entitlement) ? await byokChain(admin, accountId, 'agent') : null
    if (own && own.chain.length === 0) return byokKeyRequired(own.problem, corsHeaders)
    const chain = own
      ? own.chain
      : await modelChainForSurface(admin, 'agent', planModel, { requireTools: true })

    if (chain.length === 0) {
      // Deliberately before the run row is created: there is nothing to
      // record a failure against yet, and an agent_runs row for a run that
      // never started would show up in the user's history as a mystery error.
      console.error('[agent-runner] no usable model: registry empty and ANTHROPIC_API_KEY unset')
      return new Response(JSON.stringify({ error: 'no_model_configured' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // What actually ran, which is what gets billed — it moves if we fall back.
    let model = chain[0].model
    await recordUsage(admin, accountId, 'agent_runs', 1)

    // Load agent
    const { data: agent, error: agentErr } = await supabase
      .from('agents').select('*').eq('id', agentId).single()
    if (agentErr || !agent) throw new Error('Agent not found')
    if (!agent.active) throw new Error('Agent is inactive')

    // Create run record
    const { data: run } = await supabase.from('agent_runs').insert({
      agent_id:     agentId,
      status:       'running',
      started_at:   new Date().toISOString(),
      trigger_type: agent.trigger_type,
      trigger_data: triggerData,
    }).select().single()

    runId = run?.id

    // Get context
    const [tasksRes, eventsRes] = await Promise.all([
      supabase.from('tasks').select('title,status,priority,due_date').neq('status','done').limit(15),
      supabase.from('events').select('title,start_at').gte('start_at', new Date().toISOString()).limit(5),
    ])

    const systemPrompt = agent.system_prompt ?? 'You are a helpful AI agent. Complete your task efficiently and report what you did.'
    const contextBlock = `
Current time: ${new Date().toISOString()}
User's pending tasks (${tasksRes.data?.length ?? 0}):
${tasksRes.data?.map(t => `- [${t.status}] ${t.title} (${t.priority})`).join('\n') || 'None'}

Upcoming events:
${eventsRes.data?.map(e => `- ${e.title}: ${e.start_at}`).join('\n') || 'None'}

Trigger context: ${JSON.stringify(triggerData)}
`
    const userMessage = `${contextBlock}\n\nPlease complete your assigned task. After finishing, use send_notification to deliver your output to the user.`

    // Filter tools to those enabled for this agent
    const enabledTools = agent.tools_enabled?.length
      ? ALL_TOOLS.filter(t => agent.tools_enabled.includes(t.name))
      : ALL_TOOLS

    // Agentic loop
    let messages = [{ role: 'user', content: userMessage }]
    let outputText = ''
    const actionsTaken = []
    let iterations = 0
    const MAX_ITER = 5

    while (iterations < MAX_ITER) {
      iterations++

      // Reset to the head of the chain; it is pruned below, so this reverts a
      // transient fallback without re-dialling anything known to be dead.
      model = chain[0].model

      // Tokens land here as they arrive, so a stream that dies halfway is
      // still billed. The provider charges us for those input tokens whether
      // or not we got an answer.
      const sink = { usage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 } }
      let completion

      try {
        completion = await collectEvents(streamWithFallback(chain, {
          system:    systemPrompt,
          tools:     enabledTools,
          messages,
          maxTokens: 1024,
        }, async ({ failed, error, next, modelGone }) => {
          if (modelGone) {
            await quarantineModel(
              admin, failed.model, `${failed.config.id}: ${(error as Error).message}`,
            )
            const i = chain.indexOf(failed)
            if (i !== -1 && chain.length > 1) chain.splice(i, 1)
          }
          if (next) {
            console.warn(`[agent-runner] falling back ${failed.model} -> ${next.model}`)
          }
        }, (active) => { model = active.model }), sink)
      } catch (err) {
        // Bill what was spent before it failed, then let the outer handler
        // mark the run as errored. Swallowing the cost of a failed run is how
        // an agent that fails all night becomes an invisible bill.
        const partial = usageForBilling(sink.usage)
        if (partial.input_tokens || partial.output_tokens) {
          await recordTokens(admin, accountId, 'agent', partial)
          if (!own) await chargeUsage(admin, accountId, model, partial, 'agent')
        }
        if (own && err instanceof ProviderError) {
          if ((err.status === 401 || err.status === 403) && chain[0]?.byok) {
            await noteKeyRejected(admin, chain[0].byok.keyId, `Rejected by provider (${err.status})`)
          }
          throw new Error(describeKeyFailure(
            err.status, BYOK_PROVIDERS[err.provider]?.name ?? err.provider, model,
          ))
        }
        throw err
      }

      const usage = usageForBilling(completion.usage)
      await recordTokens(admin, accountId, 'agent', usage)
      if (own) {
        if (completion.usage.output > 0 && chain[0]?.byok) await noteKeyWorked(admin, chain[0].byok.keyId)
      } else {
        await chargeUsage(admin, accountId, model, usage, 'agent')
      }

      outputText += completion.text
      if (!own && completion.usage.output > 0) await noteModelOk(admin, model)

      if (completion.toolUses.length === 0) break

      const toolResults = []
      for (const tu of completion.toolUses) {
        const result = await executeTool(tu.name, tu.input, supabase)
        actionsTaken.push({ tool: tu.name, input: tu.input, result })
        toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(result) })
      }

      messages = [
        ...messages,
        completion.message,
        { role: 'user', content: toolResults },
      ]
    }

    // Mark run complete
    const completedAt = new Date().toISOString()
    await supabase.from('agent_runs').update({
      status:        'success',
      completed_at:  completedAt,
      output_text:   outputText,
      actions_taken: actionsTaken,
    }).eq('id', runId)

    // Update agent last_run
    await supabase.from('agents').update({
      last_run_at: completedAt,
      run_count:   (agent.run_count ?? 0) + 1,
    }).eq('id', agentId)

    return new Response(JSON.stringify({
      success: true,
      runId,
      outputText,
      actionsTaken,
      iterationsUsed: iterations,
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

  } catch (err) {
    console.error('Agent runner error:', err)

    if (runId) {
      // Best effort. A failed close-out must not mask the original error.
      try {
        await supabase.from('agent_runs').update({
          status:        'error',
          completed_at:  new Date().toISOString(),
          error_message: String(err?.message ?? err).slice(0, 1000),
        }).eq('id', runId)
      } catch (e) {
        console.error('could not close out run', runId, e)
      }
    }

    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
