// supabase/functions/_shared/providers/index.ts
//
// Resolve "which model, on which provider, with which key" — and fall back to
// Anthropic whenever the answer is unclear. A routing decision that cannot be
// made confidently should produce the model that has always worked, not an
// error page.

import { type Adapter, type ProviderConfig } from './types.ts'
import { anthropicAdapter } from './anthropic.ts'
import { openaiAdapter } from './openai.ts'
import { openaiResponsesAdapter } from './openai-responses.ts'
// The allowlist lives in its own file so it can be tested without a Deno
// runtime. See secrets.ts for why a database row does not get to name any
// environment variable it likes.
import { isAllowedSecretName } from './secrets.ts'

export * from './types.ts'
export { anthropicAdapter } from './anthropic.ts'
export { openaiAdapter, convertMessages, convertTools, normaliseUsage } from './openai.ts'
export { isAllowedSecretName, SECRET_NAME_PATTERN, FORBIDDEN_SECRETS } from './secrets.ts'
export {
  streamWithFallback, candidateChain, shouldFallBack,
  type Candidate, type FallbackReport,
} from './fallback.ts'
export { collect, collectEvents, usageForBilling } from './collect.ts'
export { byokChain, noteKeyRejected, noteKeyWorked, type ByokChain, type ByokProblem } from './byok.ts'

export const ADAPTERS: Record<string, Adapter> = {
  anthropic: anthropicAdapter,
  openai: openaiAdapter,
  'openai-responses': openaiResponsesAdapter,
}

export interface ResolvedModel {
  model: string
  adapter: Adapter
  config: ProviderConfig
}

const DEFAULT_BASE_URLS: Record<string, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
}

/**
 * The model this install has always used. Every failure path lands here.
 */
export function anthropicFallback(model: string): ResolvedModel | null {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) return null
  return {
    model,
    adapter: anthropicAdapter,
    config: {
      id: 'anthropic',
      adapter: 'anthropic',
      baseUrl: DEFAULT_BASE_URLS.anthropic,
      apiKey,
    },
  }
}

interface SurfaceRow {
  model: string
  provider_id: string
  adapter: string
  base_url: string | null
  secret_name: string
  supports_tools: boolean
}

export interface ResolveOptions {
  /**
   * Refuse a model that cannot call tools. Both surfaces that use this need
   * them — chat exists to create tasks and read the user's data, and an agent
   * with no tools is a text generator. A model without them does not fail; it
   * produces a confident answer describing work it never did, which is worse.
   */
  requireTools?: boolean
}

/**
 * Ask the database which model runs a surface, and turn that into something
 * callable. Returns null when nothing is configured, when the provider's key
 * is missing, or when anything about the row looks wrong — the caller then
 * uses its existing per-plan model, which is exactly today's behaviour.
 *
 * `admin` must be a service-role client: billing_settings and providers are
 * invisible to browser roles by design.
 */
export async function resolveSurfaceModel(
  // PromiseLike, not Promise.
  //
  // supabase-js `.rpc()` returns a PostgrestFilterBuilder, which is a thenable
  // — you await it and it works — but it is not a Promise and has no `catch`,
  // `finally` or Symbol.toStringTag. Declaring Promise here meant that passing
  // a real SupabaseClient was a type error at every call site in every edge
  // function. It never surfaced because nothing ran `deno check`; the code is
  // correct at runtime and only the declaration was wrong.
  admin: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> },
  surface: 'chat' | 'agent',
  opts: ResolveOptions = {},
): Promise<ResolvedModel | null> {
  let rows: SurfaceRow[] = []
  try {
    const { data, error } = await admin.rpc('model_for_surface', { surface })
    if (error) {
      console.warn('[providers] model_for_surface failed:', error)
      return null
    }
    rows = (data ?? []) as SurfaceRow[]
  } catch (e) {
    console.warn('[providers] model_for_surface threw:', e)
    return null
  }

  const row = rows[0]
  if (!row) return null
  return resolveRow(row, surface, opts)
}

/** Turn one registry row into something callable, or say why not and return null. */
function resolveRow(
  row: SurfaceRow,
  surface: string,
  opts: ResolveOptions,
): ResolvedModel | null {
  if (opts.requireTools && row.supports_tools === false) {
    console.warn(
      `[providers] ${row.model} is set for ${surface} but cannot call tools — ` +
      `falling back`,
    )
    return null
  }

  const adapter = ADAPTERS[row.adapter]
  if (!adapter) {
    console.warn(`[providers] unknown adapter '${row.adapter}' for ${row.model}`)
    return null
  }

  if (!isAllowedSecretName(row.secret_name)) {
    // Loud, because it is either a misconfiguration or an attempt to read a
    // secret this has no business reading.
    console.error(
      `[providers] refusing to read secret '${row.secret_name}' for provider ` +
      `'${row.provider_id}' — name is not an allowed provider key`,
    )
    return null
  }

  const apiKey = Deno.env.get(row.secret_name)
  if (!apiKey) {
    console.warn(
      `[providers] ${row.provider_id} is enabled but ${row.secret_name} is not set`,
    )
    return null
  }

  const baseUrl = row.base_url || DEFAULT_BASE_URLS[row.provider_id]
  if (!baseUrl) {
    console.warn(`[providers] no base_url for provider '${row.provider_id}'`)
    return null
  }

  return {
    model: row.model,
    adapter,
    config: {
      id: row.provider_id,
      adapter: row.adapter as 'anthropic' | 'openai' | 'openai-responses',
      baseUrl,
      apiKey,
      referer: Deno.env.get('PUBLIC_SITE_URL') ?? undefined,
      title: 'MY WISE',
    },
  }
}

/**
 * What an admin chose to try, in order, when the surface's model cannot answer.
 * Rows whose key is missing or whose provider is off simply drop out, so a
 * half-configured entry never breaks the chain.
 */
export async function resolveSurfaceFallbacks(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  surface: 'chat' | 'agent',
  opts: ResolveOptions = {},
): Promise<ResolvedModel[]> {
  try {
    const { data, error } = await admin.rpc('fallbacks_for_surface', { surface })
    if (error) {
      console.warn('[providers] fallbacks_for_surface failed:', error)
      return []
    }
    return ((data ?? []) as SurfaceRow[])
      .map((row) => resolveRow(row, surface, opts))
      .filter((r): r is ResolvedModel => r !== null)
  } catch (e) {
    console.warn('[providers] fallbacks_for_surface threw:', e)
    return []
  }
}

/**
 * What a surface should run: the configured model when it resolves, otherwise
 * the plan's Anthropic model. Never throws; the worst case is the old path.
 */
export async function modelForSurface(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  surface: 'chat' | 'agent',
  fallbackModel: string,
  opts: ResolveOptions = { requireTools: true },
): Promise<ResolvedModel | null> {
  const resolved = await resolveSurfaceModel(admin, surface, opts)
  if (resolved) return resolved
  return anthropicFallback(fallbackModel)
}


// ── Keeping the lights on when a model disappears ────────────────────────────

/**
 * A known-good Anthropic model, chosen from the registry rather than from a
 * constant in this file.
 *
 * That distinction is the point. The constant in entitlements.ts is exactly
 * what rotted — 'claude-sonnet-4-20250514' outlived its retirement by three
 * months because nothing in the system could tell that a string was stale.
 * default_model() picks a row that is active, not retired, not quarantined and
 * cheapest-first, so the next retirement is a row edit rather than a deploy.
 */
export async function registryDefaultModel(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  tier: 'frontier' | 'standard' | 'fast' = 'standard',
): Promise<ResolvedModel | null> {
  try {
    const { data, error } = await admin.rpc('default_model', { tier })
    if (error || !data) return null
    return anthropicFallback(String(data))
  } catch (e) {
    console.warn('[providers] default_model failed:', e)
    return null
  }
}

/**
 * Is this a model the registry already knows is dead?
 *
 * The hot path used to send a hardcoded model ID to the API without ever
 * asking — which is the original incident exactly. The registry knew
 * claude-sonnet-4-20250514 was retired; nothing consulted it, so every request
 * found out from a 404. Unknown models come back false: the registry is not a
 * whitelist, and a model nobody has added yet may be fine.
 */
export async function modelBlocked(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  model: string,
): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc('model_blocked', { target_model: model })
    if (error) return false
    return data === true
  } catch {
    // Never let a health check stop a request. The fallback chain is the
    // backstop; this is only an optimisation that avoids a doomed round-trip.
    return false
  }
}

/** A different working model from the one being tried. */
export async function alternateModel(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  tier: 'frontier' | 'standard' | 'fast',
  exclude: string | null,
): Promise<ResolvedModel | null> {
  try {
    const { data, error } = await admin.rpc('alternate_model', { tier, exclude })
    if (error || !data) return null
    return anthropicFallback(String(data))
  } catch {
    return null
  }
}

/**
 * What to try, in order: the configured model, the admin's chosen fallbacks,
 * the plan's model, then two registry-derived alternatives.
 *
 * Four sources because they fail differently. The configured model can be
 * pointed somewhere broken by an admin. The plan model is a hardcoded string
 * that goes stale — so it is checked against the registry before it is
 * included, which the first version of this did not do. The alternates are
 * derived from data and are the only entries that stay true on their own.
 *
 * The second alternate exists because of a hole in the first version: for a
 * free-plan user the plan model and the standard-tier default were the same
 * row, so the chain deduplicated down to ONE entry and the population the
 * original incident hit still had no fallback at all.
 */
export async function modelChainForSurface(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  surface: 'chat' | 'agent',
  planModel: string,
  opts: ResolveOptions = { requireTools: true },
): Promise<import('./fallback.ts').Candidate[]> {
  const [configured, planIsDead, chosen] = await Promise.all([
    resolveSurfaceModel(admin, surface, opts),
    modelBlocked(admin, planModel),
    resolveSurfaceFallbacks(admin, surface, opts),
  ])

  if (planIsDead) {
    console.warn(
      `[providers] plan model ${planModel} is retired or quarantined — ` +
      `skipping it rather than waiting for the API to say so`,
    )
  }

  const head = configured?.model ?? (planIsDead ? null : planModel)

  // Something of the same grade, then the cheapest thing that works at all.
  // Cheapest last on purpose: a fallback is for keeping the lights on, not for
  // spending more than you meant to.
  const [sameGrade, anything] = await Promise.all([
    alternateModel(admin, 'standard', head),
    alternateModel(admin, 'fast', head),
  ])

  const { candidateChain } = await import('./fallback.ts')
  return candidateChain(
    configured,
    ...chosen,
    planIsDead ? null : anthropicFallback(planModel),
    sameGrade,
    anything,
  )
}

/**
 * Take a model out of service after a provider said it does not exist.
 *
 * Only ever called for a genuine not-found. A rate limit or an outage must not
 * deactivate anything — those end on their own, and switching a model off
 * because the provider was briefly busy would turn a five-minute blip into a
 * permanent downgrade that nobody remembers to undo.
 */
export async function quarantineModel(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  model: string,
  reason: string,
): Promise<void> {
  try {
    await admin.rpc('mark_model_unavailable', {
      target_model: model,
      reason: reason.slice(0, 500),
    })
    console.error(`[providers] ${model} taken out of service: ${reason}`)
  } catch (e) {
    // Never let bookkeeping break the request that is still being served.
    console.warn('[providers] could not quarantine', model, e)
  }
}

/** A call worked, so clear any doubt recorded against the model. */
export async function noteModelOk(
  admin: Parameters<typeof resolveSurfaceModel>[0],
  model: string,
): Promise<void> {
  try {
    await admin.rpc('mark_model_ok', { target_model: model })
  } catch {
    // Entirely optional bookkeeping.
  }
}
