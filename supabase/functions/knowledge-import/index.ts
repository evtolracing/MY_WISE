// supabase/functions/knowledge-import/index.ts
//
// Take a text, cut it into citable pieces, embed them, store them.
//
// The import is written to be resumable and honest about partial failure. A
// Bible is roughly 3,000 chunks and 30 embedding requests; if request 22 fails
// on a rate limit, the first 21 batches of work should not be thrown away, and
// the source must not sit in the library claiming to be ready when a third of
// it is missing.

import {
  serviceClient, userFromRequest, accountIdForUser,
  getEntitlement, recordUsage,
} from '../_shared/entitlements.ts'
import { chunkText, importEstimate } from '../_shared/knowledge/chunk.ts'
import {
  embedConfig, embedBatch, batchTexts, toVectorLiteral,
  DEFAULT_EMBED_MICROS_PER_MTOK, EmbedError,
} from '../_shared/knowledge/embed.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

// A single import is capped so one paste cannot consume an account's whole
// month. A whole Bible is roughly 4.5 MB of plain text.
const MAX_CHARS = 6_000_000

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
    if (text.length > MAX_CHARS) {
      return json({
        error: 'too_large',
        message: `That is ${(text.length / 1_000_000).toFixed(1)}MB. The limit for one import is ${MAX_CHARS / 1_000_000}MB — split it into books or volumes.`,
      }, 400)
    }

    // ── Chunk first, so a cost can be shown before anything is spent ─────────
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

    const estimate = importEstimate(chunks, DEFAULT_EMBED_MICROS_PER_MTOK)
    if (estimateOnly) {
      return json({
        estimate,
        sample: chunks.slice(0, 3).map((c) => ({ reference: c.reference, content: c.content.slice(0, 200) })),
        detected: chunks[0]?.book ? 'verses' : 'prose',
      })
    }

    const entitlement = await getEntitlement(db, accountId)

    // ── Create the source ────────────────────────────────────────────────────
    // 'indexing', never 'ready'. Search only reads ready sources, so a source
    // that dies halfway is invisible rather than half-answering.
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
        status: 'indexing',
      })
      .select()
      .single()

    if (srcErr) {
      // The plan-limit trigger surfaces here.
      const hint = (srcErr as { hint?: string }).hint
      if (hint === 'upgrade_required') {
        return json({ error: 'upgrade_required', message: srcErr.message, plan: entitlement.plan }, 402)
      }
      throw srcErr
    }

    const cfg = embedConfig()
    let embeddedCount = 0
    let embedTokens = 0
    let embedNote: string | null = null

    // ── Store the chunks ─────────────────────────────────────────────────────
    // Text goes in first, in every case. If embedding then fails, the source is
    // still searchable by words — a smaller brain, not a lost import.
    const rows = chunks.map((c) => ({
      source_id: source.id,
      account_id: accountId,
      ordinal: c.ordinal,
      reference: c.reference,
      content: c.content,
      token_count: c.tokenCount,
      book: c.book ?? null,
      chapter: c.chapter ?? null,
      verse_start: c.verseStart ?? null,
      verse_end: c.verseEnd ?? null,
    }))

    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from('knowledge_chunks').insert(rows.slice(i, i + 500))
      if (error) {
        await db.from('knowledge_sources').update({
          status: 'failed', error: `storing chunks: ${error.message}`.slice(0, 500),
        }).eq('id', source.id)
        throw error
      }
    }

    // ── Embed ────────────────────────────────────────────────────────────────
    if (!cfg) {
      embedNote = 'No embedding key is configured, so this source is searchable by words rather than by meaning.'
    } else {
      const batches = batchTexts(chunks.map((c) => `${c.reference ? c.reference + ' — ' : ''}${c.content}`))
      let offset = 0

      for (const batch of batches) {
        try {
          const { vectors, tokens } = await embedBatch(batch, cfg, req.signal)
          embedTokens += tokens

          // One statement per batch, matching vectors to chunks by ordinal.
          const updates = vectors.map((v, j) => ({
            source_id: source.id,
            ordinal: chunks[offset + j].ordinal,
            embedding: toVectorLiteral(v),
          }))

          for (const u of updates) {
            const { error } = await db
              .from('knowledge_chunks')
              .update({ embedding: u.embedding })
              .eq('source_id', u.source_id)
              .eq('ordinal', u.ordinal)
            if (error) throw error
          }

          embeddedCount += vectors.length
          offset += batch.length
        } catch (e) {
          // Stop, keep what landed, and say so. Half an embedded source still
          // answers better than none, and the rest can be retried.
          const err = e as EmbedError
          embedNote =
            `Indexed ${embeddedCount} of ${chunks.length} passages by meaning before ` +
            `the embedding service stopped (${err.message}). The rest are searchable by words.`
          console.error('[knowledge-import] embedding failed:', err.message, err.body ?? '')
          break
        }
      }
    }

    await db.from('knowledge_sources').update({
      status: 'ready',
      chunk_count: chunks.length,
      token_count: estimate.tokens,
      embedded: embeddedCount > 0,
      embed_model: embeddedCount > 0 ? cfg?.model ?? null : null,
      error: embedNote,
    }).eq('id', source.id)

    await recordUsage(db, accountId, 'document_imports', 1)

    return json({
      source_id: source.id,
      title: source.title,
      chunks: chunks.length,
      embedded: embeddedCount,
      embed_tokens: embedTokens,
      note: embedNote,
      sample: chunks.slice(0, 3).map((c) => ({ reference: c.reference })),
    })
  } catch (err) {
    console.error('[knowledge-import]', err)
    return json({ error: 'import_failed', message: (err as Error).message }, 500)
  }
})
