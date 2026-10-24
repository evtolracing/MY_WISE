// supabase/functions/admin/index.ts
//
// Grant, revoke and tune forever passes. Every action re-checks is_admin()
// server-side — hiding a route in the client is not access control.
//
// Actions:
//   list_accounts   { search?, limit? }
//   list_grants     {}
//   grant           { email, plan?, limits?, expires_at?, note? }
//   revoke          { grant_id }
//   set_limits      { account_id, limits }   per-account override, merged over the plan
//   list_models     {}
//   set_provider    { id, enabled?, base_url?, ... }
//   add_provider    { id, display_name, adapter, base_url, secret_name }
//   delete_provider { id }                   custom providers with no models only
//   set_surface_model { surface, model|null }
//   set_surface_fallbacks { surface, models: string[] }   tried in order after the model
//   set_billing_mode  { mode, reference_model?, tier_multipliers? }
//   test_model      { model }                really calls it, and quarantines a dead one

import {
  serviceClient,
  userFromRequest,
} from '../_shared/entitlements.ts'
import {
  ADAPTERS, isAllowedSecretName, ProviderError, collect,
} from '../_shared/providers/index.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

/**
 * Will this model actually resolve if a surface is pointed at it? Checked here
 * rather than left to fall back silently, so an admin is not left believing a
 * switch worked. Returns the response to send, or null when it is fine.
 */
async function surfaceModelProblem(
  db: ReturnType<typeof serviceClient>,
  model: string,
): Promise<Response | null> {
  const { data: rows } = await db
    .from('model_prices')
    .select('model, active, supports_tools, provider_id, providers(enabled)')
    .eq('model', model)
    .maybeSingle()

  if (!rows) return json({ error: 'unknown_model', model }, 400)
  if (!rows.active) return json({ error: 'model_inactive', model }, 400)
  if (rows.supports_tools === false) {
    return json({
      error: 'model_lacks_tools',
      message: 'This model cannot call tools, and both chat and agents need them.',
    }, 400)
  }
  const provider = rows.providers as { enabled?: boolean } | null
  if (!provider?.enabled) {
    return json({ error: 'provider_disabled', provider: rows.provider_id }, 400)
  }
  return null
}

// What the provider triggers raise, in words an admin can act on.
const PROVIDER_DB_HINTS: Record<string, string> = {
  insecure_base_url: 'A provider URL must be https.',
  base_url_not_allowed:
    'That address is not allowed. Built-in providers are limited to reviewed hosts; ' +
    'a custom provider needs a public https domain name (no IP address, port or credentials).',
  secret_name_in_use:
    'That secret name is already used by another provider. Give this provider its own ' +
    'secret (for example GROQ_API_KEY) so its key is never sent to a different host.',
  custom_immutable: 'That cannot be changed.',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const user = await userFromRequest(req)
    if (!user) return json({ error: 'unauthorized' }, 401)

    const db = serviceClient()

    const { data: isAdmin } = await db.rpc('is_admin', { target_user: user.id })
    if (!isAdmin) return json({ error: 'forbidden' }, 403)

    const { action, ...args } = await req.json()

    switch (action) {
      case 'list_accounts': {
        let q = db
          .from('admin_accounts')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(Math.min(Number(args.limit) || 100, 500))

        if (args.search) q = q.ilike('email', `%${args.search}%`)

        const { data, error } = await q
        if (error) throw error
        return json({ accounts: data })
      }

      case 'list_grants': {
        const { data, error } = await db
          .from('admin_grants')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500)
        if (error) throw error
        return json({ grants: data })
      }

      case 'grant': {
        if (!args.email) return json({ error: 'email_required' }, 400)

        const email = String(args.email).trim().toLowerCase()

        const { data: grant, error } = await db
          .from('admin_grants')
          .insert({
            email,
            plan: args.plan ?? 'pro',
            limits: args.limits ?? null,
            expires_at: args.expires_at ?? null,   // null = forever
            note: args.note ?? null,
            granted_by: user.id,
          })
          .select()
          .single()

        if (error) {
          if (error.code === '23505') {
            return json({ error: 'grant_exists', message: 'That address already has a live grant.' }, 409)
          }
          throw error
        }

        // If the account already exists, apply it now rather than waiting for a
        // signup that already happened.
        const { data: existingAccountId } = await db.rpc('account_id_for_email', {
          target_email: email,
        })

        if (existingAccountId) {
          await db.from('entitlements').upsert(
            {
              account_id: existingAccountId,
              plan: grant.plan,
              source: 'admin_grant',
              status: 'active',
              limits: grant.limits,
              expires_at: grant.expires_at,
              note: grant.note,
            },
            { onConflict: 'account_id,source' },
          )

          await db.from('admin_grants')
            .update({ claimed_at: new Date().toISOString(), account_id: existingAccountId })
            .eq('id', grant.id)
        }

        return json({ grant, applied: !!existingAccountId })
      }

      case 'revoke': {
        if (!args.grant_id) return json({ error: 'grant_id_required' }, 400)

        const { data: grant, error } = await db
          .from('admin_grants')
          .update({ revoked_at: new Date().toISOString() })
          .eq('id', args.grant_id)
          .select()
          .single()

        if (error) throw error

        if (grant?.account_id) {
          // Mark the entitlement revoked rather than deleting it: the account
          // may still have a Stripe subscription that should now take over.
          await db.from('entitlements')
            .update({ status: 'revoked' })
            .eq('account_id', grant.account_id)
            .eq('source', 'admin_grant')
        }

        return json({ grant })
      }

      case 'set_limits': {
        if (!args.account_id) return json({ error: 'account_id_required' }, 400)

        // Overrides attach to whichever entitlement is currently winning, so a
        // tuned limit follows the account rather than a particular source.
        const { data: ent } = await db.rpc('effective_entitlement', {
          target_account: args.account_id,
        })
        const source = (Array.isArray(ent) ? ent[0] : ent)?.source ?? 'free'

        const { data, error } = await db
          .from('entitlements')
          .update({ limits: args.limits ?? null })
          .eq('account_id', args.account_id)
          .eq('source', source)
          .select()
          .single()

        if (error) throw error
        return json({ entitlement: data })
      }

      // ── Pricing ────────────────────────────────────────────────────────────

      case 'get_billing_settings': {
        const [settings, prices, packs] = await Promise.all([
          db.from('billing_settings').select('*').eq('id', true).maybeSingle(),
          db.from('model_prices').select('*').order('model'),
          db.from('credit_packs').select('*').order('sort_order'),
        ])
        return json({
          settings: settings.data,
          model_prices: prices.data ?? [],
          credit_packs: packs.data ?? [],
        })
      }

      case 'set_billing_settings': {
        const patch: Record<string, unknown> = {}

        if (args.markup_pct !== undefined) {
          const m = Number(args.markup_pct)
          // The upper bound matters as much as the lower one. markup_pct is
          // NUMERIC(6,2), so anything at or above 10000 fails as a raw
          // constraint violation rather than a message anyone can act on —
          // and a stray extra zero on a price control should be refused, not
          // stored. The client caps at 500 too; a client is not a validator.
          if (!Number.isFinite(m) || m < 0 || m > 500) {
            return json({
              error: 'bad_markup',
              message: 'Markup must be between 0 and 500 percent.',
            }, 400)
          }
          // Two decimals, matching the column, so the screen cannot disagree
          // with the invoice.
          patch.markup_pct = Math.round(m * 100) / 100
        }
        for (const key of [
          'default_spend_cap_micros', 'pro_allowance_micros', 'unlimited_allowance_micros',
        ]) {
          if (args[key] !== undefined) {
            const v = Number(args[key])
            if (!Number.isFinite(v) || v < 0) return json({ error: `bad_${key}` }, 400)
            patch[key] = Math.round(v)
          }
        }
        if (Object.keys(patch).length === 0) return json({ error: 'nothing_to_set' }, 400)

        const { data, error } = await db
          .from('billing_settings').update(patch).eq('id', true).select().single()
        if (error) throw error
        return json({ settings: data })
      }

      case 'set_model_price': {
        if (!args.model) return json({ error: 'model_required' }, 400)
        const model = String(args.model)

        const patch: Record<string, unknown> = {}
        for (const key of [
          'display_name', 'input_micros_per_mtok', 'output_micros_per_mtok',
          'cache_write_micros_per_mtok', 'cache_read_micros_per_mtok', 'active',
          // Registry columns. An explicit allowlist rather than a spread of
          // args: this is a service-role write, so anything not named here
          // must not be settable from a request body.
          'provider_id', 'quality_tier', 'supports_tools', 'supports_streaming',
          'context_window', 'price_verified',
          'bill_input_micros_per_mtok', 'bill_output_micros_per_mtok',
        ]) {
          if (args[key] !== undefined) patch[key] = args[key]
        }

        // retired_at is deliberately absent: a provider's retirement date is a
        // fact about the world, not a setting. It belongs in a migration.

        const { data: existing } = await db
          .from('model_prices').select('model').eq('model', model).maybeSingle()

        // UPDATE for a row that exists, INSERT only for a genuinely new one.
        //
        // An upsert looks equivalent and is not. PostgREST sends only the
        // columns present in the body, and Postgres fires BEFORE INSERT
        // triggers on that partial tuple — where every omitted column takes its
        // DEFAULT. price_verified defaults to false, so `{ model, active: true }`
        // was rejected as unverified even for a model verified long ago, and
        // the Models tab's on switch simply did not work. Switching a model OFF
        // did work, which made mark_model_unavailable() a trap door.
        const { data, error } = existing
          ? await db.from('model_prices').update(patch).eq('model', model).select().single()
          : await db.from('model_prices').insert({ model, ...patch }).select().single()

        if (error) {
          // The guard's hints are the useful part of the message.
          const hint = (error as { hint?: string }).hint
          if (hint === 'model_retired' || hint === 'price_unverified') {
            return json({ error: hint, message: error.message }, 400)
          }
          throw error
        }
        return json({ model_price: data })
      }

      case 'set_account_markup': {
        // null clears the override and puts the account back on the global rate.
        if (!args.account_id) return json({ error: 'account_id_required' }, 400)

        const { data: entRows } = await db.rpc('effective_entitlement', {
          target_account: args.account_id,
        })
        const source = (Array.isArray(entRows) ? entRows[0] : entRows)?.source ?? 'free'

        const { data: existing } = await db
          .from('entitlements').select('limits')
          .eq('account_id', args.account_id).eq('source', source).maybeSingle()

        const limits = { ...(existing?.limits ?? {}) } as Record<string, unknown>
        if (args.markup_pct === null) delete limits.markup_pct
        else {
          const m = Number(args.markup_pct)
          if (!Number.isFinite(m) || m < 0) return json({ error: 'bad_markup' }, 400)
          limits.markup_pct = m
        }

        const { data, error } = await db
          .from('entitlements')
          .update({ limits: Object.keys(limits).length ? limits : null })
          .eq('account_id', args.account_id).eq('source', source)
          .select().single()
        if (error) throw error
        return json({ entitlement: data })
      }

      // ── Credits ────────────────────────────────────────────────────────────

      case 'grant_credits': {
        if (!args.account_id) return json({ error: 'account_id_required' }, 400)
        const micros = Math.round(Number(args.micros))
        if (!Number.isFinite(micros) || micros <= 0) return json({ error: 'bad_amount' }, 400)

        const { data, error } = await db.rpc('add_credits', {
          target_account: args.account_id,
          micros,
          kind: 'grant',
          external_id: `admin:${user.id}:${Date.now()}`,
          note: args.note ?? 'Granted by admin',
        })
        if (error) throw error
        return json({ purchased_micros: data })
      }

      case 'get_credit_balance': {
        if (!args.account_id) return json({ error: 'account_id_required' }, 400)
        const { data, error } = await db.rpc('credit_balance', {
          target_account: args.account_id,
        })
        if (error) throw error
        return json({ balance: Array.isArray(data) ? data[0] : data })
      }

      case 'set_spend_cap': {
        // Admins can move a cap in either direction, unlike the account holder.
        if (!args.account_id) return json({ error: 'account_id_required' }, 400)

        const { data: entRows } = await db.rpc('effective_entitlement', {
          target_account: args.account_id,
        })
        const source = (Array.isArray(entRows) ? entRows[0] : entRows)?.source ?? 'free'

        const { data: existing } = await db
          .from('entitlements').select('limits')
          .eq('account_id', args.account_id).eq('source', source).maybeSingle()

        const limits = { ...(existing?.limits ?? {}) } as Record<string, unknown>
        if (args.spend_cap_micros === null) limits.spend_cap_micros = null
        else limits.spend_cap_micros = Math.round(Number(args.spend_cap_micros))

        const { data, error } = await db
          .from('entitlements').update({ limits })
          .eq('account_id', args.account_id).eq('source', source)
          .select().single()
        if (error) throw error
        return json({ entitlement: data })
      }

      // ── Margin ─────────────────────────────────────────────────────────────

      // ── Model registry ────────────────────────────────────────────────────

      case 'list_models': {
        const [{ data: models, error: mErr }, { data: providers, error: pErr }] =
          await Promise.all([
            db.from('admin_models').select('*').order('provider_id').order('model'),
            db.from('providers').select('*').order('display_name'),
          ])
        if (mErr) throw mErr
        if (pErr) throw pErr

        const { data: settings } = await db
          .from('billing_settings')
          .select('billing_mode, reference_model, chat_model, agent_model, tier_multipliers, markup_pct')
          .single()

        const { data: fallbackRows } = await db
          .from('surface_fallbacks')
          .select('surface, position, model')
          .order('position')
        const fallbacks: Record<string, string[]> = { chat: [], agent: [] }
        for (const r of fallbackRows ?? []) fallbacks[r.surface as string]?.push(r.model as string)

        // providers rows carry secret_name, which is a NAME, not a secret —
        // but the admin UI shows whether the key is actually present, and only
        // the server can know that.
        const withKeyStatus = (providers ?? []).map((p: Record<string, unknown>) => ({
          ...p,
          key_present: Boolean(Deno.env.get(String(p.secret_name))),
        }))

        return json({
          models: models ?? [],
          providers: withKeyStatus,
          settings,
          fallbacks,
          adapters: Object.keys(ADAPTERS),
        })
      }

      case 'add_provider': {
        const id = String(args.id ?? '').trim().toLowerCase()
        if (!/^[a-z][a-z0-9-]{1,30}$/.test(id)) {
          return json({
            error: 'bad_id',
            message: 'The id is lower-case letters, digits and dashes, starting with a letter.',
          }, 400)
        }
        const displayName = String(args.display_name ?? '').trim()
        if (!displayName || displayName.length > 60) {
          return json({ error: 'bad_display_name', message: 'Give it a name of up to 60 characters.' }, 400)
        }
        const adapter = String(args.adapter ?? '')
        if (!ADAPTERS[adapter]) {
          return json({ error: 'unknown_adapter', message: `Adapter must be one of: ${Object.keys(ADAPTERS).join(', ')}.` }, 400)
        }
        const baseUrl = String(args.base_url ?? '').trim().replace(/\/+$/, '')
        if (!/^https:\/\//.test(baseUrl)) {
          return json({ error: 'insecure_base_url', message: PROVIDER_DB_HINTS.insecure_base_url }, 400)
        }
        const secretName = String(args.secret_name ?? '').trim()
        if (!isAllowedSecretName(secretName)) {
          return json({
            error: 'bad_secret_name',
            message: 'The secret name must look like GROQ_API_KEY: capitals, digits and underscores, ending _API_KEY.',
          }, 400)
        }

        // Always created switched off. Enabling is a separate step that refuses
        // until the secret exists, so a new row never starts failing requests.
        const { data, error } = await db
          .from('providers')
          .insert({
            id, display_name: displayName, adapter, base_url: baseUrl,
            secret_name: secretName, enabled: false, custom: true,
          })
          .select()
          .single()

        if (error) {
          const hint = (error as { hint?: string }).hint
          if (hint && PROVIDER_DB_HINTS[hint]) {
            return json({ error: hint, message: PROVIDER_DB_HINTS[hint] }, 400)
          }
          if ((error as { code?: string }).code === '23505') {
            return json({ error: 'provider_exists', message: `There is already a provider called ${id}.` }, 409)
          }
          throw error
        }
        return json({ provider: data })
      }

      case 'delete_provider': {
        if (!args.id) return json({ error: 'id_required' }, 400)
        const { data: p } = await db
          .from('providers').select('id, custom').eq('id', args.id).maybeSingle()
        if (!p) return json({ error: 'not_found' }, 404)
        // The built-in three are what everything else is documented against.
        if (!p.custom) {
          return json({ error: 'builtin_provider', message: 'Built-in providers can be switched off, not removed.' }, 400)
        }
        const { count } = await db
          .from('model_prices').select('model', { count: 'exact', head: true }).eq('provider_id', args.id)
        if ((count ?? 0) > 0) {
          return json({ error: 'provider_has_models', message: 'Remove or move its models first.' }, 400)
        }
        const { error } = await db.from('providers').delete().eq('id', args.id)
        if (error) throw error
        return json({ ok: true })
      }

      case 'set_provider': {
        if (!args.id) return json({ error: 'id_required' }, 400)

        const row: Record<string, unknown> = {}
        for (const key of ['display_name', 'adapter', 'base_url', 'enabled', 'notes']) {
          if (args[key] !== undefined) row[key] = args[key]
        }

        // base_url is the address an API key gets sent TO, so it is checked
        // here as well as by the database trigger — a clear message beats a
        // raw constraint violation, and defence in depth is cheap for the one
        // field that can exfiltrate a credential.
        if (typeof row.base_url === 'string' && !/^https:\/\//.test(row.base_url)) {
          return json({
            error: 'insecure_base_url',
            message: 'A provider URL must be https — a key sent over http is a published key.',
          }, 400)
        }
        // secret_name is deliberately NOT settable here. It decides which
        // environment variable the edge functions read, and the request body
        // is not where that decision belongs.
        if (Object.keys(row).length === 0) return json({ error: 'nothing_to_update' }, 400)

        // Turning a provider on with no key just fails later, mid-request, on
        // the user's turn. Refuse it now, while someone is looking.
        if (row.enabled === true) {
          const { data: existing } = await db
            .from('providers').select('secret_name').eq('id', args.id).single()
          if (existing && !Deno.env.get(String(existing.secret_name))) {
            return json({
              error: 'missing_key',
              message: `Set the ${existing.secret_name} function secret before enabling this provider.`,
            }, 400)
          }
        }

        const { data, error } = await db
          .from('providers').update(row).eq('id', args.id).select().single()
        if (error) {
          const hint = (error as { hint?: string }).hint
          if (hint && PROVIDER_DB_HINTS[hint]) {
            return json({ error: hint, message: PROVIDER_DB_HINTS[hint] }, 400)
          }
          throw error
        }
        return json({ provider: data })
      }

      case 'set_surface_model': {
        // { surface: 'chat' | 'agent', model: string | null }
        const surface = String(args.surface ?? '')
        if (surface !== 'chat' && surface !== 'agent') {
          return json({ error: 'bad_surface' }, 400)
        }

        const model = args.model === null || args.model === '' ? null : String(args.model)

        if (model) {
          const problem = await surfaceModelProblem(db, model)
          if (problem) return problem
        }

        const column = surface === 'chat' ? 'chat_model' : 'agent_model'
        const { data, error } = await db
          .from('billing_settings')
          .update({ [column]: model })
          .eq('id', true)
          .select(`billing_mode, reference_model, chat_model, agent_model`)
          .single()
        if (error) throw error
        return json({ settings: data })
      }

      case 'set_surface_fallbacks': {
        // { surface: 'chat' | 'agent', models: string[] } — replaces the whole list.
        const surface = String(args.surface ?? '')
        if (surface !== 'chat' && surface !== 'agent') {
          return json({ error: 'bad_surface' }, 400)
        }
        if (!Array.isArray(args.models)) return json({ error: 'models_required' }, 400)

        const models = [...new Set((args.models as unknown[]).map((m) => String(m)))]
        if (models.length > 10) {
          return json({ error: 'too_many', message: 'Ten fallbacks is the most a chain can hold.' }, 400)
        }

        // Checked before anything is written, so a bad entry cannot leave the
        // list half replaced.
        for (const m of models) {
          const problem = await surfaceModelProblem(db, m)
          if (problem) return problem
        }

        const { error: delErr } = await db.from('surface_fallbacks').delete().eq('surface', surface)
        if (delErr) throw delErr
        if (models.length > 0) {
          const { error: insErr } = await db.from('surface_fallbacks').insert(
            models.map((model, i) => ({ surface, position: i + 1, model })),
          )
          if (insErr) throw insErr
        }
        return json({ surface, models })
      }

      case 'set_billing_mode': {
        const mode = String(args.mode ?? '')
        if (mode !== 'cost_plus' && mode !== 'normalized') {
          return json({ error: 'bad_mode' }, 400)
        }

        const patch: Record<string, unknown> = { billing_mode: mode }
        if (args.reference_model !== undefined) patch.reference_model = String(args.reference_model)
        if (args.tier_multipliers !== undefined) {
          const t = args.tier_multipliers as Record<string, unknown>
          // A zero or missing multiplier bills that whole tier at nothing.
          for (const tier of ['frontier', 'standard', 'fast']) {
            const v = Number(t?.[tier])
            if (!Number.isFinite(v) || v <= 0) {
              return json({ error: 'bad_multiplier', tier }, 400)
            }
          }
          patch.tier_multipliers = t
        }

        const { data, error } = await db
          .from('billing_settings').update(patch).eq('id', true)
          .select('billing_mode, reference_model, tier_multipliers').single()
        if (error) throw error
        return json({ settings: data })
      }

      case 'test_model': {
        // A real call to the real provider. Nothing else proves a model works
        // — a row in a table certainly does not, which is how a retired model
        // ID stayed configured for three months and answered every free-plan
        // chat with a 404.
        if (!args.model) return json({ error: 'model_required' }, 400)
        const model = String(args.model)

        const { data: row, error: rowErr } = await db
          .from('model_prices')
          .select('model, provider_id, supports_tools, providers(adapter, base_url, secret_name, enabled)')
          .eq('model', model)
          .maybeSingle()
        if (rowErr) throw rowErr
        if (!row) return json({ ok: false, reason: 'unknown_model', model }, 200)

        const provider = row.providers as {
          adapter?: string; base_url?: string; secret_name?: string; enabled?: boolean
        } | null

        if (!provider) {
          return json({ ok: false, reason: 'no_provider', model }, 200)
        }
        if (!provider.enabled) {
          // Otherwise this is a way to send the key to a provider that was
          // deliberately switched off.
          return json({ ok: false, reason: 'provider_disabled', model }, 200)
        }
        if (!provider.base_url || !/^https:\/\//.test(String(provider.base_url))) {
          return json({ ok: false, reason: 'bad_base_url', model }, 200)
        }
        if (!isAllowedSecretName(provider.secret_name)) {
          return json({ ok: false, reason: 'bad_secret_name', model }, 200)
        }

        const apiKey = Deno.env.get(String(provider.secret_name))
        if (!apiKey) {
          return json({ ok: false, reason: 'missing_key', secret: provider.secret_name }, 200)
        }

        const adapter = ADAPTERS[String(provider.adapter)]
        if (!adapter) return json({ ok: false, reason: 'unknown_adapter' }, 200)

        const started = Date.now()
        try {
          // The smallest call that still exercises the real path: a token of
          // output, through the same adapter chat uses.
          const res = await collect(adapter, {
            model,
            messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
            maxTokens: 16,
          }, {
            id: String(row.provider_id),
            adapter: provider.adapter as 'anthropic' | 'openai',
            baseUrl: String(provider.base_url),
            apiKey,
            title: 'MY WISE',
          })

          await db.rpc('mark_model_ok', { target_model: model })

          return json({
            ok: true,
            model,
            ms: Date.now() - started,
            reply: res.text.trim().slice(0, 120),
            tokens: { input: res.usage.input, output: res.usage.output },
          })
        } catch (e) {
          const err = e as ProviderError
          const gone = err instanceof ProviderError && err.isModelNotFound

          // A test that finds a dead model should leave the system in a better
          // state than it found it, not just print red text.
          if (gone) {
            await db.rpc('mark_model_unavailable', {
              target_model: model,
              reason: `Test failed: ${err.message}`,
            })
          }

          return json({
            ok: false,
            model,
            reason: gone ? 'model_not_found' : 'call_failed',
            status: err instanceof ProviderError ? err.status : null,
            message: (e as Error).message,
            quarantined: gone,
            ms: Date.now() - started,
          })
        }
      }

      case 'margin_report': {
        const { data, error } = await db
          .from('admin_margin')
          .select('*')
          .order('month', { ascending: false })
          .limit(Math.min(Number(args.limit) || 200, 1000))
        if (error) throw error
        return json({ rows: data ?? [] })
      }

      default:
        return json({ error: 'unknown_action', action }, 400)
    }
  } catch (err) {
    console.error('[admin]', err)
    return json({ error: 'admin_failed', message: (err as Error).message }, 500)
  }
})
