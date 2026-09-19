// supabase/functions/knowledge-search/index.ts
//
// The search box behind the Knowledge Base panel. Same code path the chat tool
// uses, so what the person finds and what the assistant finds are the same.

import { serviceClient, userFromRequest, accountIdForUser } from '../_shared/entitlements.ts'
import { searchKnowledge } from '../_shared/knowledge/search.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const user = await userFromRequest(req)
    if (!user) return json({ error: 'unauthorized' }, 401)

    const db = serviceClient()
    const accountId = await accountIdForUser(db, user.id)
    if (!accountId) return json({ error: 'no_account' }, 403)

    const { query, limit, source_id } = await req.json().catch(() => ({}))
    if (!query || typeof query !== 'string' || !query.trim()) {
      return json({ error: 'query_required' }, 400)
    }

    const result = await searchKnowledge(db, accountId, query.trim(), {
      limit: Number(limit) || 6,
      sourceId: source_id ? String(source_id) : null,
    })

    return json(result)
  } catch (err) {
    console.error('[knowledge-search]', err)
    return json({ error: 'search_failed', message: (err as Error).message }, 500)
  }
})
