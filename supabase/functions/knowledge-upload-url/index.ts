// supabase/functions/knowledge-upload-url/index.ts
//
// Ask permission to upload a file, and get somewhere to put it.
//
// WHY THE BROWSER DOES NOT UPLOAD DIRECTLY. Storage policies can express "this
// account may write here", but they cannot express "this plan allows a 20MB
// file". If the browser held a general write grant, the size limit would be a
// number the client was politely asked to respect — and the cost of ignoring
// it is an embedding bill, so it would be ignored.
//
// So the flow is: ask here, get a one-shot signed URL for one exact path, and
// upload to that. The source row and its job are created at the same moment,
// which also means a file can never arrive in storage with nothing pointing at
// it.

import {
  serviceClient, userFromRequest, accountIdForUser,
} from '../_shared/entitlements.ts'
import { detectFormat } from '../_shared/knowledge/parse.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

const mb = (n: number) => `${(n / 1_048_576).toFixed(n < 10_485_760 ? 1 : 0)}MB`

/** Keep a filename recognisable, but never let it escape its folder. */
function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'upload'
  return base.replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 120) || 'upload'
}

/** A sensible title from a filename, when the person did not type one. */
function titleFromName(name: string): string {
  const stem = safeName(name).replace(/\.[^.]+$/, '')
  const spaced = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : 'Untitled'
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const user = await userFromRequest(req)
    if (!user) return json({ error: 'unauthorized' }, 401)

    const db = serviceClient()
    const accountId = await accountIdForUser(db, user.id)
    if (!accountId) return json({ error: 'no_account' }, 403)

    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const fileName = typeof body.fileName === 'string' ? body.fileName : ''
    const fileSize = Number(body.fileSize ?? 0)
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : ''

    if (!fileName) return json({ error: 'file_name_required' }, 400)
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
      return json({ error: 'file_size_required' }, 400)
    }

    const format = detectFormat(fileName, mimeType)
    if (format === 'unknown') {
      return json({
        error: 'unsupported_format',
        message: `${safeName(fileName)} is not a format this can read. ` +
                 'Supported files are .txt, .md, .csv, .tsv, .json, .html, .xml, ' +
                 '.docx, .epub and .pdf.',
      }, 415)
    }

    // ── What this plan allows ────────────────────────────────────────────────
    const { data: allowance, error: allowErr } = await db
      .rpc('knowledge_upload_allowance', { target_account: accountId })
      .single()
    if (allowErr) throw allowErr

    const { plan, max_bytes, sources_used, sources_allowed } =
      allowance as { plan: string; max_bytes: number; sources_used: number; sources_allowed: number }

    if (fileSize > max_bytes) {
      return json({
        error: 'file_too_large',
        message: `${safeName(fileName)} is ${mb(fileSize)}. The ${plan} plan takes files ` +
                 `up to ${mb(max_bytes)} — either split it into volumes, or upgrade.`,
        plan, max_bytes,
      }, 413)
    }

    if (sources_used >= sources_allowed) {
      return json({
        error: 'upgrade_required',
        message: `The ${plan} plan holds ${sources_allowed} ` +
                 `text${sources_allowed === 1 ? '' : 's'} in the knowledge base. ` +
                 'Remove one, or upgrade to add more.',
        plan,
      }, 402)
    }

    // ── The source row, created first so the file has an owner ───────────────
    const title = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 200)
      : titleFromName(fileName)

    const { data: source, error: srcErr } = await db
      .from('knowledge_sources')
      .insert({
        account_id: accountId,
        user_id: user.id,
        title,
        tradition: typeof body.tradition === 'string' ? body.tradition : null,
        kind: typeof body.kind === 'string' ? body.kind : 'text',
        edition: typeof body.edition === 'string' ? body.edition : null,
        author: typeof body.author === 'string' ? body.author : null,
        license_note: typeof body.license_note === 'string' ? body.license_note : null,
        file_name: safeName(fileName),
        file_size: fileSize,
        mime_type: mimeType || null,
        source_format: format,
        // 'queued', not 'ready'. Search reads ready sources only, so a file
        // that is still uploading cannot answer with nothing.
        status: 'queued',
      })
      .select()
      .single()

    if (srcErr) {
      const hint = (srcErr as { hint?: string }).hint
      if (hint === 'upgrade_required') {
        return json({ error: 'upgrade_required', message: srcErr.message, plan }, 402)
      }
      throw srcErr
    }

    // ── Somewhere to put it ──────────────────────────────────────────────────
    // The account id leads the path so one storage policy covers every object;
    // the source id keeps two files of the same name apart.
    const path = `${accountId}/${source.id}/${safeName(fileName)}`

    const { data: signed, error: signErr } = await db
      .storage.from('knowledge').createSignedUploadUrl(path)

    if (signErr) {
      // No orphan rows: if there is nowhere to put the file, there is no source.
      await db.from('knowledge_sources').delete().eq('id', source.id)
      throw signErr
    }

    await db.from('knowledge_sources').update({ storage_path: path }).eq('id', source.id)

    // ── The job that will do the work ────────────────────────────────────────
    const { data: job, error: jobErr } = await db
      .from('knowledge_import_jobs')
      .insert({
        account_id: accountId, user_id: user.id, source_id: source.id, status: 'queued',
      })
      .select()
      .single()

    if (jobErr) {
      await db.from('knowledge_sources').delete().eq('id', source.id)
      throw jobErr
    }

    return json({
      source_id: source.id,
      job_id: job.id,
      path,
      token: signed.token,
      title,
      format,
      plan,
    })
  } catch (err) {
    console.error('[knowledge-upload-url]', err)
    return json({ error: 'upload_url_failed', message: (err as Error).message }, 500)
  }
})
