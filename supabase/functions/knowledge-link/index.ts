// supabase/functions/knowledge-link/index.ts
//
// Adding a page or a shared Drive file by its link.
//
// Deliberately thin. All this does is decide whether the link is one we are
// willing to fetch, work out where it really points, and queue the same job an
// upload queues. The fetching happens in the worker, where it can be retried,
// resumed and cancelled like everything else — doing it here would mean a
// 20-second request that has to succeed in one go, which is the shape of
// problem this whole feature was rebuilt to get away from.

import {
  serviceClient, userFromRequest, accountIdForUser,
} from '../_shared/entitlements.ts'
import { checkUrl, driveLink, hostLabel } from '../_shared/knowledge/url.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

/** A readable title from a URL, until the fetch finds the page's real one. */
function provisionalTitle(url: string): string {
  try {
    const u = new URL(url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    if (!last) return hostLabel(url)
    const stem = decodeURIComponent(last).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
    return stem ? stem[0].toUpperCase() + stem.slice(1) : hostLabel(url)
  } catch {
    return 'A linked page'
  }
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
    const input = typeof body.url === 'string' ? body.url : ''

    // ── Is this a link we will fetch? ────────────────────────────────────────
    const check = checkUrl(input)
    if (!check.ok) return json({ error: 'bad_url', message: check.reason }, 400)
    const url = check.url!

    // A Drive folder is the one case worth naming specifically, because the
    // person has done nothing wrong and "that link cannot be read" would be
    // both true and useless.
    const drive = driveLink(url)
    if (drive?.kind === 'folder') {
      return json({ error: 'drive_folder', message: drive.reason }, 400)
    }

    // The address actually fetched. For a Google file that is the export
    // endpoint — the /edit URL serves an application, not a document.
    const fetchUrl = drive?.exportUrl ?? url

    // ── Already here? ────────────────────────────────────────────────────────
    // A warning rather than a refusal: the same page indexed twice under two
    // titles is odd but not wrong, and refusing it is a rule nobody asked for.
    const { data: existing } = await db
      .from('knowledge_sources')
      .select('id, title')
      .eq('account_id', accountId)
      .eq('source_url', url)
      .maybeSingle()

    if (existing && body.allowDuplicate !== true) {
      return json({
        error: 'already_linked',
        message: `That link is already in your library as “${existing.title}”. ` +
                 'Refresh it instead, or add it again if you meant to.',
        source_id: existing.id,
      }, 409)
    }

    // ── Room for it? ─────────────────────────────────────────────────────────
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

    // ── The source, and the job that will fetch it ───────────────────────────
    const chosen = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 200)
      : null
    const title = chosen ?? provisionalTitle(url)

    const { data: source, error: srcErr } = await db
      .from('knowledge_sources')
      .insert({
        account_id: accountId,
        user_id: user.id,
        title,
        kind: typeof body.kind === 'string' ? body.kind : 'text',
        tradition: typeof body.tradition === 'string' ? body.tradition : null,
        edition: typeof body.edition === 'string' ? body.edition : null,
        author: typeof body.author === 'string' ? body.author : null,
        license_note: typeof body.license_note === 'string' ? body.license_note : null,
        source_url: url,
        source_origin: 'link',
        // Only a guessed title may be replaced by the page's own.
        title_auto: chosen === null,
        source_format: drive?.extension ?? null,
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

    const { data: job, error: jobErr } = await db
      .from('knowledge_import_jobs')
      .insert({
        account_id: accountId, user_id: user.id, source_id: source.id,
        status: 'queued', refetch: true,
      })
      .select().single()
    if (jobErr) {
      await db.from('knowledge_sources').delete().eq('id', source.id)
      throw jobErr
    }

    const ingest = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/knowledge-ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
      },
      body: JSON.stringify({ jobId: job.id, internal: true }),
    }).catch((e) => console.error('[knowledge-link] could not start the worker:', e.message))

    const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime
    if (rt?.waitUntil) rt.waitUntil(ingest)
    else await ingest

    return json({
      source_id: source.id,
      job_id: job.id,
      title,
      host: hostLabel(url),
      drive: drive?.kind ?? null,
      fetch_url: fetchUrl === url ? undefined : fetchUrl,
    })
  } catch (err) {
    console.error('[knowledge-link]', err)
    return json({ error: 'link_failed', message: (err as Error).message }, 500)
  }
})
