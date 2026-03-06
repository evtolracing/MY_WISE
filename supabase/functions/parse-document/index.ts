// supabase/functions/parse-document/index.ts
import Anthropic from 'npm:@anthropic-ai/sdk@0.24.3'
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const SYSTEM_PROMPT = `You are a productivity assistant. Analyze the document and extract every actionable goal and task you can find.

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
      "life_area": "Work|Health|Learning|Finance|Family|Social"
    }
  ]
}

Rules:
- Only extract items clearly implied by the document — never invent.
- Goals = desired outcomes (multi-step, strategic). Tasks = single actions.
- If the same item is both a goal and tasks, prefer the most appropriate category.
- Assign life_area based on context; default to "Work" if unclear.
- Set priority based on urgency signals in the text (deadlines, emphasis, etc.).`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    // Auth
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
      { global: { headers: { Authorization: authHeader } } }
    )

    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { document_id, text, file_name } = await req.json()

    if (!text?.trim()) {
      return new Response(JSON.stringify({ error: 'No text provided' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Mark as processing
    if (document_id) {
      await supabase
        .from('documents')
        .update({ status: 'processing' })
        .eq('id', document_id)
    }

    // Truncate to ~80k chars to stay within context limits
    const truncated = text.slice(0, 80_000)

    const anthropic = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! })

    const message = await anthropic.messages.create({
      model:      'claude-opus-4-6',
      max_tokens: 4096,
      system:     SYSTEM_PROMPT,
      messages: [
        {
          role:    'user',
          content: `Extract all goals and tasks from this document titled "${file_name || 'Untitled'}":\n\n${truncated}`,
        },
      ],
    })

    const raw = (message.content[0] as { type: string; text: string }).text.trim()
    // Strip any accidental markdown code fences
    const clean = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim()

    let extracted: { goals: unknown[]; tasks: unknown[] }
    try {
      extracted = JSON.parse(clean)
    } catch (parseErr) {
      console.error('JSON parse failed:', parseErr, '\nRaw:', raw)
      // Return empty rather than crashing
      extracted = { goals: [], tasks: [] }
    }

    // Persist result
    if (document_id) {
      await supabase
        .from('documents')
        .update({
          extracted,
          status:   'done',
          raw_text: text.slice(0, 50_000),
        })
        .eq('id', document_id)
    }

    return new Response(JSON.stringify({ extracted }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('parse-document error:', err)
    return new Response(JSON.stringify({ error: String(err) }), {
      status:  500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
