// supabase/functions/byok-keys/index.ts
//
// The only way in or out of byok_keys.
//
// Both tables are closed to every browser role, so this function is the entire
// API. Three rules it exists to keep:
//
//   1. A key is encrypted here, before it reaches the database. The database
//      never holds a plaintext key.
//   2. A key is NEVER returned. `list` gives back the provider, a label and
//      the last four characters — enough to tell two keys apart, and nothing
//      an attacker with a stolen session could spend.
//   3. A key is tested against the provider before it is saved. A key that is
//      stored and then fails on the user's first message looks like our bug.

import {
  serviceClient, userFromRequest, accountIdForUser,
} from '../_shared/entitlements.ts'
import {
  BYOK_PROVIDERS, aadFor, checkApiKeyFormat, checkBaseUrl,
  describeKeyFailure, encryptKey, isValidModelId, keyHint,
} from '../_shared/byok.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

/**
 * Does the provider accept this key, and can it list models?
 *
 * A list call rather than a completion: it costs nothing, works on every
 * provider here, and answers the question being asked — is this key live.
 */
async function verifyKey(
  adapter: string, baseUrl: string, apiKey: string,
): Promise<{ ok: boolean; status?: number; models?: string[] }> {
  const root = baseUrl.replace(/\/$/, '')
  const anthropic = adapter === 'anthropic'
  const url = anthropic ? `${root}/v1/models?limit=100` : `${root}/models`
  const headers: Record<string, string> = anthropic
    ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    : { authorization: `Bearer ${apiKey}` }

  let res: Response
  try {
    res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    // Unreachable, or not an API at all. Treated as a bad gateway rather than
    // a bad key — the distinction is what the person needs in order to fix it.
    return { ok: false, status: 502 }
  }

  if (!res.ok) return { ok: false, status: res.status }

  const body = await res.json().catch(() => ({})) as { data?: Array<{ id?: string }> }
  const models = (body.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => isValidModelId(id))
    .sort()

  return { ok: true, models }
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
    const action = typeof body.action === 'string' ? body.action : ''

    // ── What they have ───────────────────────────────────────────────────────
    if (action === 'list') {
      const [{ data: keys }, { data: selection }] = await Promise.all([
        db.from('byok_keys')
          .select('id, provider, label, key_hint, status, last_error, last_verified_at, base_url, created_at')
          .eq('account_id', accountId)
          .order('created_at', { ascending: true }),
        db.from('byok_selection').select('*').eq('account_id', accountId).maybeSingle(),
      ])

      return json({
        keys: keys ?? [],
        selection: selection ?? null,
        providers: Object.values(BYOK_PROVIDERS),
      })
    }

    // ── Add or replace one ───────────────────────────────────────────────────
    if (action === 'save') {
      const masterKey = Deno.env.get('BYOK_ENCRYPTION_KEY')
      if (!masterKey) {
        // Loud, and refused: storing an unencrypted key "for now" is how a
        // plaintext key column outlives everyone who remembers why.
        console.error('[byok-keys] BYOK_ENCRYPTION_KEY is not set')
        return json({ error: 'byok_unavailable', message: 'Key storage is not configured on this server.' }, 503)
      }

      const providerId = typeof body.provider === 'string' ? body.provider : ''
      const provider = BYOK_PROVIDERS[providerId]
      if (!provider) return json({ error: 'unknown_provider', provider: providerId }, 400)

      const keyCheck = checkApiKeyFormat(body.api_key)
      if (!keyCheck.ok) return json({ error: 'bad_key', message: keyCheck.reason }, 400)

      // The adapter and the address come from our catalog, never the request —
      // otherwise a crafted call could have a stored key posted anywhere.
      let baseUrl = provider.baseUrl
      if (!baseUrl) {
        const urlCheck = checkBaseUrl(body.base_url)
        if (!urlCheck.ok) return json({ error: 'bad_base_url', message: urlCheck.reason }, 400)
        baseUrl = urlCheck.url!
      }

      const verified = await verifyKey(provider.adapter, baseUrl, keyCheck.key!)
      if (!verified.ok) {
        return json({
          error: 'key_rejected',
          status: verified.status,
          message: describeKeyFailure(verified.status ?? 502, provider.name),
        }, 400)
      }

      const ciphertext = await encryptKey(
        keyCheck.key!, masterKey, aadFor(accountId, provider.id),
      )

      const label = typeof body.label === 'string' && body.label.trim()
        ? body.label.trim().slice(0, 80)
        : null

      const { data: saved, error } = await db.from('byok_keys').upsert({
        account_id: accountId,
        provider: provider.id,
        adapter: provider.adapter,
        base_url: baseUrl,
        label,
        key_ciphertext: ciphertext,
        key_hint: keyHint(keyCheck.key!),
        status: 'active',
        last_error: null,
        last_verified_at: new Date().toISOString(),
      }, { onConflict: 'account_id,provider' })
        .select('id, provider, label, key_hint, status, base_url')
        .single()

      if (error) throw error

      return json({ key: saved, models: verified.models ?? [] })
    }

    // ── Which models it offers ───────────────────────────────────────────────
    // Re-verifies on the way past, so a key revoked at the provider shows as
    // rejected the moment someone opens the page rather than mid-conversation.
    if (action === 'models') {
      const masterKey = Deno.env.get('BYOK_ENCRYPTION_KEY')
      if (!masterKey) return json({ error: 'byok_unavailable' }, 503)

      const keyId = typeof body.key_id === 'string' ? body.key_id : ''
      const { data: row } = await db.from('byok_keys')
        .select('id, provider, adapter, base_url, key_ciphertext')
        .eq('account_id', accountId)
        .eq('id', keyId)
        .maybeSingle()

      if (!row) return json({ error: 'key_not_found' }, 404)

      const { decryptKey } = await import('../_shared/byok.ts')
      let apiKey: string
      try {
        apiKey = await decryptKey(row.key_ciphertext, masterKey, aadFor(accountId, row.provider))
      } catch {
        return json({ error: 'unreadable', message: 'That key could not be read. Enter it again.' }, 400)
      }

      const verified = await verifyKey(row.adapter, row.base_url, apiKey)
      if (!verified.ok) {
        const refused = verified.status === 401 || verified.status === 403
        if (refused) {
          await db.from('byok_keys')
            .update({ status: 'rejected', last_error: `Rejected by provider (${verified.status})` })
            .eq('id', row.id)
        }
        return json({
          error: 'key_rejected',
          status: verified.status,
          message: describeKeyFailure(
            verified.status ?? 502, BYOK_PROVIDERS[row.provider]?.name ?? row.provider,
          ),
        }, 400)
      }

      await db.from('byok_keys')
        .update({ status: 'active', last_error: null, last_verified_at: new Date().toISOString() })
        .eq('id', row.id)

      return json({ models: verified.models ?? [] })
    }

    // ── What answers chat, and what runs agents ──────────────────────────────
    if (action === 'select') {
      const surface = body.surface === 'agent' ? 'agent' : 'chat'
      const keyId = body.key_id === null ? null : String(body.key_id ?? '')
      const model = body.model === null ? null : body.model

      // Clearing the agent choice is meaningful — it falls back to chat's.
      if (keyId === null || model === null) {
        if (surface === 'chat') {
          return json({ error: 'chat_selection_required', message: 'Chat needs a key and a model.' }, 400)
        }
        const { error } = await db.from('byok_selection').upsert({
          account_id: accountId, agent_key_id: null, agent_model: null,
        }, { onConflict: 'account_id' })
        if (error) throw error
        return json({ ok: true })
      }

      if (!isValidModelId(model)) return json({ error: 'bad_model' }, 400)

      // The key must be this account's. Without this check a guessed id would
      // point a selection at somebody else's row — the decrypt would fail
      // (the AAD binds account and provider), but it is not a request worth
      // letting through on that technicality.
      const { data: key } = await db.from('byok_keys')
        .select('id').eq('account_id', accountId).eq('id', keyId).maybeSingle()
      if (!key) return json({ error: 'key_not_found' }, 404)

      const patch = surface === 'agent'
        ? { agent_key_id: keyId, agent_model: model }
        : { chat_key_id: keyId, chat_model: model }

      const { error } = await db.from('byok_selection')
        .upsert({ account_id: accountId, ...patch }, { onConflict: 'account_id' })
      if (error) throw error

      return json({ ok: true })
    }

    // ── Remove one ───────────────────────────────────────────────────────────
    if (action === 'delete') {
      const keyId = String(body.key_id ?? '')
      // Scoped to the account: a key id from another account deletes nothing.
      const { error } = await db.from('byok_keys')
        .delete().eq('account_id', accountId).eq('id', keyId)
      if (error) throw error
      // The selection's foreign keys are ON DELETE SET NULL, so a deleted key
      // leaves the account with no chat model rather than a dangling one.
      return json({ ok: true })
    }

    return json({ error: 'unknown_action', action }, 400)
  } catch (err) {
    console.error('[byok-keys]', err)
    return json({ error: 'internal_error' }, 500)
  }
})
