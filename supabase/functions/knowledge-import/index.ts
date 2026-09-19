// supabase/functions/knowledge-import/index.ts
//
// Importing a text that was pasted in rather than uploaded.
//
// This used to be the whole importer: chunk, store and embed, all inside one
// request. It could not survive a Bible — see the note at the top of
// knowledge-ingest — so the work moved there, and what is left here is the
// part that is genuinely different about a paste:
//
//   * a cost estimate, shown BEFORE anything is spent
//   * writing the pasted text into storage as a .txt
//
// That second point is the one worth defending. A paste could be chunked
// straight from the request body, but then a pasted text would be the one kind
// of source that cannot be re-indexed later, and "why can't I rebuild this
// one?" is a bad answer to have to give. Written to storage, a paste is just a
// file like any other, and every source in the library behaves the same way.

import {
  serviceClient, userFromRequest, accountIdForUser,
} from '../_shared/entitlements.ts'
import { chunkText, importEstimate } from '../_shared/knowledge/chunk.ts'
import { DEFAULT_EMBED_MICROS_PER_MTOK } from '../_shared/knowledge/embed.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

// A paste travels in a JSON request body, which is the real constraint here —
// files go through storage and are bounded by the plan instead. 8MB comfortably
// holds a whole Bible (~4.5MB of plain text).
const MAX_PASTE_CHARS = 8_000_000

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const user = await userFromRequest(req)
    if (!user) return json({ error: 'unauthorized' }, 401)

    const db = serviceClient()
    const accountId = await accountIdForUser(db, user.id)
    if (!accountId) return json({ error: 'no_account' }, 403)

    const body = await req.json().catch(() => ({}))
    const {
      title, text, tradition, kind = 'scripture', edition, author,
      license_note, format, estimateOnly = false,
    } = body as Record<string, string | boolean | undefined>

    if (!title || typeof title !== 'string') return json({ error: 'title_required' }, 400)
    if (!text || typeof text !== 'string') return json({ error: 'text_required' }, 400)

    if (text.length > MAX_PASTE_CHARS) {
      return json({
        error: 'too_large',
        message: `That is ${(text.length / 1_000_000).toFixed(1)}MB, which is more than a ` +
                 'paste can carry. Save it as a .txt file and upload it instead — ' +
                 'uploads run in the background and can be much larger.',
      }, 413)
    }

    // ── The estimate, which costs nothing ────────────────────────────────────
    // Chunking here as well as in the worker is deliberate duplication: it is
    // the only way to show a real number before anything is spent, and it is
    // the same pure function, so the two cannot disagree.
    if (estimateOnly) {
      const chunks = chunkText(text, {
        title: String(title),
        format: format === 'verses' || format === 'prose' ? format : undefined,
      })
      if (chunks.length === 0) {
        return json({
          error: 'nothing_to_index',
          message: 'No readable text was found in that.',
        }, 400)
      }
      return json({
        estimate: importEstimate(chunks, DEFAULT_EMBED_MICROS_PER_MTOK),
        sample: chunks.slice(0, 3).map((c) => ({
          reference: c.reference, content: c.content.slice(0, 200),
        })),
        detected: chunks[0]?.book ? 'verses' : 'prose',
      })
    }

    // ── Allowance ────────────────────────────────────────────────────────────
    const { data: allowance, error: allowErr } = await db
      .rpc('knowledge_upload_allowance', { target_account: accountId }).single()
    if (allowErr) throw allowErr
    const { plan, sources_used, sources_allowed } =
      allowance as { plan: string; sources_used: number; sources_allowed: number }

    if (sources_used >= sources_allowed) {
      return json({
        error: 'upgrade_required',
        message: `The ${plan} plan holds ${sources_allowed} ` +
                 `text${sources_allowed === 1 ? '' : 's'} in the knowledge base.`,
        plan,
      }, 402)
    }

    // ── Create the source, write the text as a file, queue the job ───────────
    const fileName = `${String(title).replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 80) || 'pasted'}.txt`

    const { data: source, error: srcErr } = await db
      .from('knowledge_sources')
      .insert({
        account_id: accountId,
        user_id: user.id,
        title: String(title),
        tradition: tradition ? String(tradition) : null,
        kind: String(kind),
        edition: edition ? String(edition) : null,
        author: author ? String(author) : null,
        license_note: license_note ? String(license_note) : null,
        file_name: fileName,
        file_size: new TextEncoder().encode(text).length,
        mime_type: 'text/plain',
        source_format: 'text',
        status: 'queued',
      })
      .select().single()

    if (srcErr) {
      const hint = (srcErr as { hint?: string }).hint
      if (hint === 'upgrade_required') {
        return json({ error: 'upgrade_required', message: srcErr.message, plan }, 402)
      }
      throw srcErr
    }

    const path = `${accountId}/${source.id}/${fileName}`
    const { error: upErr } = await db.storage.from('knowledge').upload(
      path, new Blob([text], { type: 'text/plain' }), { contentType: 'text/plain', upsert: true },
    )
    if (upErr) {
      await db.from('knowledge_sources').delete().eq('id', source.id)
      throw upErr
    }

    await db.from('knowledge_sources').update({ storage_path: path }).eq('id', source.id)

    const { data: job, error: jobErr } = await db
      .from('knowledge_import_jobs')
      .insert({ account_id: accountId, user_id: user.id, source_id: source.id, status: 'queued' })
      .select().single()
    if (jobErr) {
      await db.from('knowledge_sources').delete().eq('id', source.id)
      throw jobErr
    }

    // Start it. The worker hands off to itself from here; the client watches
    // the job row, and re-pokes it if a hand-off is ever lost.
    const ingest = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/knowledge-ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
      },
      body: JSON.stringify({ jobId: job.id, internal: true }),
    }).catch((e) => console.error('[knowledge-import] could not start the worker:', e.message))

    const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime
    if (rt?.waitUntil) rt.waitUntil(ingest)
    else await ingest

    return json({ source_id: source.id, job_id: job.id, title: source.title, queued: true })
  } catch (err) {
    console.error('[knowledge-import]', err)
    return json({ error: 'import_failed', message: (err as Error).message }, 500)
  }
})
