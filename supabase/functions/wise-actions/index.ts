// supabase/functions/wise-actions/index.ts
// Takes a natural language instruction + user context → returns structured items to create
import Anthropic from 'npm:@anthropic-ai/sdk@0.24.3'
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const SYSTEM_PROMPT = `You are WISE — an expert AI productivity assistant. The user will give you an instruction about their goals, tasks, milestones, or events. You also have their current data for context.

Return ONLY valid JSON — no markdown, no explanation, no code fences. Use this exact schema:
{
  "goals": [
    {
      "title": "concise goal title (max 80 chars)",
      "description": "1-2 sentence motivation or context",
      "target_date": "YYYY-MM-DD or null",
      "life_area": "Work|Health|Learning|Finance|Family|Social"
    }
  ],
  "tasks": [
    {
      "title": "specific, actionable task title (max 100 chars)",
      "description": "additional context if needed, or null",
      "due_date": "YYYY-MM-DD or null",
      "priority": "low|medium|high",
      "life_area": "Work|Health|Learning|Finance|Family|Social",
      "goal_name": "name of associated goal if applicable, or null"
    }
  ],
  "milestones": [
    {
      "goal_name": "exact title of the parent goal this milestone belongs to",
      "title": "specific, measurable milestone title",
      "sort_order": 1
    }
  ],
  "events": [
    {
      "title": "event title",
      "description": "event notes or null",
      "start_at": "ISO 8601 datetime",
      "end_at": "ISO 8601 datetime",
      "all_day": false
    }
  ]
}

Rules:
- Only include categories that are relevant to the instruction. Omit empty arrays.
- Goals = desired outcomes (multi-step, strategic). Tasks = single concrete actions.
- Milestones = measurable checkpoints within a specific goal. Always reference the exact goal title in goal_name.
- When creating milestones for existing goals, use the EXACT goal title from the context data.
- Be specific and actionable. Generic items like "Work hard" are useless.
- Assign life_area based on context; default to "Work" if unclear.
- Set priority based on importance/urgency signals.
- Use the current date context to set realistic dates.
- If the user asks for milestones, create 3-7 meaningful, sequenced milestones per goal.
- If the user references existing goals/tasks, match them by title from the context.`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    )

    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { instruction } = await req.json()
    if (!instruction?.trim()) {
      return new Response(JSON.stringify({ error: 'No instruction provided' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // ── Gather user context ──────────────────────────────────────────────
    const [goalsRes, tasksRes, eventsRes, areasRes] = await Promise.all([
      supabase
        .from('goals')
        .select('id, title, description, status, progress, target_date, life_areas(name), milestones:goal_milestones(id, title, completed, sort_order)')
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('tasks')
        .select('id, title, status, priority, due_date, life_areas(name)')
        .neq('status', 'cancelled')
        .neq('status', 'done')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('events')
        .select('id, title, start_at, end_at')
        .gte('start_at', new Date().toISOString())
        .order('start_at')
        .limit(10),
      supabase
        .from('life_areas')
        .select('id, name'),
    ])

    const contextBlock = `
## Current Date: ${new Date().toISOString().split('T')[0]}

## User's Active Goals (${goalsRes.data?.length ?? 0})
${(goalsRes.data ?? []).map(g => {
  const ms = (g.milestones ?? []).sort((a: any, b: any) => a.sort_order - b.sort_order)
  const msStr = ms.length
    ? '\n  Milestones: ' + ms.map((m: any) => `${m.completed ? '✓' : '○'} ${m.title}`).join(' | ')
    : ''
  return `- ${g.title} (${g.progress}% done, area: ${g.life_areas?.name ?? 'none'})${msStr}`
}).join('\n') || 'No active goals'}

## User's Active Tasks (${tasksRes.data?.length ?? 0})
${(tasksRes.data ?? []).map(t => `- [${t.status}/${t.priority}] ${t.title}${t.due_date ? ` (due ${t.due_date})` : ''}`).join('\n') || 'No active tasks'}

## Upcoming Events
${(eventsRes.data ?? []).map(e => `- ${e.title}: ${e.start_at}`).join('\n') || 'No upcoming events'}

## Life Areas
${(areasRes.data ?? []).map(a => a.name).join(', ') || 'Work, Health, Learning, Finance, Family, Social'}
`

    // ── Call Claude ───────────────────────────────────────────────────────
    const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! })

    const message = await anthropic.messages.create({
      model:      'claude-sonnet-4-20250514',
      max_tokens: 4096,
      system:     SYSTEM_PROMPT,
      messages: [
        {
          role:    'user',
          content: `Here is my current data:\n${contextBlock}\n\n---\n\nInstruction: ${instruction}`,
        },
      ],
    })

    const raw = (message.content[0] as { type: string; text: string }).text.trim()
    const clean = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim()

    let result: Record<string, unknown[]>
    try {
      result = JSON.parse(clean)
    } catch {
      console.error('JSON parse failed. Raw:', raw)
      result = { goals: [], tasks: [], milestones: [], events: [] }
    }

    // Ensure all arrays exist
    result.goals      = result.goals      ?? []
    result.tasks      = result.tasks      ?? []
    result.milestones = result.milestones  ?? []
    result.events     = result.events     ?? []

    return new Response(JSON.stringify({ result }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('wise-actions error:', err)
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
