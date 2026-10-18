// supabase/functions/wise-actions/index.ts
//
// The function the app has been calling for months and never had.
//
// `useWiseActions.js` POSTs here; there was no `wise-actions` directory, so
// every AI action from the header bar returned 404. This is the server half.
//
// Three things arrive here:
//
//   breakdown   — a goal or a milestone, and "what are the actual tasks?"
//   suggest     — no subject: look at what is going on and leave notes
//
// Both are triggered by a BUTTON, on a subject the person picked, and both
// produce a proposal to look at rather than a change. That is what this
// function is for. Free text belongs to `chat`, which can also answer it.
//
// WHAT THIS DOES NOT DO: write to `tasks` or `goals`. It returns a PROPOSAL.
// Nothing enters the person's lists until they have looked at it and pressed
// a button, and the write itself goes through apply_task_proposals() so that
// ownership is re-checked in the database rather than trusted from a payload
// that has been out to a browser and back.
//
// Billing follows chat/index.ts exactly — account, entitlement, credit or
// quota, model chain, record on attempt, charge on completion. The one thing
// never to do here is serve a call that nothing counted.

import {
  modelChainForSurface, streamWithFallback, quarantineModel, noteModelOk, byokChain,
} from '../_shared/providers/index.ts'
import { collectEvents, usageForBilling } from '../_shared/providers/collect.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  serviceClient, accountIdForUser, getEntitlement, checkQuota, checkCredit,
  recordUsage, recordTokens, chargeUsage, modelFor,
  quotaExceeded, outOfCredits, MAX_TOKENS_PER_TURN, isByok, byokKeyRequired,
} from '../_shared/entitlements.ts'
import {
  normaliseTasks, pickCandidates, coverageToPrompt,
  normaliseFolderSuggestion, foldersToPrompt, NO_FOLDER,
  MAX_SUGGESTIONS_PER_SCAN,
  type CoverageRow, type ProposedTask,
  type FolderSuggestion, type FolderRow, type SectionRow,
} from '../_shared/proposals.ts'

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

/**
 * How long a suggestion stays interesting.
 *
 * Advice about four overdue tasks means nothing a month later, and an inbox
 * that only ever grows is one nobody opens. Fourteen days.
 */
const SUGGESTION_TTL_DAYS = 14

/**
 * How long a dismissal is respected.
 *
 * Dismissing is a person saying "not this". Raising it again the next morning
 * teaches them the inbox does not listen, so the same subject is left alone
 * for a month whatever the scan finds.
 */
const DISMISSAL_QUIET_DAYS = 30

// ── The one tool ──────────────────────────────────────────────────────────────
//
// Tool calling rather than "reply with JSON". Asking for JSON in prose gets
// JSON most of the time and a code fence, an apology or a trailing comma the
// rest of it — `useGoals.generateMilestones` does exactly that today and
// throws on any answer that is not bare JSON. A tool schema is enforced by the
// provider, so the failure mode becomes "no tool call", which is checkable.

const PROPOSE_TASKS = {
  name: 'propose_tasks',
  description:
    'Propose concrete, individually actionable tasks. Call this exactly once. ' +
    'Do not reply with prose; the proposal is the answer.',
  input_schema: {
    type: 'object',
    properties: {
      summary: {
        type: 'string',
        description: 'One short sentence on the approach taken. Shown above the list.',
      },
      // Folder, section and the reason sit on the PROPOSAL rather than on each
      // task. A milestone's tasks are one piece of work and belong in one
      // place; a folder field on every row would invite the model to scatter
      // eight tasks across six folders, and the person reviewing would have to
      // check each one. Filing an individual task somewhere else afterwards is
      // already a tick and a menu.
      folder: {
        type: 'string',
        description:
          'The folder these tasks belong in. Use the EXACT name of one of the ' +
          'folders listed, when one fits. Only invent a name when none of them ' +
          'does and this work is big enough to deserve its own folder; nothing ' +
          'is created without the person agreeing. Omit entirely if the tasks ' +
          'are one-offs that belong in no folder.',
      },
      section: {
        type: 'string',
        description:
          'Optional, and only alongside `folder`. The part of that folder ' +
          'these belong to — use one of the section names listed under it, or ' +
          'a new name when the folder has none that fit.',
      },
      folder_reason: {
        type: 'string',
        description:
          'One short sentence on why that folder, in plain language. Shown to ' +
          'the person beside the choice. Omit when no folder was chosen.',
      },
      tasks: {
        type: 'array',
        description: 'Between 2 and 8 tasks. Fewer good ones beat more vague ones.',
        items: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description:
                'The action, starting with a verb. Specific enough to know when it is done. ' +
                'Not "work on the report" — "draft the Q3 summary section".',
            },
            description: {
              type: 'string',
              description: 'Optional. Only when the title genuinely needs qualifying.',
            },
            priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
            due_date: {
              type: 'string',
              description: 'YYYY-MM-DD. Omit unless there is a real reason for that date.',
            },
            estimated_minutes: {
              type: 'number',
              description: 'Rough working time. Omit rather than guess wildly.',
            },
          },
          required: ['title'],
        },
      },
    },
    required: ['tasks'],
  },
}

const SHARED_RULES = `
You break work down. You are not writing a project plan or a motivational note.

Rules:
1. Every task starts with a verb and names something a person can sit down and
   do. "Research venues" is a task. "Venue" is not.
2. Between two and eight. If the work genuinely needs more, propose the first
   few steps and say so in the summary — a list of twenty is not read.
3. Do not restate the goal or the milestone as a task. They asked how to get
   there, not for it back.
4. Only set a due date when something real drives it. An invented deadline on
   every task makes all of them meaningless.
5. No task about "planning the tasks", no "review progress" filler, nothing
   that exists only to pad the list.
6. Plain language. No corporate verbs, no "leverage", no "streamline".

Filing:
7. Pick the folder these belong in and say why in one sentence. Prefer a
   folder they already have — reuse "Kitchen remodel" rather than proposing
   "Kitchen renovation" beside it. Copy the name exactly as it is written.
8. A folder is one finite piece of work with an end. It is not a part of
   their life: "Health" is a life area, not a folder, and work that is just
   ongoing admin belongs in no folder at all. Leave the folder out rather
   than reaching for the nearest one.
9. Only name a folder they do not have when nothing on the list fits and this
   is a real project. Say so in the reason, because they will be agreeing to
   a new folder as well as to the tasks.
`.trim()

// ── One model call ────────────────────────────────────────────────────────────

interface BillableUsage {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
}

interface CallResult {
  summary: string
  tasks: ProposedTask[]
  /** Where the model thinks these go. Resolved against real rows, never created. */
  folder: FolderSuggestion
  /** The model that actually produced this, which may not be chain[0]. */
  model: string
  usage: BillableUsage
  /** Set when the call threw. The usage above is still owed. */
  failed?: unknown
}

/**
 * Ask for a proposal, insisting on the tool.
 *
 * Returns tasks that are already normalised: everything downstream can treat
 * them as clean, because the one place that should know a model might answer
 * "priority: moderate" is the boundary where it said it.
 */
async function proposeTasks(
  admin: ReturnType<typeof serviceClient>,
  chain: Awaited<ReturnType<typeof modelChainForSurface>>,
  system: string,
  userText: string,
  maxTokens: number,
  folders: FolderRow[] = [],
  sections: SectionRow[] = [],
): Promise<CallResult> {
  let model = chain[0].model

  // Tokens land here as they arrive, so a stream that dies halfway is still
  // billed — the provider charges for those input tokens either way.
  const sink = { usage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 } }

  let completion
  try {
    completion = await collectEvents(
      streamWithFallback(
        chain,
        { system, tools: [PROPOSE_TASKS], messages: [{ role: 'user', content: userText }], maxTokens },
        async ({ failed, error, next, modelGone }) => {
          if (modelGone) {
            await quarantineModel(admin, failed.model, `${failed.config.id}: ${(error as Error).message}`)
            const i = chain.indexOf(failed)
            if (i !== -1 && chain.length > 1) chain.splice(i, 1)
          }
          if (next) console.warn(`[wise-actions] falling back ${failed.model} -> ${next.model}`)
        },
        // onActive, not onFallback: onFallback names a candidate we are about
        // to TRY, and billing against that charges for a model that may
        // produce nothing.
        (active) => { model = active.model },
      ),
      sink,
    )
  } catch (err) {
    // Hand back what was spent before it failed so the caller can still
    // charge it. A request that fails all night is otherwise an invisible bill.
    return {
      summary: '', tasks: [], folder: NO_FOLDER,
      model, usage: usageForBilling(sink.usage), failed: err,
    }
  }

  const usage = usageForBilling(completion.usage)
  if (completion.usage.output > 0 && !chain[0]?.byok) await noteModelOk(admin, model)

  const call = completion.toolUses.find((t) => t.name === PROPOSE_TASKS.name)
  if (!call) {
    // The model answered in prose despite being told not to. A real outcome
    // rather than an exception — there is nothing to propose, and the tokens
    // are still charged because they were still spent.
    console.warn('[wise-actions] model returned no tool call')
    return { summary: '', tasks: [], folder: NO_FOLDER, model, usage }
  }

  const input = (call.input ?? {}) as Record<string, unknown>
  return {
    summary: typeof input.summary === 'string' ? input.summary.trim() : '',
    tasks: normaliseTasks(input.tasks),
    // Resolved against the rows that went into the prompt, not looked up
    // again: the model was handed this exact list, and a second query could
    // disagree with what it was shown.
    folder: normaliseFolderSuggestion(input, folders, sections),
    model,
    usage,
  }
}

/**
 * The folders and sections this person has, or empty lists.
 *
 * Read through the CALLER's client, so row-level security decides what comes
 * back. A failure is not fatal and is not reported: a database that has not
 * run the projects migration should still be able to break a goal down. The
 * prompt then says nothing about folders, the model has nothing to echo, and
 * the proposal arrives unfiled — which is exactly what happened before any of
 * this existed.
 */
// deno-lint-ignore no-explicit-any
async function loadFolders(
  supabaseClient: any,
): Promise<{ folders: FolderRow[]; sections: SectionRow[] }> {
  const { data: projects, error } = await supabaseClient
    .from('projects')
    .select('id, name, description, life_areas(name)')
    .eq('status', 'active')
    .order('sort_order', { ascending: true })
    .limit(60)

  if (error || !projects?.length) {
    if (error) console.warn('[wise-actions] folders unavailable:', error.message)
    return { folders: [], sections: [] }
  }

  const folders: FolderRow[] = projects.map((p: Record<string, unknown>) => ({
    id: p.id as string,
    name: p.name as string,
    description: (p.description as string | null) ?? null,
    life_area: ((p.life_areas as { name?: string } | null)?.name) ?? null,
  }))

  const { data: rows } = await supabaseClient
    .from('task_sections')
    .select('id, name, project_id')
    .order('sort_order', { ascending: true })
    .limit(300)

  const sections: SectionRow[] = ((rows ?? []) as Array<Record<string, unknown>>).map((s) => ({
    id: s.id as string,
    name: s.name as string,
    project_id: s.project_id as string,
  }))

  return { folders, sections }
}

// ── Handler ───────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader) return json({ error: 'missing_authorization' }, 401)

    // The caller's own client. Every read below goes through it rather than
    // the service key, so row-level security still decides what this user can
    // see — a function that reads with the service role is one typo away from
    // proposing tasks based on somebody else's goals.
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } },
    )

    const { data: { user }, error: userErr } = await supabase.auth.getUser()
    if (userErr || !user) return json({ error: 'unauthorized' }, 401)

    const body = await req.json().catch(() => ({}))
    // 'instruction' was a third mode here: free text from the header bar,
    // answered with a list of proposed tasks. It is gone. The header bar now
    // talks to the `chat` function like everything else, which can answer a
    // question, create a goal or an event, remember the sentence before, and
    // meters what it spends — none of which this mode could do.
    //
    // A `mode: 'instruction'` from an old cached bundle falls through to the
    // unknown_mode branch and gets a 400 rather than silently doing something
    // else.
    const mode: string = body.mode ?? 'breakdown'

    // ── Billing, in the order chat does it ───────────────────────────────────
    const admin = serviceClient()
    const accountId = await accountIdForUser(admin, user.id)
    if (!accountId) {
      // Every user gets an account at signup. No account means the signup
      // trigger did not run — refuse rather than serve an unmetered request.
      console.error('[wise-actions] no account for user', user.id)
      return json({ error: 'no_account' }, 403)
    }

    const entitlement = await getEntitlement(admin, accountId)

    if (entitlement.limits?.metered === true) {
      const credit = await checkCredit(admin, accountId)
      if (!credit.allowed) return outOfCredits(credit, corsHeaders)
    } else {
      // Counted against the same allowance as chat. A WISE action is an
      // assistant turn — it costs the same tokens and does the same work, and
      // giving it a separate free allowance would be a way round the limit.
      const quota = await checkQuota(admin, accountId, 'chat_messages', 'chat_messages_per_month')
      if (!quota.allowed) return quotaExceeded(quota, 'WISE actions', corsHeaders)
    }

    // 'chat' is the surface deliberately: model_for_surface only knows 'chat'
    // and 'agent', and this is chat-shaped work. Adding a third surface would
    // mean a new billing_settings column and an admin control for a choice
    // nobody would make differently.
    const own = isByok(entitlement) ? await byokChain(admin, accountId, 'chat') : null
    if (own && own.chain.length === 0) return byokKeyRequired(own.problem, corsHeaders)
    const chain = own
      ? own.chain
      : await modelChainForSurface(admin, 'chat', modelFor(entitlement), {
        requireTools: true,
      })
    if (chain.length === 0) {
      console.error('[wise-actions] no usable model: registry empty and ANTHROPIC_API_KEY unset')
      return json({ error: 'no_model_configured' }, 503)
    }

    const maxTokens = MAX_TOKENS_PER_TURN[entitlement.plan] ?? MAX_TOKENS_PER_TURN.free

    // Counted up front. Someone who closes the tab mid-call still cost us the
    // call, so this is charged on attempt rather than on success.
    await recordUsage(admin, accountId, 'chat_messages', 1)

    const today = new Date().toISOString().slice(0, 10)
    let payload: Record<string, unknown>
    let usedModel = chain[0].model

    // Tokens per model, because one request can span more than one when a
    // candidate fails over partway. A single counter would bill the whole
    // request at whichever model happened to answer last — same field, wrong
    // sign, invisible on any one invoice.
    const billed = new Map<string, BillableUsage>()
    const bill = (r: CallResult) => {
      usedModel = r.model
      const prev = billed.get(r.model)
      if (!prev) { billed.set(r.model, { ...r.usage }); return }
      prev.input_tokens += r.usage.input_tokens
      prev.output_tokens += r.usage.output_tokens
      prev.cache_creation_input_tokens += r.usage.cache_creation_input_tokens
      prev.cache_read_input_tokens += r.usage.cache_read_input_tokens
    }

    // Charging happens on every exit path, including a thrown one — the
    // tokens were spent whether or not the caller got an answer.
    const settle = async () => {
      for (const [m, usage] of billed) {
        if (!usage.input_tokens && !usage.output_tokens) continue
        await recordTokens(admin, accountId, 'chat', usage)
        if (!own) await chargeUsage(admin, accountId, m, usage, 'wise_actions')
      }
    }

    // ── breakdown ────────────────────────────────────────────────────────────
    if (mode === 'breakdown') {
      const { goalId, milestoneId } = body
      if (!goalId && !milestoneId) return json({ error: 'goal_or_milestone_required' }, 400)

      // Read through the caller's client: if it is not theirs, it is not here.
      let goal: Record<string, unknown> | null = null
      let milestone: Record<string, unknown> | null = null

      if (milestoneId) {
        const { data } = await supabase
          .from('goal_milestones')
          .select('id, title, goal_id, goals(id, title, description, target_date)')
          .eq('id', milestoneId)
          .maybeSingle()
        if (!data) return json({ error: 'milestone_not_found' }, 404)
        milestone = data
        goal = (data as Record<string, unknown>).goals as Record<string, unknown>
      } else {
        const { data } = await supabase
          .from('goals')
          .select('id, title, description, target_date')
          .eq('id', goalId)
          .maybeSingle()
        if (!data) return json({ error: 'goal_not_found' }, 404)
        goal = data
      }

      // What is already there, so the proposal does not repeat it. This is the
      // difference between a useful breakdown and eight duplicates of work the
      // person has already written down.
      const { data: existing } = await supabase
        .from('tasks')
        .select('title')
        .eq(milestoneId ? 'milestone_id' : 'goal_id', milestoneId ?? goalId)
        .neq('status', 'cancelled')
        .limit(50)

      const { folders, sections } = await loadFolders(supabase)

      const lines = [
        `Today is ${today}.`,
        foldersToPrompt(folders, sections),
        `GOAL: ${goal?.title ?? '(untitled)'}`,
        goal?.description ? `Goal notes: ${goal.description}` : '',
        goal?.target_date ? `Goal target date: ${goal.target_date}` : '',
        milestone ? `MILESTONE to break down: ${milestone.title}` : '',
        existing?.length
          ? `Already on the list, do NOT propose these again:\n${existing.map((t) => `- ${t.title}`).join('\n')}`
          : '',
        '',
        milestone
          ? 'Propose the tasks that would complete that milestone.'
          : 'Propose the tasks that would move this goal forward now.',
      ].filter(Boolean)

      const result = await proposeTasks(
        admin, chain, SHARED_RULES, lines.join('\n'), maxTokens, folders, sections,
      )
      bill(result)
      if (result.failed) { await settle(); throw result.failed }

      payload = {
        proposal: {
          goal_id: goal?.id ?? goalId ?? null,
          milestone_id: milestoneId ?? null,
          title: milestone
            ? `Tasks for “${milestone.title}”`
            : `Tasks for “${goal?.title ?? 'this goal'}”`,
          summary: result.summary,
          tasks: result.tasks,
          // A suggestion, not a decision. The sheet shows it, the person
          // changes it or leaves it, and the folder is created — if it is new
          // at all — only when they press Add.
          folder: result.folder,
        },
      }

    // ── suggest ──────────────────────────────────────────────────────────────
    } else if (mode === 'suggest') {
      const { data: coverage } = await supabase.rpc('goal_task_coverage')
      const rows = (coverage ?? []) as CoverageRow[]

      // What must not be raised: anything already waiting, and anything
      // dismissed recently. Both come from the same table, so one query.
      const quietSince = new Date(Date.now() - DISMISSAL_QUIET_DAYS * 864e5).toISOString()
      const { data: recent } = await supabase
        .from('wise_suggestions')
        .select('dedupe_key, status, resolved_at')
        .or(`status.eq.pending,resolved_at.gte.${quietSince}`)
        .limit(500)

      const suppressed = new Set<string>((recent ?? []).map((r) => r.dedupe_key as string))
      const candidates = pickCandidates(rows, suppressed, MAX_SUGGESTIONS_PER_SCAN)

      if (candidates.length === 0) {
        // Nothing to say. No model call, so nothing to charge beyond the turn
        // already recorded — a quiet scan should be close to free.
        return json({ suggestions: [], scanned: rows.length })
      }

      const context = coverageToPrompt(rows, today)
      // Loaded once for the whole scan rather than per candidate: the folder
      // list does not change between two calls in the same request.
      const { folders, sections } = await loadFolders(supabase)
      const folderContext = foldersToPrompt(folders, sections)
      const created: unknown[] = []

      for (const c of candidates) {
        const subject = c.milestone_title
          ? `the milestone “${c.milestone_title}” of the goal “${c.goal_title}”`
          : `the goal “${c.goal_title}”`

        const result = await proposeTasks(
          admin,
          chain,
          SHARED_RULES,
          [
            context,
            folderContext,
            `Nothing is scheduled against ${subject}. Propose the tasks that would start it.`,
          ].filter(Boolean).join('\n\n'),
          maxTokens,
          folders,
          sections,
        )
        bill(result)

        // One bad candidate does not abandon the scan — the others may still
        // produce something useful, and the tokens are accounted for either way.
        if (result.failed || result.tasks.length === 0) continue

        // The service client writes it: wise_suggestions grants SELECT and
        // UPDATE to the user but not INSERT, precisely so a browser cannot
        // mint a proposal and hand it back to be applied.
        const { data: row } = await admin
          .from('wise_suggestions')
          .insert({
            user_id: user.id,
            account_id: accountId,
            kind: c.kind,
            title: c.milestone_title
              ? `“${c.milestone_title}” has no tasks yet`
              : `“${c.goal_title}” has nothing scheduled`,
            rationale: result.summary || null,
            // The folder travels with the proposal. A suggestion can sit in
            // the inbox for a fortnight, so the sheet re-checks the ids
            // against what exists before it preselects anything — see
            // lib/proposalFolder.js.
            payload: { tasks: result.tasks, folder: result.folder },
            goal_id: c.goal_id,
            milestone_id: c.milestone_id,
            dedupe_key: c.dedupe_key,
            expires_at: new Date(Date.now() + SUGGESTION_TTL_DAYS * 864e5).toISOString(),
          })
          // Two scans racing would both pass the suppressed check and both
          // insert. The partial unique index stops the second; ignoring the
          // conflict is right, because the first one said the same thing.
          .select()
          .maybeSingle()

        if (row) created.push(row)
      }

      payload = { suggestions: created, scanned: rows.length }

    } else {
      return json({ error: `unknown_mode: ${mode}` }, 400)
    }

    await settle()
    return json({ ...payload, model: usedModel })

  } catch (err) {
    console.error('[wise-actions] unhandled', err)
    return json({ error: 'internal_error', detail: String(err instanceof Error ? err.message : err) }, 500)
  }
})
