// supabase/functions/knowledge-ingest/index.ts
//
// The worker that turns an uploaded file into a searchable text.
//
// THE PROBLEM THIS SOLVES. An edge function is killed after a fixed wall-clock
// budget, and a Bible does not fit inside one: ~4,900 chunks, ~51 embedding
// requests, plus the writes. The previous importer did all of it in a single
// invocation AND wrote embeddings one chunk at a time — several minutes of
// pure round-trip latency on its own. It could not have worked, and when it
// died it left a source in the library that was a third indexed.
//
// So the work is sliced. Each invocation claims the job, works until its
// deadline, records exactly where it got to, and hands off to a fresh
// invocation. Nothing depends on any one call finishing: kill the worker at any
// point and the next one resumes from the same place, because "where we got to"
// is a fact in the database (which chunks have no embedding yet) rather than a
// variable in memory.
//
// Re-running a slice is harmless by design — chunks upsert on (source_id,
// ordinal), and embedding only ever fills in nulls — which is what makes the
// stale-claim steal in claim_import_job safe rather than a way to pay for the
// same embeddings twice.

import {
  serviceClient, userFromRequest, accountIdForUser, recordUsage,
} from '../_shared/entitlements.ts'
import { chunkText } from '../_shared/knowledge/chunk.ts'
import {
  embedConfig, embedBatch, batchTexts, toVectorLiteral, EmbedError,
} from '../_shared/knowledge/embed.ts'
import { extractDocument, ExtractError } from '../_shared/knowledge/extract.ts'
import { fetchDocument, FetchError } from '../_shared/knowledge/fetch.ts'
import { driveLink, storageNameFor, hostLabel } from '../_shared/knowledge/url.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

// How long one slice works before handing off. Comfortably inside the runtime's
// budget, with room for the final writes and the hand-off request.
const SLICE_MS = 45_000

// How many chunks to pull per embedding round. Five provider batches' worth:
// enough that the database round trips disappear into the noise, small enough
// that a slice ending mid-round loses only seconds of work.
const EMBED_WINDOW = 480

const CHUNK_INSERT_BATCH = 500

// A runaway guard. Nothing legitimate needs this many slices; if a job somehow
// makes no progress, it stops rather than re-invoking itself for ever.
const MAX_SLICES = 200

interface Job {
  id: string
  account_id: string
  user_id: string
  source_id: string
  status: string
  total_chunks: number
  stored_chunks: number
  embedded_chunks: number
  slices: number
  note: string | null
  refetch: boolean
}

/** Hand off to a fresh invocation. */
async function handOff(jobId: string): Promise<void> {
  const url = `${Deno.env.get('SUPABASE_URL')}/functions/v1/knowledge-ingest`
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

  const send = fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ jobId, internal: true }),
  }).catch((e) => {
    // Not fatal. The client polls the job row and re-pokes a job whose claim
    // has gone stale, so a dropped hand-off costs a delay, not the import.
    console.error('[knowledge-ingest] hand-off failed:', (e as Error).message)
  })

  // waitUntil keeps the request alive past the response; without it the
  // runtime can tear the isolate down mid-flight.
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(send)
  else await send
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  const db = serviceClient()
  let jobId = ''

  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    jobId = typeof body.jobId === 'string' ? body.jobId : ''

    // ── Re-indexing an existing source ───────────────────────────────────────
    //
    // Which is the reason the original file is kept at all. When the chunker
    // improves or the embedding model changes, a text should be rebuildable
    // without asking someone to find and upload their Bible again.
    if (!jobId && typeof body.sourceId === 'string' && body.reindex === true) {
      const user = await userFromRequest(req)
      if (!user) return json({ error: 'unauthorized' }, 401)
      const accountId = await accountIdForUser(db, user.id)

      const { data: source } = await db
        .from('knowledge_sources').select('*').eq('id', body.sourceId).single()
      if (!source || source.account_id !== accountId) return json({ error: 'not_found' }, 404)
      if (!source.storage_path) {
        return json({
          error: 'no_file',
          message: 'This text was pasted in rather than uploaded, so there is no ' +
                   'original file to rebuild it from.',
        }, 409)
      }

      // The old chunks go first. Leaving them would mix two chunkings of the
      // same text in one source, and a search would return both — the same
      // passage twice, cut in two different places.
      const { error: delErr } = await db
        .from('knowledge_chunks').delete().eq('source_id', source.id)
      if (delErr) throw delErr

      await db.from('knowledge_sources')
        .update({ status: 'queued', error: null, chunk_count: 0, embedded: false })
        .eq('id', source.id)

      const { data: fresh, error: jobErr } = await db
        .from('knowledge_import_jobs')
        .insert({
          account_id: accountId, user_id: user.id, source_id: source.id, status: 'queued',
        })
        .select().single()
      if (jobErr) throw jobErr

      jobId = fresh.id
      await handOff(jobId)
      return json({ job_id: jobId, source_id: source.id, reindexing: true })
    }

    if (!jobId) return json({ error: 'job_id_required' }, 400)

    // A hand-off carries the service-role key and no user. Anything else must
    // be a signed-in user who owns the job — otherwise knowing a job id would
    // be enough to drive someone else's import.
    const internal = body.internal === true &&
      req.headers.get('Authorization') === `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`

    if (!internal) {
      const user = await userFromRequest(req)
      if (!user) return json({ error: 'unauthorized' }, 401)
      const { data: owned } = await db
        .from('knowledge_import_jobs').select('user_id').eq('id', jobId).single()
      if (!owned || owned.user_id !== user.id) return json({ error: 'not_found' }, 404)
    }

    // ── Claim it ─────────────────────────────────────────────────────────────
    const worker = crypto.randomUUID().slice(0, 8)
    const { data: claimed, error: claimErr } = await db
      .rpc('claim_import_job', { target_job: jobId, worker })
    if (claimErr) throw claimErr

    const job = (claimed as Job[] | null)?.[0]
    if (!job) {
      // Someone else has it, or it is already finished. Both are fine.
      return json({ claimed: false })
    }

    // The source can be gone — cancelled, or deleted from the library while
    // this was running. Nothing left to index, and no reason to call it a
    // failure either.
    if (!job.source_id) {
      await db.rpc('advance_import_job', { target_job: jobId, new_status: 'cancelled' })
      return json({ cancelled: true })
    }

    if (job.slices > MAX_SLICES) {
      await db.rpc('advance_import_job', {
        target_job: jobId, new_status: 'failed',
        p_error: 'The import stopped making progress and was halted.',
      })
      return json({ error: 'too_many_slices' }, 500)
    }

    const deadline = Date.now() + SLICE_MS
    const cfg = embedConfig()

    // ── Phase one: get the text in, chunk it, store it ───────────────────────
    if (job.status === 'queued' || job.status === 'parsing' || job.status === 'chunking') {
      await db.rpc('advance_import_job', { target_job: jobId, new_status: 'parsing' })

      const { data: source, error: srcErr } = await db
        .from('knowledge_sources').select('*').eq('id', job.source_id).single()
      if (srcErr) throw srcErr

      // ── A linked source fetches first ──────────────────────────────────────
      //
      // And then behaves exactly like an uploaded one: what came back is
      // written into the same bucket, under the same layout, so rebuilding,
      // downloading and refreshing are all one code path rather than three.
      if (source.source_url && (job.refetch || !source.storage_path)) {
        const drive = driveLink(source.source_url)
        const target = drive?.exportUrl ?? source.source_url

        let got
        try {
          got = await fetchDocument(target)
        } catch (e) {
          const msg = e instanceof FetchError
            ? e.message
            : `That link could not be read (${(e as Error).message}).`
          await db.rpc('advance_import_job', {
            target_job: jobId, new_status: 'failed', p_error: msg,
          })
          return json({ error: 'fetch_failed', message: msg }, 422)
        }

        // Nothing has changed since last time: skip the work. Re-chunking and
        // re-embedding an unchanged page is money spent to arrive back where
        // we started, and on a weekly habit that adds up.
        if (job.refetch && source.content_hash === got.hash && source.chunk_count > 0) {
          await db.from('knowledge_sources')
            .update({ fetched_at: new Date().toISOString(), status: 'ready' })
            .eq('id', source.id)
          await db.rpc('advance_import_job', {
            target_job: jobId, new_status: 'done',
            p_note: `Checked ${hostLabel(source.source_url)} — the page has not changed.`,
          })
          return json({ done: true, unchanged: true })
        }

        const extension = drive?.extension ?? got.extension
        const fileName = storageNameFor(source.source_url, extension)
        const path = source.storage_path ?? `${job.account_id}/${source.id}/${fileName}`

        const { error: upErr } = await db.storage.from('knowledge').upload(
          path, new Blob([got.bytes], { type: got.contentType }),
          { contentType: got.contentType, upsert: true },
        )
        if (upErr) throw upErr

        // A refresh replaces the text, so the old chunks have to go — leaving
        // them would mix two versions of the page in one source and answer
        // with both.
        if (job.refetch && source.chunk_count > 0) {
          const { error: delErr } = await db
            .from('knowledge_chunks').delete().eq('source_id', source.id)
          if (delErr) throw delErr
        }

        await db.from('knowledge_sources').update({
          storage_path: path,
          file_name: fileName,
          file_size: got.bytes.length,
          mime_type: got.contentType,
          content_hash: got.hash,
          fetched_at: new Date().toISOString(),
        }).eq('id', source.id)

        source.storage_path = path
        source.file_name = fileName
        source.mime_type = got.contentType
      }

      if (!source.storage_path) throw new Error('this source has no file attached')

      const { data: blob, error: dlErr } = await db
        .storage.from('knowledge').download(source.storage_path)
      if (dlErr || !blob) {
        // The commonest cause by far: the signed URL was minted but the browser
        // never finished the upload. Say that, rather than "not found".
        await db.rpc('advance_import_job', {
          target_job: jobId, new_status: 'failed',
          p_error: 'The file was never uploaded, or has been removed from storage. ' +
                   'Try uploading it again.',
        })
        return json({ error: 'file_missing' }, 404)
      }

      let parsed
      try {
        parsed = await extractDocument(
          new Uint8Array(await blob.arrayBuffer()), source.file_name, source.mime_type,
          // A fetched web page is mostly not the article. Told that this came
          // from a link, the extractor drops navigation and footers and, where
          // the page says so, keeps only its <main> or <article>.
          { fromWeb: Boolean(source.source_url) },
        )
      } catch (e) {
        const msg = e instanceof ExtractError
          ? e.message
          : `That file could not be read (${(e as Error).message}).`
        await db.rpc('advance_import_job', {
          target_job: jobId, new_status: 'failed', p_error: msg,
        })
        return json({ error: 'unreadable', message: msg }, 422)
      }

      const chunks = chunkText(parsed.text, { title: source.title })
      if (chunks.length === 0) {
        await db.rpc('advance_import_job', {
          target_job: jobId, new_status: 'failed',
          p_error: 'No readable passages were found in that file.',
        })
        return json({ error: 'nothing_to_index' }, 422)
      }

      await db.rpc('advance_import_job', {
        target_job: jobId, new_status: 'chunking',
        p_total: chunks.length, p_note: parsed.note,
      })
      await db.from('knowledge_sources').update({
        parse_note: parsed.note,
        source_format: parsed.format,
        token_count: parsed.tokens,
        // The page's own <title> beats one guessed from the URL — but only
        // where the title WAS guessed. Renaming a source someone has named
        // themselves is the kind of helpfulness that reads as a bug.
        ...(parsed.title && source.title_auto
          ? { title: parsed.title.slice(0, 200), title_auto: false }
          : {}),
      }).eq('id', source.id)

      // Upsert, not insert: a slice that dies here is re-run from the top, and
      // the same file always produces the same chunks at the same ordinals.
      let stored = 0
      for (let i = 0; i < chunks.length; i += CHUNK_INSERT_BATCH) {
        const rows = chunks.slice(i, i + CHUNK_INSERT_BATCH).map((c) => ({
          source_id: source.id,
          account_id: job.account_id,
          ordinal: c.ordinal,
          reference: c.reference,
          content: c.content,
          token_count: c.tokenCount,
          book: c.book ?? null,
          chapter: c.chapter ?? null,
          verse_start: c.verseStart ?? null,
          verse_end: c.verseEnd ?? null,
        }))
        const { error } = await db
          .from('knowledge_chunks')
          .upsert(rows, { onConflict: 'source_id,ordinal' })
        if (error) throw error

        stored += rows.length
        await db.rpc('advance_import_job', { target_job: jobId, p_stored: stored })
      }

      await recordUsage(db, job.account_id, 'document_imports', 1)

      // No embedding key: the text is in and searchable by words. That is a
      // real, supported state, not a failure — say it in the note and finish.
      if (!cfg) {
        await db.rpc('advance_import_job', {
          target_job: jobId, new_status: 'done', p_stored: stored,
          p_note: `${parsed.note} No embedding key is configured, so this text is ` +
                  'searchable by words rather than by meaning.',
        })
        return json({ done: true, chunks: stored, embedded: 0 })
      }

      await db.rpc('advance_import_job', { target_job: jobId, new_status: 'embedding' })
      await handOff(jobId)
      return json({ phase: 'stored', chunks: stored, continuing: true })
    }

    // ── Phase two: embeddings, resumable ─────────────────────────────────────
    if (job.status === 'embedding') {
      if (!cfg) {
        await db.rpc('advance_import_job', { target_job: jobId, new_status: 'done' })
        return json({ done: true })
      }

      let embedded = job.embedded_chunks
      let lastOrdinal = 0

      while (Date.now() < deadline) {
        // "Which chunks have no embedding yet" IS the cursor. Keeping it in
        // the data rather than in a counter means a crash mid-batch cannot
        // skip a chunk, and re-running a slice cannot embed one twice.
        const { data: pending, error: pendErr } = await db
          .from('knowledge_chunks')
          .select('ordinal, reference, content')
          .eq('source_id', job.source_id)
          .is('embedding', null)
          .order('ordinal', { ascending: true })
          .limit(EMBED_WINDOW)
        if (pendErr) throw pendErr

        if (!pending || pending.length === 0) {
          const { data: countRow } = await db
            .from('knowledge_chunks')
            .select('ordinal', { count: 'exact', head: true })
            .eq('source_id', job.source_id)

          await db.rpc('advance_import_job', {
            target_job: jobId, new_status: 'done',
            p_embedded: embedded, p_cursor: lastOrdinal,
          })
          return json({ done: true, embedded, chunks: (countRow as unknown as number) ?? undefined })
        }

        const texts = pending.map((c) =>
          `${c.reference ? c.reference + ' — ' : ''}${c.content}`)
        const batches = batchTexts(texts)

        let offset = 0
        for (const batch of batches) {
          try {
            const { vectors } = await embedBatch(batch, cfg, req.signal)
            const slice = pending.slice(offset, offset + batch.length)

            // ONE statement for the whole batch. The version of this that
            // updated a row at a time is why a Bible could never finish.
            const { error: setErr } = await db.rpc('set_chunk_embeddings', {
              target_source: job.source_id,
              ords: slice.map((c) => c.ordinal),
              vecs: vectors.map((v) => toVectorLiteral(v)),
            })
            if (setErr) throw setErr

            embedded += slice.length
            lastOrdinal = slice[slice.length - 1]?.ordinal ?? lastOrdinal
            offset += batch.length
          } catch (e) {
            const err = e as EmbedError
            // Keep everything that landed. Half a text embedded still answers
            // better than none, and the rest is retryable because the unfilled
            // rows are still null.
            const note =
              `Indexed ${embedded} of ${job.total_chunks} passages by meaning before the ` +
              `embedding service stopped (${err.message}). The rest are searchable by words.`
            console.error('[knowledge-ingest] embedding failed:', err.message, err.body ?? '')
            await db.rpc('advance_import_job', {
              target_job: jobId, new_status: 'done',
              p_embedded: embedded, p_note: note,
            })
            return json({ done: true, embedded, note })
          }
        }

        await db.rpc('advance_import_job', {
          target_job: jobId, p_embedded: embedded, p_cursor: lastOrdinal,
        })
      }

      // Out of time, not out of work.
      await handOff(jobId)
      return json({ phase: 'embedding', embedded, continuing: true })
    }

    return json({ claimed: true, status: job.status })
  } catch (err) {
    console.error('[knowledge-ingest]', err)
    if (jobId) {
      await db.rpc('advance_import_job', {
        target_job: jobId, new_status: 'failed',
        p_error: String((err as Error).message ?? err).slice(0, 500),
      }).catch(() => { /* the original error is the one that matters */ })
    }
    return json({ error: 'ingest_failed', message: (err as Error).message }, 500)
  }
})
