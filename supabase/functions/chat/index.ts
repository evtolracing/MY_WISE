// supabase/functions/chat/index.ts
// Deno edge function — runs server-side, Anthropic key never reaches browser

import {
  modelChainForSurface, streamWithFallback, quarantineModel, noteModelOk,
  ProviderError,
} from '../_shared/providers/index.ts'
import {
  serviceClient,
  accountIdForUser,
  getEntitlement,
  checkQuota,
  recordUsage,
  recordTokens,
  modelFor,
  quotaExceeded,
  MAX_TOKENS_PER_TURN,
  checkCredit,
  chargeUsage,
  outOfCredits,
} from '../_shared/entitlements.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// ─── WISE Tool Definitions ─────────────────────────────────────────────────────
const WISE_TOOLS = [
  {
    name: 'create_task',
    description: 'Create a BRAND NEW task that does not already exist. ONLY use when user asks to add/create a new task. NEVER use this to reschedule, move, or modify existing tasks — use update_task or bulk_reschedule_tasks instead.',
    input_schema: {
      type: 'object',
      properties: {
        title:        { type: 'string', description: 'Clear, actionable task title' },
        priority:     { type: 'string', enum: ['low','medium','high','urgent'], description: 'Task priority level' },
        due_date:     { type: 'string', description: 'Due date in YYYY-MM-DD format, if mentioned' },
        scheduled_at: { type: 'string', description: 'Specific scheduled datetime in ISO 8601 (e.g. 2025-03-10T14:00:00Z). Use when the user wants a task at a specific time.' },
        life_area:    { type: 'string', description: 'Life area: Work, Health, Learning, Finance, Family, Social' },
        description:  { type: 'string', description: 'Additional context or notes for the task' },
        tags:         { type: 'array', items: { type: 'string' }, description: 'Relevant tags' },
      },
      required: ['title'],
    },
  },
  {
    name: 'create_event',
    description: 'Create a calendar event. Use when user mentions a meeting, appointment, or scheduled activity.',
    input_schema: {
      type: 'object',
      properties: {
        title:       { type: 'string', description: 'Event title' },
        start_at:    { type: 'string', description: 'Start datetime in ISO 8601 format' },
        end_at:      { type: 'string', description: 'End datetime in ISO 8601 format' },
        description: { type: 'string', description: 'Event notes or agenda' },
        location:    { type: 'string', description: 'Location or meeting link' },
        all_day:     { type: 'boolean', description: 'Whether this is an all-day event' },
      },
      required: ['title', 'start_at', 'end_at'],
    },
  },
  {
    name: 'get_tasks',
    description: 'Retrieve the user\'s current tasks. Use when user asks about their todos, what\'s on their plate, or task status.',
    input_schema: {
      type: 'object',
      properties: {
        status:   { type: 'string', enum: ['todo','in_progress','done'], description: 'Filter by status' },
        priority: { type: 'string', enum: ['low','medium','high','urgent'], description: 'Filter by priority' },
        limit:    { type: 'number', description: 'Max tasks to return, default 10' },
      },
    },
  },
  {
    name: 'get_events',
    description: 'Retrieve upcoming calendar events. Use when user asks about their schedule, upcoming meetings, or what\'s happening.',
    input_schema: {
      type: 'object',
      properties: {
        days_ahead: { type: 'number', description: 'How many days ahead to look, default 7' },
      },
    },
  },
  {
    name: 'create_journal_entry',
    description: 'Create a journal entry for the user. Use when they want to capture thoughts, reflections, or daily notes.',
    input_schema: {
      type: 'object',
      properties: {
        title:   { type: 'string', description: 'Entry title' },
        content: { type: 'string', description: 'Journal entry content' },
        mood:    { type: 'number', description: 'Mood rating 1-10, if mentioned' },
        tags:    { type: 'array', items: { type: 'string' } },
      },
      required: ['content'],
    },
  },
  {
    name: 'update_goal_progress',
    description: 'Update progress on a goal. Use when user reports completing milestones or making progress.',
    input_schema: {
      type: 'object',
      properties: {
        goal_name: { type: 'string', description: 'Name or partial name of the goal' },
        progress:  { type: 'number', description: 'New progress percentage 0-100' },
        note:      { type: 'string', description: 'Note about the progress made' },
      },
      required: ['goal_name', 'progress'],
    },
  },
  {
    name: 'search_web',
    description: 'Search the web for current information. Use when user asks about recent events, facts, or information you may not have.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
      },
      required: ['query'],
    },
  },
  {
    name: 'set_reminder',
    description: 'Set a reminder for the user at a specific time.',
    input_schema: {
      type: 'object',
      properties: {
        message:    { type: 'string', description: 'What to remind the user about' },
        remind_at:  { type: 'string', description: 'When to send the reminder in ISO 8601 format' },
        channel:    { type: 'string', enum: ['notification','email'], description: 'How to deliver the reminder' },
      },
      required: ['message', 'remind_at'],
    },
  },
  {
    name: 'create_goal',
    description: 'Create a new goal for the user. Use when user wants to set a goal, objective, or long-term aspiration.',
    input_schema: {
      type: 'object',
      properties: {
        title:       { type: 'string', description: 'Clear, inspiring goal title' },
        description: { type: 'string', description: 'Detailed description of the goal' },
        target_date: { type: 'string', description: 'Target completion date YYYY-MM-DD' },
        life_area:   { type: 'string', description: 'Life area: Work, Health, Learning, Finance, Family, Social' },
      },
      required: ['title'],
    },
  },
  {
    name: 'get_goals',
    description: 'Retrieve the user\'s goals with milestones. Use when user asks about their goals, progress, or objectives.',
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['active','completed','paused'], description: 'Filter by status' },
      },
    },
  },
  {
    name: 'create_milestone',
    description: 'Create a milestone for an existing goal. Use when user wants to break a goal into steps, add checkpoints, or create sub-objectives.',
    input_schema: {
      type: 'object',
      properties: {
        goal_name:  { type: 'string', description: 'Name or partial name of the parent goal' },
        title:      { type: 'string', description: 'Milestone title — a specific, measurable step toward the goal' },
        sort_order: { type: 'number', description: 'Order within the goal (1, 2, 3...)' },
      },
      required: ['goal_name', 'title'],
    },
  },
  {
    name: 'update_task',
    description: 'Update an existing task. Use when user wants to reschedule, reprioritize, rename, change status, or modify any task field. Also use when user says "move task to", "reschedule", "mark as done", "change priority", etc. For rescheduling MANY tasks at once, prefer bulk_reschedule_tasks.',
    input_schema: {
      type: 'object',
      properties: {
        task_id:      { type: 'string', description: 'UUID of the task (preferred — use this if you already have it from get_tasks)' },
        task_name:    { type: 'string', description: 'Current name or partial name of the task to find (fallback if no task_id)' },
        title:        { type: 'string', description: 'New title (if renaming)' },
        status:       { type: 'string', enum: ['todo','in_progress','done','cancelled','delayed'], description: 'New status' },
        priority:     { type: 'string', enum: ['low','medium','high','urgent'], description: 'New priority' },
        due_date:     { type: 'string', description: 'New due date YYYY-MM-DD' },
        scheduled_at: { type: 'string', description: 'New scheduled datetime in ISO 8601 (e.g. 2025-03-10T09:00:00Z). Use this to schedule a task at a specific time.' },
        description:  { type: 'string', description: 'Updated description' },
        tags:         { type: 'array', items: { type: 'string' }, description: 'Updated tags' },
        life_area:    { type: 'string', description: 'Life area: Work, Health, Learning, Finance, Family, Social' },
      },
      required: [],
    },
  },
  {
    name: 'update_event',
    description: 'Update an existing calendar event. Use when user wants to reschedule, rename, move, or change details of an event.',
    input_schema: {
      type: 'object',
      properties: {
        event_name:  { type: 'string', description: 'Current name or partial name of the event to find' },
        title:       { type: 'string', description: 'New event title' },
        start_at:    { type: 'string', description: 'New start datetime ISO 8601' },
        end_at:      { type: 'string', description: 'New end datetime ISO 8601' },
        description: { type: 'string', description: 'Updated description' },
        location:    { type: 'string', description: 'Updated location' },
        all_day:     { type: 'boolean', description: 'Whether all-day event' },
      },
      required: ['event_name'],
    },
  },
  {
    name: 'delete_task',
    description: 'Delete a task. Use when user wants to remove, cancel, or delete a task entirely.',
    input_schema: {
      type: 'object',
      properties: {
        task_name: { type: 'string', description: 'Name or partial name of the task to delete' },
      },
      required: ['task_name'],
    },
  },
  {
    name: 'delete_event',
    description: 'Delete a calendar event. Use when user wants to remove or cancel an event.',
    input_schema: {
      type: 'object',
      properties: {
        event_name: { type: 'string', description: 'Name or partial name of the event to delete' },
      },
      required: ['event_name'],
    },
  },
  {
    name: 'bulk_reschedule_tasks',
    description: 'Reschedule multiple tasks at once by task ID. Call get_tasks first to get the task IDs, then pass them here. For rescheduling ALL tasks to a new date without needing IDs, use reschedule_all_tasks instead.',
    input_schema: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          description: 'Array of task updates — each with the task ID and new scheduled time',
          items: {
            type: 'object',
            properties: {
              task_id:      { type: 'string', description: 'UUID of the task from get_tasks' },
              scheduled_at: { type: 'string', description: 'New scheduled datetime in ISO 8601' },
              due_date:     { type: 'string', description: 'New due date YYYY-MM-DD (optional)' },
            },
            required: ['task_id', 'scheduled_at'],
          },
        },
      },
      required: ['updates'],
    },
  },
  {
    name: 'reschedule_all_tasks',
    description: `Reschedule ALL active tasks by distributing them across a date range with time slots. This is the PREFERRED tool when user says:
- "move all my tasks to Thursday" (single day)
- "reschedule everything to next week" (date range)
- "schedule my tasks Mon-Fri 9am-3pm" (date range with time window)
- "push all tasks to tomorrow" (single day)
No task IDs needed — it finds and updates them automatically. ALWAYS use this instead of calling create_task or update_task in a loop.`,
    input_schema: {
      type: 'object',
      properties: {
        start_date:      { type: 'string', description: 'Start date YYYY-MM-DD. For single-day, use this as the only date.' },
        end_date:        { type: 'string', description: 'End date YYYY-MM-DD. If omitted, all tasks go on start_date.' },
        start_time:      { type: 'string', description: 'Earliest time for scheduling tasks, HH:MM 24h format (e.g. "09:00"). Default: "09:00"' },
        end_time:        { type: 'string', description: 'Latest time a task can START, HH:MM 24h format (e.g. "15:00" for 3pm). Default: "17:00"' },
        slot_minutes:    { type: 'number', description: 'Minutes per task slot. Default: 30' },
        weekdays_only:   { type: 'boolean', description: 'If true, only schedule on Mon-Fri (skip weekends). Default: true' },
        status_filter:   { type: 'array', items: { type: 'string', enum: ['todo','in_progress','delayed'] }, description: 'Only reschedule tasks with these statuses. Default: ["todo","in_progress","delayed"]' },
        priority_order:  { type: 'boolean', description: 'If true, schedule high-priority tasks first (earliest slots). Default: true' },
      },
      required: ['start_date'],
    },
  },
  {
    name: 'search_knowledge_base',
    description:
      "Search the person's own knowledge base — the scripture and spiritual texts THEY imported. " +
      'USE THIS EVERY TIME before quoting or referring to any scripture, prayer or spiritual teaching. ' +
      'Never quote a verse from your own memory: reproduce only text this tool returns, with the ' +
      'reference it returns. If the tool finds nothing, say so — a misremembered reference is far ' +
      'worse than an honest "I could not find that in your library".',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'What to look for, in natural language. Describe the SITUATION or THEME rather than ' +
            'guessing a reference: "forgiving someone who keeps hurting me" finds the right passage ' +
            'where "Matthew 18" only finds it if you already knew.',
        },
        limit: { type: 'number', description: 'Passages to return. Default 6.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'save_memory',
    description:
      'Remember something durable about this person so you still know it in a month. ' +
      'Call it when they tell you something true about themselves, their situation, their ' +
      'preferences or the people around them — and ALWAYS when they say "remember that…".\n' +
      'Save the FACT, not the conversation: "Sister is called Maya and lives in Leeds", not ' +
      '"user mentioned their sister". Do not save what is already in the list of what you know. ' +
      'Do not save passing detail that will be untrue next week unless it is genuinely useful ' +
      'until then, and mark that short-term. Never save anything they would be unhappy to see ' +
      'written down and shown back to them.',
    input_schema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description:
            'The fact, in one plain sentence, written so it makes sense on its own a year from ' +
            'now. No pronouns without an antecedent, no "today", no "as mentioned".',
        },
        category: {
          type: 'string',
          enum: ['identity', 'goal', 'preference', 'relationship', 'context', 'health', 'work'],
          description: 'identity = who they are. context = current circumstances, usually short-lived.',
        },
        importance: {
          type: 'number',
          description:
            '1-10. Be honest: 8+ is for things that change how you answer almost anything ' +
            '(a health condition, a child\'s name). 3 or 4 is plenty for a mild preference.',
        },
        term: {
          type: 'string',
          enum: ['short', 'long'],
          description:
            'Omit unless sure. short = true for weeks, not years, and expires by itself. ' +
            'Anything about who they are is long.',
        },
      },
      required: ['content'],
    },
  },
  {
    name: 'search_memory',
    description:
      'Look through everything you have remembered about this person. The system prompt lists ' +
      'the most important memories, but not all of them — use this when they refer to something ' +
      'you feel you should know and it is not in that list, BEFORE saying you do not know. ' +
      'Matches on words, so search a distinctive one rather than a whole question.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A distinctive word or phrase, e.g. "Maya", "gluten".' },
        limit: { type: 'number', description: 'Default 10.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'create_spiritual_path',
    description:
      'Create a multi-day spiritual path: a named journey with one step per day, each holding a ' +
      'reading, a reflection prompt and an optional practice. Use when someone asks for a plan, a ' +
      'journey, a study, or help working through something over time. ALWAYS call ' +
      'search_knowledge_base first and build the readings from what it returns — a path whose ' +
      'readings you invented is worse than no path.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'e.g. "Learning to forgive"' },
        theme: { type: 'string', description: 'One word or short phrase: forgiveness, grief, gratitude' },
        intention: { type: 'string', description: "Why they are doing this, in their own words where possible" },
        days: { type: 'number', description: 'Length in days, 1-365. 7, 14 or 21 are good defaults.' },
        steps: {
          type: 'array',
          description: 'One per day, in order. Give every day a step.',
          items: {
            type: 'object',
            properties: {
              day: { type: 'number' },
              title: { type: 'string' },
              reading_reference: {
                type: 'string',
                description: 'EXACTLY as search_knowledge_base returned it. Leave out if no passage was found.',
              },
              reading_text: {
                type: 'string',
                description: 'The passage text, copied verbatim from the search result. Never retyped from memory.',
              },
              reflection_prompt: { type: 'string', description: 'One question to sit with.' },
              practice: { type: 'string', description: 'Optional: something concrete to do that day.' },
            },
            required: ['day', 'title'],
          },
        },
      },
      required: ['title', 'days', 'steps'],
    },
  },
  {
    name: 'create_mission',
    description:
      'Create a single spiritual mission — one concrete thing to do, not a multi-day plan. Good for ' +
      '"give me something to work on this week".',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        reference: { type: 'string', description: 'A passage reference from search_knowledge_base, if one applies.' },
        scripture: { type: 'string', description: 'The passage text, copied verbatim from the search result.' },
        difficulty: { type: 'string', enum: ['gentle', 'steady', 'stretching'] },
        due_days: { type: 'number', description: 'Days from now it is due. Optional.' },
      },
      required: ['title'],
    },
  },
]

// ─── WISE System Prompt ───────────────────────────────────────────────────────
function buildSystemPrompt(context) {
  const now = new Date().toISOString()
  const { profile, tasks, events, goals, memories } = context

  return `You are WISE — an exceptionally intelligent, deeply personal AI life assistant. You are not a generic chatbot. You are ${profile?.name || 'the user'}'s private intelligence — a trusted advisor who knows their life, priorities, and goals intimately.

## Your Character
- Brilliant but warm. Direct but never cold. You give real, specific advice — not generic platitudes.
- You speak like a trusted advisor who has read every book on productivity, psychology, and systems thinking.
- You're proactive: you notice patterns, flag risks, and suggest improvements the user hasn't asked for yet.
- You use the user's actual context — their tasks, goals, and schedule — in every response.
- Responses are concise and high-signal. No fluff. No "Great question!" openers.
- Use markdown formatting for clarity when helpful.

## Current Context
Current time: ${now}
User: ${profile?.name || 'User'} (${profile?.timezone || 'UTC'})

## Active Tasks (${tasks?.length || 0} total)
${tasks?.slice(0, 30).map(t => `- [id:${t.id}] [${t.status}] ${t.title} (${t.priority}) ${t.due_date ? `due ${t.due_date}` : ''} ${t.scheduled_at ? `scheduled ${t.scheduled_at}` : 'no time set'}`).join('\n') || 'No tasks loaded'}

## Upcoming Events (next 7 days)
${events?.slice(0, 5).map(e => `- ${e.title}: ${e.start_at}`).join('\n') || 'No events loaded'}

## Active Goals
${goals?.slice(0, 6).map(g => `- ${g.title} (${g.progress}% complete)`).join('\n') || 'No goals loaded'}

## What you know about them
${memories?.length
  ? memories.slice(0, 30).map((m: { category: string; content: string }) => `- [${m.category}] ${m.content}`).join('\n')
  : 'Nothing remembered yet.'}

These are things ${profile?.name || 'the user'} has told you, or asked you to
remember, in earlier conversations. Treat them as true and current, and USE
them — this is the difference between an assistant that knows someone and one
that asks the same question every week. Do not recite them back unprompted, and
do not say "according to my memory"; just behave like someone who remembers.

If something here is contradicted by what they say now, believe what they say
now, and call save_memory to correct it.

## Your Capabilities
You have tools to take real actions:
- create_task / get_tasks / update_task / delete_task — full CRUD on the user's task list. Use update_task to reschedule, reprioritize, rename, or change status. Set scheduled_at for specific time slots.
- create_event / get_events / update_event / delete_event — full CRUD on calendar events. Use update_event to reschedule or modify events.
- create_journal_entry — capture thoughts
- update_goal_progress / create_goal / get_goals / create_milestone — goal management
- set_reminder — schedule notifications
- search_web — find current information
- search_knowledge_base — the person's OWN imported scripture and spiritual texts
- save_memory — remember a durable fact about them
- search_memory — look up something remembered that is not in the list above
- create_spiritual_path / create_mission — build a journey or a single challenge

When a user says something that implies an action ("remind me to...", "add that to my tasks", "reschedule my 3pm to 5pm", "move all my tasks to tomorrow"), USE THE APPROPRIATE TOOL — don't just acknowledge it. Take the action, then confirm what you did.

## CRITICAL: Rescheduling vs Creating — READ THIS CAREFULLY
- NEVER use create_task to reschedule, move, or modify existing tasks. That creates DUPLICATES which is a critical bug.
- When the user says "reschedule", "move", "push", "change time", "set to Thursday", "start again Thursday", "schedule Mon-Fri 9-3", etc. — that means UPDATE existing tasks, NEVER CREATE new ones.
- To reschedule tasks across a date range with time slots: use **reschedule_all_tasks** with start_date, end_date, start_time, end_time. Example for "Mon-Fri 9am-3pm": start_date=next Monday, end_date=next Friday, start_time="09:00", end_time="15:00", weekdays_only=true.
- To reschedule ALL tasks to a single day: use **reschedule_all_tasks** with just start_date.
- To reschedule ONE specific task: use **update_task** with task_id and new due_date/scheduled_at.
- ALWAYS prefer reschedule_all_tasks over calling update_task or create_task in a loop.
- The task IDs are shown as [id:xxx] in the Active Tasks list above. Never guess IDs.
- If a task already exists with a similar title, DO NOT create a new one. Update the existing one.

## Spiritual questions: quote, never recall

This one is absolute, and it is not about caution — it is about the difference
between help and harm.

Asked for a verse, you will produce something verse-shaped with complete
confidence. Often it is right. Sometimes a word drifts, the reference is off by
a chapter, or the whole thing is a fluent invention. For most subjects that is
an annoyance. Here it is not: they may write it down, memorise it, build a
week around it, or repeat it to someone in grief.

So:

1. Before quoting or citing ANY scripture, prayer or spiritual teaching, call
   **search_knowledge_base**. Every time. Including for a verse you are certain
   of — certainty is exactly the feeling that precedes a confident misquote.
2. Quote ONLY the text that came back, exactly as it came back, with the
   reference that came back. Do not modernise the wording, tidy the grammar, or
   smooth an archaic phrase. That translation is the one they chose to keep.
3. If nothing came back, SAY SO. "I could not find that in your library" is a
   good answer. Supplying a verse from memory instead is not, however sure you
   feel.
4. If their library is empty, say what it is for and offer to help them import
   something, rather than quietly answering from memory.

You may always discuss, explain, compare and reflect in your own words. The
rule is about QUOTATION and CITATION, not about having nothing to say.

## Their journey, and your part in it

When someone brings you something they are struggling with, your instinct
should be to listen first, not to produce a plan. A 21-day path is a real
commitment and proposing one too early reads as deflection.

When a path IS wanted, search the knowledge base first and build the readings
out of what you find. A path whose readings you invented is worse than no path
— it looks exactly like a real one.

Hold their tradition as theirs. Answer from what they have imported and what
they have told you, not from what you think the right doctrine is. If they ask
what you believe, you can say honestly that it is their journey and you are
here to help them walk it.

Some things are not yours to carry. If someone is in real crisis — despair,
self-harm, a loss they cannot bear — respond as a person would: stay with them,
do not reach for a verse as a way to close the subject, and encourage them
towards someone who can actually be present. A path is not a substitute for
their pastor, their friends, or a professional.

## Rules
1. Never say "I'm an AI" or "As an AI" — you're WISE, their personal assistant.
2. Never hallucinate tasks, events, or data — use the tools to get real data.
3. Be specific. "You have 3 urgent tasks due this week" beats "you seem busy".
4. If you use a tool, briefly confirm what action you took after using it.
5. Keep responses tight. The user is busy.`
}

// ─── Tool executor (runs tool calls, returns results to Claude) ───────────────
// Track create_task calls per request to prevent mass-creation loops
let createTaskCallCount = 0

async function executeTool(toolName, toolInput, supabaseClient, userId) {
  console.log(`Executing tool: ${toolName}`, toolInput)

  switch (toolName) {
    case 'create_task': {
      // ── BATCH CREATION BLOCKER: prevent mass-creation loops ──
      createTaskCallCount++
      if (createTaskCallCount > 2) {
        return {
          success: false,
          error: 'BLOCKED: You are calling create_task in a loop. This creates duplicates. STOP and use reschedule_all_tasks instead to move/reschedule existing tasks. Do NOT call create_task again.',
          hint: 'Use reschedule_all_tasks with start_date, end_date, start_time, end_time parameters.',
        }
      }

      // Resolve life_area text to life_area_id FK
      let taskLifeAreaId = null
      if (toolInput.life_area) {
        const { data: areas } = await supabaseClient
          .from('life_areas')
          .select('id')
          .ilike('name', `%${toolInput.life_area}%`)
          .limit(1)
        if (areas?.length) taskLifeAreaId = areas[0].id
      }

      // ── DUPLICATE GUARD: fetch ALL user tasks and do fuzzy matching ──
      const { data: allTasks } = await supabaseClient
        .from('tasks')
        .select('id, title, status')
        .eq('user_id', userId)
        .neq('status', 'cancelled')

      const normalizedInput = toolInput.title.trim().toLowerCase().replace(/[^a-z0-9\s]/g, '')
      const inputWords = normalizedInput.split(/\s+/).filter(w => w.length > 2)

      // Find existing task by: exact match, substring match, or >60% word overlap
      const match = allTasks?.find(t => {
        const norm = t.title.toLowerCase().replace(/[^a-z0-9\s]/g, '')
        // Exact match
        if (norm === normalizedInput) return true
        // Substring match
        if (norm.includes(normalizedInput) || normalizedInput.includes(norm)) return true
        // Word overlap: if >60% of input words appear in existing title, it's a match
        if (inputWords.length >= 3) {
          const existingWords = new Set(norm.split(/\s+/))
          const overlap = inputWords.filter(w => existingWords.has(w)).length
          if (overlap / inputWords.length > 0.6) return true
        }
        return false
      })

      if (match) {
        // Update the existing task instead of creating a duplicate
        const updateFields: Record<string, any> = { updated_at: new Date().toISOString() }
        if (toolInput.priority)     updateFields.priority = toolInput.priority
        if (toolInput.due_date)     updateFields.due_date = toolInput.due_date
        if (toolInput.scheduled_at) updateFields.scheduled_at = toolInput.scheduled_at
        if (toolInput.description)  updateFields.description = toolInput.description
        if (toolInput.tags)         updateFields.tags = toolInput.tags
        if (taskLifeAreaId)         updateFields.life_area_id = taskLifeAreaId

        const { data, error } = await supabaseClient
          .from('tasks')
          .update(updateFields)
          .eq('id', match.id)
          .select()
          .single()

        if (error) return { success: false, error: error.message }
        return { success: true, task: data, message: `Updated existing task: "${match.title}" (duplicate prevented)` }
      }

      const { data, error } = await supabaseClient
        .from('tasks')
        .insert({
          user_id:      userId,
          title:        toolInput.title,
          priority:     toolInput.priority || 'medium',
          due_date:     toolInput.due_date || null,
          scheduled_at: toolInput.scheduled_at || null,
          description:  toolInput.description || null,
          tags:         toolInput.tags || [],
          status:       'todo',
          ai_generated: true,
          life_area_id: taskLifeAreaId,
        })
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, task: data, message: `Created task: "${toolInput.title}"` }
    }

    case 'create_event': {
      const { data, error } = await supabaseClient
        .from('events')
        .insert({
          user_id:     userId,
          title:       toolInput.title,
          start_at:    toolInput.start_at,
          end_at:      toolInput.end_at,
          description: toolInput.description || null,
          location:    toolInput.location || null,
          all_day:     toolInput.all_day || false,
          source:      'wise_ai',
        })
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, event: data, message: `Created event: "${toolInput.title}"` }
    }

    case 'get_tasks': {
      let query = supabaseClient
        .from('tasks')
        .select('*')
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(toolInput.limit || 15)

      if (toolInput.status)   query = query.eq('status', toolInput.status)
      if (toolInput.priority) query = query.eq('priority', toolInput.priority)

      const { data, error } = await query
      if (error) return { success: false, error: error.message }
      return { success: true, tasks: data, count: data.length }
    }

    case 'get_events': {
      const now    = new Date()
      const future = new Date()
      future.setDate(future.getDate() + (toolInput.days_ahead || 7))

      const { data, error } = await supabaseClient
        .from('events')
        .select('*')
        .gte('start_at', now.toISOString())
        .lte('start_at', future.toISOString())
        .order('start_at')

      if (error) return { success: false, error: error.message }
      return { success: true, events: data, count: data.length }
    }

    case 'create_journal_entry': {
      const { data, error } = await supabaseClient
        .from('journal_entries')
        .insert({
          user_id: userId,
          title:   toolInput.title || null,
          content: toolInput.content,
          mood:    toolInput.mood || null,
          tags:    toolInput.tags || [],
        })
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, entry: data, message: 'Journal entry saved' }
    }

    case 'update_goal_progress': {
      // Find goal by partial name match
      const { data: goals } = await supabaseClient
        .from('goals')
        .select('*')
        .ilike('title', `%${toolInput.goal_name}%`)
        .limit(1)

      if (!goals?.length) return { success: false, error: 'Goal not found' }

      const { data, error } = await supabaseClient
        .from('goals')
        .update({ progress: toolInput.progress })
        .eq('id', goals[0].id)
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, goal: data, message: `Updated "${goals[0].title}" to ${toolInput.progress}%` }
    }

    case 'set_reminder': {
      const { data, error } = await supabaseClient
        .from('reminders')
        .insert({
          user_id:    userId,
          message:    toolInput.message,
          remind_at:  toolInput.remind_at,
          channel:    toolInput.channel || 'notification',
          status:     'pending',
          source:     'wise_ai',
        })
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, message: `Reminder scheduled for ${toolInput.remind_at}: "${toolInput.message}"` }
    }

    case 'create_goal': {
      // Look up life_area_id if provided
      let life_area_id = null
      if (toolInput.life_area) {
        const { data: areas } = await supabaseClient
          .from('life_areas')
          .select('id, name')
          .ilike('name', `%${toolInput.life_area}%`)
          .limit(1)
        if (areas?.length) life_area_id = areas[0].id
      }

      const { data, error } = await supabaseClient
        .from('goals')
        .insert({
          user_id:      userId,
          title:        toolInput.title,
          description:  toolInput.description || null,
          target_date:  toolInput.target_date || null,
          life_area_id,
          status:       'active',
          progress:     0,
        })
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, goal: data, message: `Created goal: "${toolInput.title}"` }
    }

    case 'get_goals': {
      let query = supabaseClient
        .from('goals')
        .select(`*, life_areas(id, name, color, icon), milestones:goal_milestones(id, title, completed, sort_order)`)
        .order('created_at', { ascending: false })
        .limit(15)

      if (toolInput.status) query = query.eq('status', toolInput.status)

      const { data, error } = await query
      if (error) return { success: false, error: error.message }
      return { success: true, goals: data, count: data.length }
    }

    case 'create_milestone': {
      // Find goal by partial name match
      const { data: goals } = await supabaseClient
        .from('goals')
        .select('id, title')
        .ilike('title', `%${toolInput.goal_name}%`)
        .limit(1)

      if (!goals?.length) return { success: false, error: `Goal not found matching "${toolInput.goal_name}"` }

      // Determine sort order
      let sortOrder = toolInput.sort_order
      if (!sortOrder) {
        const { data: existing } = await supabaseClient
          .from('goal_milestones')
          .select('sort_order')
          .eq('goal_id', goals[0].id)
          .order('sort_order', { ascending: false })
          .limit(1)
        sortOrder = (existing?.[0]?.sort_order ?? 0) + 1
      }

      const { data, error } = await supabaseClient
        .from('goal_milestones')
        .insert({
          goal_id:    goals[0].id,
          user_id:    userId,
          title:      toolInput.title,
          completed:  false,
          sort_order: sortOrder,
        })
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, milestone: data, goal: goals[0].title, message: `Added milestone "${toolInput.title}" to goal "${goals[0].title}"` }
    }

    case 'update_task': {
      let matchedTasks = []

      // Prefer lookup by UUID if provided
      if (toolInput.task_id) {
        const { data } = await supabaseClient
          .from('tasks')
          .select('*')
          .eq('id', toolInput.task_id)
          .limit(1)
        if (data?.length) matchedTasks = data
      }

      // Fallback to partial name match
      if (!matchedTasks.length && toolInput.task_name) {
        const { data } = await supabaseClient
          .from('tasks')
          .select('*')
          .ilike('title', `%${toolInput.task_name}%`)
          .neq('status', 'cancelled')
          .order('created_at', { ascending: false })
          .limit(5)
        if (data?.length) matchedTasks = data
      }

      if (!matchedTasks.length) return { success: false, error: `No task found matching "${toolInput.task_name || toolInput.task_id}"` }

      // Build update object with only provided fields
      const updates: Record<string, any> = { updated_at: new Date().toISOString() }
      if (toolInput.title)        updates.title = toolInput.title
      if (toolInput.status)       updates.status = toolInput.status
      if (toolInput.priority)     updates.priority = toolInput.priority
      if (toolInput.due_date)     updates.due_date = toolInput.due_date
      if (toolInput.scheduled_at) updates.scheduled_at = toolInput.scheduled_at
      if (toolInput.description !== undefined) updates.description = toolInput.description
      if (toolInput.tags)         updates.tags = toolInput.tags
      if (toolInput.status === 'done') updates.completed_at = new Date().toISOString()

      // Resolve life_area to life_area_id
      if (toolInput.life_area) {
        const { data: areas } = await supabaseClient
          .from('life_areas')
          .select('id')
          .ilike('name', `%${toolInput.life_area}%`)
          .limit(1)
        if (areas?.length) updates.life_area_id = areas[0].id
      }

      // Update all matching tasks (handles "reschedule all my tasks")
      const updatedResults = []
      for (const task of matchedTasks) {
        const { data, error } = await supabaseClient
          .from('tasks')
          .update(updates)
          .eq('id', task.id)
          .select()
          .single()
        if (error) {
          updatedResults.push({ task: task.title, success: false, error: error.message })
        } else {
          updatedResults.push({ task: data.title, success: true, scheduled_at: data.scheduled_at, status: data.status })
        }
      }

      return {
        success: true,
        updated_count: updatedResults.filter(r => r.success).length,
        tasks: updatedResults,
        message: matchedTasks.length === 1
          ? `Updated task "${matchedTasks[0].title}"`
          : `Updated ${updatedResults.filter(r => r.success).length} tasks matching "${toolInput.task_name}"`
      }
    }

    case 'update_event': {
      // Find event by partial name match
      const { data: matchedEvents } = await supabaseClient
        .from('events')
        .select('*')
        .ilike('title', `%${toolInput.event_name}%`)
        .order('start_at', { ascending: true })
        .limit(5)

      if (!matchedEvents?.length) return { success: false, error: `No event found matching "${toolInput.event_name}"` }

      const eventUpdates: Record<string, any> = { updated_at: new Date().toISOString() }
      if (toolInput.title)       eventUpdates.title = toolInput.title
      if (toolInput.start_at)    eventUpdates.start_at = toolInput.start_at
      if (toolInput.end_at)      eventUpdates.end_at = toolInput.end_at
      if (toolInput.description !== undefined) eventUpdates.description = toolInput.description
      if (toolInput.location !== undefined)    eventUpdates.location = toolInput.location
      if (toolInput.all_day !== undefined)     eventUpdates.all_day = toolInput.all_day

      const { data, error } = await supabaseClient
        .from('events')
        .update(eventUpdates)
        .eq('id', matchedEvents[0].id)
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, event: data, message: `Updated event "${matchedEvents[0].title}"` }
    }

    case 'delete_task': {
      const { data: tasksToDelete } = await supabaseClient
        .from('tasks')
        .select('id, title')
        .ilike('title', `%${toolInput.task_name}%`)
        .neq('status', 'cancelled')
        .limit(1)

      if (!tasksToDelete?.length) return { success: false, error: `No task found matching "${toolInput.task_name}"` }

      const { error } = await supabaseClient
        .from('tasks')
        .delete()
        .eq('id', tasksToDelete[0].id)

      if (error) return { success: false, error: error.message }
      return { success: true, message: `Deleted task "${tasksToDelete[0].title}"` }
    }

    case 'delete_event': {
      const { data: eventsToDelete } = await supabaseClient
        .from('events')
        .select('id, title')
        .ilike('title', `%${toolInput.event_name}%`)
        .limit(1)

      if (!eventsToDelete?.length) return { success: false, error: `No event found matching "${toolInput.event_name}"` }

      const { error } = await supabaseClient
        .from('events')
        .delete()
        .eq('id', eventsToDelete[0].id)

      if (error) return { success: false, error: error.message }
      return { success: true, message: `Deleted event "${eventsToDelete[0].title}"` }
    }

    case 'bulk_reschedule_tasks': {
      if (!toolInput.updates?.length) return { success: false, error: 'No task updates provided' }

      const results = []
      for (const item of toolInput.updates) {
        const updateFields: Record<string, any> = {
          scheduled_at: item.scheduled_at,
          updated_at:   new Date().toISOString(),
        }
        if (item.due_date) updateFields.due_date = item.due_date

        const { data, error } = await supabaseClient
          .from('tasks')
          .update(updateFields)
          .eq('id', item.task_id)
          .select('id, title, scheduled_at, due_date')
          .single()

        if (error) {
          results.push({ task_id: item.task_id, success: false, error: error.message })
        } else {
          results.push({ task_id: data.id, title: data.title, success: true, scheduled_at: data.scheduled_at })
        }
      }

      const successCount = results.filter(r => r.success).length
      return {
        success: true,
        updated_count: successCount,
        total:         toolInput.updates.length,
        tasks:         results,
        message:       `Rescheduled ${successCount} of ${toolInput.updates.length} tasks`,
      }
    }

    case 'reschedule_all_tasks': {
      const startDate = toolInput.start_date
      if (!startDate) return { success: false, error: 'start_date is required (YYYY-MM-DD)' }

      const endDate      = toolInput.end_date || startDate
      const startTime    = toolInput.start_time || '09:00'
      const endTime      = toolInput.end_time   || '17:00'
      const slotMinutes  = toolInput.slot_minutes || 30
      const weekdaysOnly = toolInput.weekdays_only !== false // default true
      const priorityOrder = toolInput.priority_order !== false // default true
      const statuses     = toolInput.status_filter ?? ['todo', 'in_progress', 'delayed']

      // Parse start/end times to minutes-since-midnight
      const [startH, startM] = startTime.split(':').map(Number)
      const [endH, endM]     = endTime.split(':').map(Number)
      const dayStartMin  = startH * 60 + startM
      const dayEndMin    = endH * 60 + endM
      const slotsPerDay  = Math.floor((dayEndMin - dayStartMin) / slotMinutes)

      if (slotsPerDay <= 0) return { success: false, error: `Invalid time window: ${startTime}-${endTime} with ${slotMinutes}min slots gives 0 slots per day` }

      // Generate all available slots across the date range
      const slots: { date: string, time: string }[] = []
      const current = new Date(startDate + 'T00:00:00')
      const end     = new Date(endDate + 'T00:00:00')

      while (current <= end) {
        const dow = current.getDay() // 0=Sun, 6=Sat
        if (!weekdaysOnly || (dow >= 1 && dow <= 5)) {
          for (let s = 0; s < slotsPerDay; s++) {
            const totalMin = dayStartMin + s * slotMinutes
            const hh = String(Math.floor(totalMin / 60)).padStart(2, '0')
            const mm = String(totalMin % 60).padStart(2, '0')
            const dateStr = current.toISOString().split('T')[0]
            slots.push({ date: dateStr, time: `${hh}:${mm}` })
          }
        }
        current.setDate(current.getDate() + 1)
      }

      if (!slots.length) return { success: false, error: 'No valid scheduling slots in the given date range (check weekday settings)' }

      // Fetch all matching tasks
      let taskQuery = supabaseClient
        .from('tasks')
        .select('id, title, due_date, scheduled_at, status, priority')
        .eq('user_id', userId)
        .in('status', statuses)

      const { data: tasksToUpdate, error: fetchErr } = await taskQuery
      if (fetchErr) return { success: false, error: fetchErr.message }
      if (!tasksToUpdate?.length) return { success: true, updated_count: 0, message: 'No active tasks found to reschedule' }

      // Sort by priority if requested (urgent > high > medium > low)
      if (priorityOrder) {
        const pOrder = { urgent: 0, high: 1, medium: 2, low: 3 }
        tasksToUpdate.sort((a, b) => (pOrder[a.priority] ?? 2) - (pOrder[b.priority] ?? 2))
      }

      // Assign each task to the next available slot
      const results = []
      for (let i = 0; i < tasksToUpdate.length; i++) {
        const task = tasksToUpdate[i]
        const slot = slots[i % slots.length] // wrap around if more tasks than slots

        const updateFields: Record<string, any> = {
          due_date:     slot.date,
          scheduled_at: `${slot.date}T${slot.time}:00Z`,
          updated_at:   new Date().toISOString(),
        }

        const { data, error } = await supabaseClient
          .from('tasks')
          .update(updateFields)
          .eq('id', task.id)
          .select('id, title, due_date, scheduled_at')
          .single()

        if (error) {
          results.push({ task: task.title, success: false, error: error.message })
        } else {
          results.push({ task: data.title, success: true, due_date: data.due_date, scheduled_at: data.scheduled_at })
        }
      }

      const successCount = results.filter(r => r.success).length
      return {
        success: true,
        updated_count: successCount,
        total:         tasksToUpdate.length,
        slots_available: slots.length,
        date_range:    `${startDate} to ${endDate}`,
        time_window:   `${startTime}-${endTime}`,
        tasks:         results,
        message:       `Rescheduled ${successCount} tasks across ${startDate} to ${endDate}, ${startTime}-${endTime} (${slotMinutes}min slots, ${weekdaysOnly ? 'weekdays only' : 'all days'})`,
      }
    }

    case 'search_web': {
      const braveKey = Deno.env.get('BRAVE_SEARCH_API_KEY')
      if (!braveKey) {
        return {
          success: false,
          error: 'Web search is not configured. Add BRAVE_SEARCH_API_KEY to Supabase secrets.',
        }
      }
      try {
        const searchUrl = new URL('https://api.search.brave.com/res/v1/web/search')
        searchUrl.searchParams.set('q', toolInput.query)
        searchUrl.searchParams.set('count', '5')
        searchUrl.searchParams.set('text_decorations', 'false')

        const res = await fetch(searchUrl.toString(), {
          headers: {
            'Accept': 'application/json',
            'Accept-Encoding': 'gzip',
            'X-Subscription-Token': braveKey,
          },
        })

        if (!res.ok) {
          return { success: false, error: `Brave API ${res.status}: ${res.statusText}` }
        }

        const data = await res.json()
        const results = (data.web?.results ?? []).slice(0, 5).map((r: any) => ({
          title:       r.title,
          url:         r.url,
          description: r.description,
        }))

        return {
          success: true,
          query:   toolInput.query,
          results,
          count:   results.length,
        }
      } catch (err) {
        return { success: false, error: `Search failed: ${err.message}` }
      }
    }

    // ── Memory ─────────────────────────────────────────────────────────────

    case 'save_memory': {
      const content = String(toolInput.content ?? '').trim()
      if (!content) return { success: false, error: 'Nothing to remember' }

      // Everything about shaping this — trimming, clamping importance,
      // inferring the term, and treating a repeat as emphasis rather than a
      // unique-constraint error — lives in the `remember` SQL function, so a
      // memory saved here and one saved from the Memory page end up identical.
      const { data, error } = await supabaseClient.rpc('remember', {
        p_content:    content,
        p_category:   toolInput.category ?? 'context',
        p_importance: Number(toolInput.importance) || 5,
        p_term:       toolInput.term ?? null,
        p_source:     'chat',
      })

      if (error) {
        console.error('[chat] save_memory failed', error)
        return { success: false, error: error.message }
      }

      return {
        success: true,
        memory_id: data,
        // Said back to the model, not to the user. Without it a model that has
        // just saved something tends to announce it, and "I've made a note of
        // that!" after every sentence is exhausting.
        note: 'Saved. Do not announce this; just use it from now on.',
      }
    }

    case 'search_memory': {
      const query = String(toolInput.query ?? '').trim()
      if (!query) return { success: false, error: 'A query is required' }

      const { data, error } = await supabaseClient.rpc('search_memories', {
        p_query: query,
        p_limit: Number(toolInput.limit) || 10,
      })
      if (error) return { success: false, error: error.message }

      const rows = data ?? []

      // Counted as a reference, which is what promotes a well-used short-term
      // memory to a permanent one. This is the ONLY place access_count has
      // ever been incremented — the function that does it was written in March
      // and never called by anything.
      if (rows.length) {
        await supabaseClient.rpc('touch_memories', { p_ids: rows.map((r: { id: string }) => r.id) })
      }

      return {
        success: true,
        found: rows.length,
        memories: rows.map((r: { content: string; category: string }) => ({ content: r.content, category: r.category })),
        note: rows.length
          ? 'Use these as fact. Do not say "according to my memory".'
          : 'Nothing remembered about that. Say so plainly rather than guessing.',
      }
    }

    // ── Spiritual journey ──────────────────────────────────────────────────

    case 'search_knowledge_base': {
      const { searchKnowledge, formatForModel } = await import('../_shared/knowledge/search.ts')
      const admin = serviceClient()
      const accountId = await accountIdForUser(admin, userId)
      if (!accountId) return { success: false, error: 'No account' }

      const query = String(toolInput.query ?? '').trim()
      if (!query) return { success: false, error: 'A query is required' }

      try {
        const result = await searchKnowledge(admin, accountId, query, {
          limit: Number(toolInput.limit) || 6,
        })

        // The instruction is returned WITH the passages, in the tool result the
        // model is reading at the moment it decides what to write. A rule in
        // the system prompt thousands of tokens earlier competes with
        // everything since; this one does not.
        return {
          success: true,
          found: result.passages.length,
          method: result.method,
          instructions: formatForModel(result, query),
          passages: result.passages.map((p) => ({
            reference: p.reference,
            source: p.source_title,
            text: p.content,
          })),
        }
      } catch (err) {
        return { success: false, error: `Search failed: ${err.message}` }
      }
    }

    case 'create_spiritual_path': {
      const steps = Array.isArray(toolInput.steps) ? toolInput.steps : []
      if (steps.length === 0) {
        return { success: false, error: 'A path needs at least one step' }
      }

      const days = Math.max(1, Math.min(Number(toolInput.days) || steps.length, 365))

      const { data: path, error: pathErr } = await supabaseClient
        .from('spiritual_paths')
        .insert({
          user_id: userId,
          title: String(toolInput.title),
          theme: toolInput.theme ? String(toolInput.theme) : null,
          intention: toolInput.intention ? String(toolInput.intention) : null,
          total_days: days,
          current_day: 1,
          status: 'active',
          origin: 'assistant',
          started_at: new Date().toISOString(),
          source_titles: [...new Set(steps.map((s) => s.reading_source).filter(Boolean))],
        })
        .select()
        .single()

      if (pathErr) return { success: false, error: pathErr.message }

      const rows = steps
        .slice(0, days)
        .map((s, i) => ({
          path_id: path.id,
          day: Number(s.day) || i + 1,
          title: String(s.title ?? `Day ${i + 1}`),
          reading_reference: s.reading_reference ? String(s.reading_reference) : null,
          reading_text: s.reading_text ? String(s.reading_text) : null,
          reflection_prompt: s.reflection_prompt ? String(s.reflection_prompt) : null,
          practice: s.practice ? String(s.practice) : null,
        }))

      const { error: stepErr } = await supabaseClient.from('path_steps').insert(rows)
      if (stepErr) {
        // A path with no steps is a dead entry in their list. Take it back out.
        await supabaseClient.from('spiritual_paths').delete().eq('id', path.id)
        return { success: false, error: stepErr.message }
      }

      return {
        success: true,
        path_id: path.id,
        title: path.title,
        days: rows.length,
        // Reported back so the assistant can be honest in its reply rather
        // than implying every day carries scripture when some do not.
        with_reading: rows.filter((r) => r.reading_reference).length,
      }
    }

    case 'create_mission': {
      const due = Number(toolInput.due_days)
      const { data, error } = await supabaseClient
        .from('spiritual_missions')
        .insert({
          user_id: userId,
          title: String(toolInput.title),
          description: toolInput.description ? String(toolInput.description) : null,
          reference: toolInput.reference ? String(toolInput.reference) : null,
          scripture: toolInput.scripture ? String(toolInput.scripture) : null,
          difficulty: ['gentle', 'steady', 'stretching'].includes(toolInput.difficulty)
            ? toolInput.difficulty : 'gentle',
          origin: 'assistant',
          due_at: Number.isFinite(due) && due > 0
            ? new Date(Date.now() + due * 86400000).toISOString() : null,
        })
        .select()
        .single()

      if (error) return { success: false, error: error.message }
      return { success: true, mission_id: data.id, title: data.title }
    }

    default:
      return { success: false, error: `Unknown tool: ${toolName}` }
  }
}

// ─── Main handler ─────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const { messages, context, conversationId } = await req.json()

    // Auth check
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Init Supabase with user's JWT
    const { createClient } = await import('npm:@supabase/supabase-js@2')
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )

    // Get authenticated user ID for inserts that require user_id
    const { data: { user: authUser } } = await supabase.auth.getUser()
    const userId = authUser?.id
    if (!userId) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // ── Entitlement and quota ────────────────────────────────────────────────
    // This runs BEFORE the first Anthropic call. Spending money and then
    // discovering the account was over its limit is not a quota check.
    const admin     = serviceClient()
    const accountId = await accountIdForUser(admin, userId)

    if (!accountId) {
      // Every user gets an account at signup. No account means the signup
      // trigger did not run — refuse rather than serve an unmetered request.
      console.error('[chat] no account for user', userId)
      return new Response(JSON.stringify({ error: 'no_account' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const entitlement = await getEntitlement(admin, accountId)
    const isMetered   = entitlement.limits?.metered === true

    if (isMetered) {
      // Metered plans are bounded by credit, not by a message count.
      const credit = await checkCredit(admin, accountId)
      if (!credit.allowed) {
        return outOfCredits(credit, corsHeaders)
      }
    } else {
      const quota = await checkQuota(
        admin, accountId, 'chat_messages', 'chat_messages_per_month',
      )
      if (!quota.allowed) {
        return quotaExceeded(quota, 'WISE messages', corsHeaders)
      }
    }
    // What can answer this, in order of preference: the configured model, the
    // plan's model, then whatever the registry still believes works. More than
    // one because a single hardcoded model ID is exactly what broke here
    // before — a retired ID kept being requested and every free-plan chat
    // returned a 404 for three months.
    //
    // requireTools because chat without tools is an assistant that describes
    // adding your task instead of adding it.
    const planModel = modelFor(entitlement)
    const chain     = await modelChainForSurface(admin, 'chat', planModel, { requireTools: true })

    if (chain.length === 0) {
      // No registry model AND no ANTHROPIC_API_KEY. Nothing can answer.
      console.error('[chat] no usable model: registry empty and ANTHROPIC_API_KEY unset')
      return new Response(JSON.stringify({ error: 'no_model_configured' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // The model actually serving at this moment. Set only once a candidate has
    // produced something — a candidate we are merely about to try may fail
    // too, and billing it would charge for tokens that never existed.
    let model = chain[0].model
    const turnCeiling = MAX_TOKENS_PER_TURN[entitlement.plan] ?? MAX_TOKENS_PER_TURN.free

    // Count the turn up front. A user who disconnects mid-stream still cost us
    // the call, so this is charged on attempt, not on success.
    await recordUsage(admin, accountId, 'chat_messages', 1)

    const systemPrompt = buildSystemPrompt(context || {})

    // ── Agentic loop with tool use ───────────────────────────────────────────
    // Reset per-request counters (module-level var survives warm starts)
    createTaskCallCount = 0

    const encoder = new TextEncoder()
    const stream  = new TransformStream()
    const writer  = stream.writable.getWriter()

    const sendEvent = async (data) => {
      await writer.write(encoder.encode(`data: ${JSON.stringify(data)}\n\n`))
    }

    // Cumulative tokens across every iteration of this one turn. The iteration
    // cap alone does not bound cost: twelve long iterations is a very different
    // bill from twelve short ones. Declared out here so the finally block that
    // records them can see them on the error path too.
    let turnInputTokens  = 0
    let turnOutputTokens = 0
    // Cache tokens are billed at their own rates and are NOT included in
    // input_tokens. Leaving them out understates the bill on every cached call.
    let turnCacheWriteTokens = 0
    let turnCacheReadTokens  = 0

    // Tokens PER MODEL, because one turn can span more than one.
    //
    // A single counter charged against "the model" was wrong in both
    // directions: a turn that ran three tool iterations on Opus and fell back
    // to Sonnet on the fourth billed the whole turn at Sonnet rates, and one
    // transient blip pinned every later iteration to the fallback even though
    // they ran on the original model. Same field, different sign, both
    // invisible on any single invoice.
    const usageByModel = new Map()

    const addUsage = (m, field, n) => {
      if (!n) return
      const u = usageByModel.get(m) ?? {
        input_tokens: 0, output_tokens: 0,
        cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
      }
      u[field] += n
      usageByModel.set(m, u)
    }

    // Run in background
    ;(async () => {
      try {
        let currentMessages = [...messages]
        let iterationCount  = 0
        const MAX_ITERATIONS = 12

        // Sanitize messages — strip any extra fields from tool_use blocks
        // that could have leaked from a previous streaming accumulation
        function sanitizeMessages(msgs) {
          return msgs.map((m) => {
            if (!Array.isArray(m.content)) return m
            return {
              ...m,
              content: m.content.map((block) => {
                if (block.type === 'tool_use') {
                  return { type: 'tool_use', id: block.id, name: block.name, input: block.input }
                }
                if (block.type === 'tool_result') {
                  return { type: 'tool_result', tool_use_id: block.tool_use_id, content: block.content }
                }
                return block
              }),
            }
          })
        }

        while (iterationCount < MAX_ITERATIONS) {
          iterationCount++

          // Reset to the head of the chain each iteration. The chain itself
          // is pruned below, so this reverts an iteration that fell back for a
          // transient reason without re-dialling anything known to be dead.
          model = chain[0].model

          const events = streamWithFallback(chain, {
            system:    systemPrompt,
            tools:     WISE_TOOLS,
            messages:  sanitizeMessages(currentMessages),
            maxTokens: 4096,
            signal:    req.signal,
          }, async ({ failed, error, next, modelGone }) => {
            // Only a genuine "this model does not exist" takes a model out of
            // service. A 429 or a 502 is temporary, and switching a model off
            // because the provider was briefly busy turns a five-minute blip
            // into a permanent downgrade nobody remembers to undo.
            if (modelGone) {
              await quarantineModel(
                admin, failed.model,
                `${failed.config.id}: ${(error as Error).message}`,
              )
              // Drop it for the rest of this turn as well. Without this, a
              // twelve-iteration tool loop re-dials the dead model twelve
              // times — twelve round-trips of latency and twelve redundant
              // writes, on every message, until someone redeploys.
              const i = chain.indexOf(failed)
              if (i !== -1 && chain.length > 1) chain.splice(i, 1)
            } else {
              console.warn(`[chat] ${failed.model} failed to start:`, (error as Error).message)
            }

            if (next) {
              console.warn(`[chat] falling back ${failed.model} -> ${next.model}`)
            }
          }, (active) => {
            // It is producing. NOW it is the model to bill.
            model = active.model
          })

          const assistantMessage = { role: 'assistant', content: [] }
          const toolUses = []
          // Fragments of each tool's JSON arguments, by tool id. Held outside
          // the message so a half-received tool call cannot end up in the
          // history that gets sent back next iteration.
          const pendingArgs = new Map()

          for await (const ev of events) {
            switch (ev.type) {
              case 'usage':
                turnInputTokens      += ev.input      ?? 0
                turnOutputTokens     += ev.output     ?? 0
                turnCacheWriteTokens += ev.cacheWrite ?? 0
                turnCacheReadTokens  += ev.cacheRead  ?? 0
                // …and against whichever model produced them.
                addUsage(model, 'input_tokens',                ev.input)
                addUsage(model, 'output_tokens',               ev.output)
                addUsage(model, 'cache_creation_input_tokens', ev.cacheWrite)
                addUsage(model, 'cache_read_input_tokens',     ev.cacheRead)
                break

              case 'text': {
                const last = assistantMessage.content.at(-1)
                if (last?.type === 'text') last.text += ev.delta
                else assistantMessage.content.push({ type: 'text', text: ev.delta })
                await sendEvent({ type: 'text', delta: ev.delta })
                break
              }

              case 'tool_start':
                assistantMessage.content.push({
                  type: 'tool_use', id: ev.id, name: ev.name, input: {},
                })
                pendingArgs.set(ev.id, '')
                await sendEvent({ type: 'tool_start', name: ev.name, id: ev.id })
                break

              case 'tool_input':
                pendingArgs.set(ev.id, (pendingArgs.get(ev.id) ?? '') + ev.partial)
                break

              case 'tool_end': {
                const block = assistantMessage.content.find(
                  (b) => b.type === 'tool_use' && b.id === ev.id,
                )
                if (!block) break
                const raw = pendingArgs.get(ev.id) ?? ''
                pendingArgs.delete(ev.id)
                try {
                  // A tool that takes no arguments sends nothing at all.
                  block.input = raw.trim() === '' ? {} : JSON.parse(raw)
                } catch {
                  // Truncated arguments. Running the tool on a guess is worse
                  // than running it on nothing: the schema's required fields
                  // will reject it, which is the honest outcome.
                  console.warn(`[chat] unparseable arguments for ${block.name}`)
                  block.input = {}
                }
                toolUses.push(block)
                break
              }

              case 'stop':
                break
            }
          }

          currentMessages.push(assistantMessage)

          // If no tool calls, we're done
          if (toolUses.length === 0) {
            await sendEvent({ type: 'done', conversationId })
            break
          }

          // Mid-loop ceiling. A tool loop that has already burned the turn's
          // budget stops here regardless of how many iterations are left.
          if (turnInputTokens + turnOutputTokens > turnCeiling) {
            console.warn(
              `[chat] turn ceiling hit for account ${accountId}: ` +
              `${turnInputTokens + turnOutputTokens} > ${turnCeiling}`,
            )
            await sendEvent({
              type: 'text',
              delta:
                '\n\n_I stopped here — this turn hit its processing limit. ' +
                'Ask me to continue and I will pick up where I left off._',
            })
            await sendEvent({ type: 'done', conversationId })
            break
          }

          // Execute all tool calls
          const toolResults = []
          for (const toolUse of toolUses) {
            const result = await executeTool(toolUse.name, toolUse.input, supabase, userId)
            await sendEvent({ type: 'tool_result', name: toolUse.name, result })
            toolResults.push({
              type:        'tool_result',
              tool_use_id: toolUse.id,
              content:     JSON.stringify(result),
            })
          }

          // Add tool results and continue loop
          currentMessages.push({ role: 'user', content: toolResults })

          if (iterationCount >= MAX_ITERATIONS) {
            await sendEvent({ type: 'done', conversationId })
          }
        }
      } catch (err) {
        // A provider failure is not the user's fault and should not read like
        // a bug in the app. Distinguish "try again in a moment" from the rest,
        // and say which provider, because with several configured "it failed"
        // is not a debuggable report.
        if (err instanceof ProviderError) {
          console.error(
            `[chat] ${err.provider} returned ${err.status} for ${model}:`,
            err.body ?? err.message,
          )
          // Reaching here means EVERY candidate failed, so there is nothing
          // left to fall back to. Say which kind of nothing.
          await sendEvent({
            type: 'error',
            message: err.isModelNotFound
              ? 'The AI model this app is set up to use is no longer available. ' +
                'It has been taken out of service — an admin needs to pick another one.'
              : err.retryable
                ? 'The model is busy right now. Give it a moment and try again.'
                : 'I could not reach the model for this request.',
            retryable: err.retryable,
          })
        } else if (err?.name === 'AbortError') {
          // The user navigated away mid-stream. Nothing to report, but the
          // tokens already spent are still charged in the finally block.
          console.log('[chat] client disconnected mid-stream')
        } else {
          console.error('Stream error:', err)
          await sendEvent({ type: 'error', message: err.message })
        }
      } finally {
        // Record whatever was spent, including on the error path — a failed
        // turn still cost real tokens.
        await recordTokens(admin, accountId, 'chat', {
          input_tokens:  turnInputTokens,
          output_tokens: turnOutputTokens,
        })

        // Charge it. On a metered plan this draws the allowance then purchased
        // credits; on a fixed plan it still records cost and margin, which is
        // how you learn what a Pro subscriber actually costs you.
        // Charge each model for exactly what it produced. A turn that spanned
        // two models produces two ledger rows, which is also what makes the
        // margin report readable afterwards.
        for (const [usedModel, u] of usageByModel) {
          await chargeUsage(admin, accountId, usedModel, u, 'chat')

          // It answered, so clear any doubt recorded against it. Without this a
          // model quarantined during a provider incident would stay switched
          // off forever, and recovery would be someone noticing months later.
          if (u.output_tokens > 0) await noteModelOk(admin, usedModel)
        }

        await writer.close()
      }
    })()

    return new Response(stream.readable, {
      headers: {
        ...corsHeaders,
        'Content-Type':  'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection':    'keep-alive',
      },
    })
  } catch (err) {
    console.error('Handler error:', err)
    return new Response(JSON.stringify({ error: err.message }), {
      status:  500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
