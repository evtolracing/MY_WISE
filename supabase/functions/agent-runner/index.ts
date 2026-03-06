// supabase/functions/agent-runner/index.ts
// Executes an agent: loads its config, runs it against Claude, persists output

import Anthropic from 'npm:@anthropic-ai/sdk@0.24.3'
import { createClient } from 'npm:@supabase/supabase-js@2'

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return new Response('Unauthorized', { status: 401 })

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } }
  )

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return new Response('Unauthorized', { status: 401 })

  try {
    const { agentId, triggerData = {} } = await req.json()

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

    const runId = run?.id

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

    const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! })

    // Agentic loop
    let messages = [{ role: 'user', content: userMessage }]
    let outputText = ''
    const actionsTaken = []
    let iterations = 0
    const MAX_ITER = 5

    while (iterations < MAX_ITER) {
      iterations++

      const response = await anthropic.messages.create({
        model:      'claude-opus-4-6',
        max_tokens: 1024,
        system:     systemPrompt,
        tools:      enabledTools,
        messages,
      })

      // Collect text
      for (const block of response.content) {
        if (block.type === 'text') outputText += block.text
      }

      if (response.stop_reason === 'end_turn') break

      if (response.stop_reason === 'tool_use') {
        const toolUses = response.content.filter(b => b.type === 'tool_use')
        const toolResults = []

        for (const tu of toolUses) {
          const result = await executeTool(tu.name, tu.input, supabase)
          actionsTaken.push({ tool: tu.name, input: tu.input, result })
          toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(result) })
        }

        messages = [
          ...messages,
          { role: 'assistant', content: response.content },
          { role: 'user',      content: toolResults },
        ]
      } else {
        break
      }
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
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
