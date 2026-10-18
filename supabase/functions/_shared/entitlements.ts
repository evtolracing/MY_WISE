// supabase/functions/_shared/entitlements.ts
//
// One place for "may this account do the thing" and "record what it cost".
// Every edge function that spends money on Anthropic imports from here.
//
// Everything in this file runs with the service role key, which bypasses RLS.
// Never return a raw client from here and never accept an account id from the
// browser — always derive it from the verified JWT.

import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2.43.1'

export type Plan = 'free' | 'plus' | 'pro' | 'pro_unlimited' | 'byok'
export type ModelTier = 'economy' | 'standard' | 'premium'

/** All money is integer micros: millionths of a dollar. $1 = 1_000_000. */
export const MICROS_PER_DOLLAR = 1_000_000

export interface CreditBalance {
  allowance_micros: number
  allowance_used_micros: number
  allowance_left_micros: number
  purchased_micros: number
  total_left_micros: number
  spend_cap_micros: number | null
  metered: boolean
}

export interface CreditCheck {
  allowed: boolean
  reason: 'spend_cap' | 'out_of_credits' | 'allowance_exhausted' | null
  total_left_micros: number
  spend_cap_micros: number | null
}

/** Token counts from one Anthropic response, including the cache fields. */
export interface TokenUsage {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
}

export interface Entitlement {
  plan: Plan
  source: 'free' | 'stripe' | 'admin_grant'
  status: string
  limits: Record<string, unknown>
  expires_at: string | null
}

export interface QuotaResult {
  allowed: boolean
  used: number
  quota: number | null
  plan: Plan
}

// Model per tier. This is the biggest cost lever in the product: keep the
// expensive model behind the paid plan.
//
// These are the LAST-RESORT fallbacks. The registry (model_prices +
// billing_settings) decides what actually runs; these only apply when nothing
// is configured or the database cannot be reached.
//
// They are also the thing that rotted: 'claude-sonnet-4-20250514' sat here
// after Anthropic retired it on 2026-06-15, and every free-plan chat answered
// with a 404 for three months. A constant does not expire, so treat this pair
// as something to check whenever Anthropic publishes a retirement — or leave
// them alone and let the registry's default_model() pick, which is what the
// fallback path now does.
export const MODELS: Record<ModelTier, string> = {
  premium: 'claude-opus-5',
  // Plus runs here. Sonnet 5 at $2/$10 against $49.99 of revenue leaves a wide
  // margin at 150 messages; Opus at $5/$25 would not, and would leave Pro
  // without its clearest reason to exist at twice the price.
  standard: 'claude-sonnet-5',
  economy: 'claude-sonnet-5',
}

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set')
  }
  return createClient(url, key, { auth: { persistSession: false } })
}

/**
 * Resolve the caller from the Authorization header. Returns null when the
 * token is missing or invalid — callers should answer 401 in that case.
 */
export async function userFromRequest(
  req: Request,
): Promise<{ id: string; email: string | null } | null> {
  const header = req.headers.get('Authorization')
  if (!header?.startsWith('Bearer ')) return null

  const anon = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { auth: { persistSession: false } },
  )

  const { data, error } = await anon.auth.getUser(header.replace('Bearer ', ''))
  if (error || !data?.user) return null
  return { id: data.user.id, email: data.user.email ?? null }
}

export async function accountIdForUser(
  db: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await db.rpc('account_id_for_user', { target_user: userId })
  if (error) {
    console.error('[entitlements] account lookup failed:', error.message)
    return null
  }
  return (data as string | null) ?? null
}

export async function getEntitlement(
  db: SupabaseClient,
  accountId: string,
): Promise<Entitlement> {
  const { data, error } = await db.rpc('effective_entitlement', {
    target_account: accountId,
  })

  // Fail closed: an unreadable entitlement is treated as free, never as pro.
  if (error || !data || (Array.isArray(data) && data.length === 0)) {
    if (error) console.error('[entitlements] resolve failed:', error.message)
    return {
      plan: 'free',
      source: 'free',
      status: 'active',
      limits: FREE_LIMITS,
      expires_at: null,
    }
  }

  const row = Array.isArray(data) ? data[0] : data
  return row as Entitlement
}

// Mirror of plan_limits('free') in SQL. Used only as the fail-closed fallback.
const FREE_LIMITS: Record<string, unknown> = {
  chat_messages_per_month: 25,
  agents_max: 0,
  agent_runs_per_day: 0,
  document_imports_per_month: 3,
  google_calendar_sync: false,
  webhooks: false,
  analytics_history_days: 30,
  model_tier: 'economy',
}

/**
 * Pre-flight quota check. Call this BEFORE the first Anthropic request.
 */
export async function checkQuota(
  db: SupabaseClient,
  accountId: string,
  metric: string,
  limitKey: string,
): Promise<QuotaResult> {
  const { data, error } = await db.rpc('check_quota', {
    target_account: accountId,
    metric_name: metric,
    limit_key: limitKey,
  })

  if (error || !data) {
    console.error('[entitlements] quota check failed:', error?.message)
    // Fail closed — a broken quota check must not become free unlimited access.
    return { allowed: false, used: 0, quota: 0, plan: 'free' }
  }

  const row = Array.isArray(data) ? data[0] : data
  return row as QuotaResult
}

export async function recordUsage(
  db: SupabaseClient,
  accountId: string,
  metric: string,
  amount = 1,
): Promise<void> {
  const { error } = await db.rpc('record_usage', {
    target_account: accountId,
    metric_name: metric,
    amount,
  })
  // Usage recording must never fail the user's request — log and move on.
  if (error) console.error(`[entitlements] record_usage ${metric} failed:`, error.message)
}

/**
 * Record an Anthropic response's token usage. Accepts the SDK's usage object
 * or an accumulated {input_tokens, output_tokens} from a stream.
 */
export async function recordTokens(
  db: SupabaseClient,
  accountId: string,
  prefix: 'chat' | 'agent',
  usage: { input_tokens?: number; output_tokens?: number } | null | undefined,
): Promise<void> {
  if (!usage) return
  const input = usage.input_tokens ?? 0
  const output = usage.output_tokens ?? 0
  if (input > 0) await recordUsage(db, accountId, `${prefix}_input_tokens`, input)
  if (output > 0) await recordUsage(db, accountId, `${prefix}_output_tokens`, output)
}

export function modelFor(ent: Entitlement): string {
  // 'standard' is Plus. An unknown tier falls to economy rather than premium:
  // the failure mode of guessing low is a slightly worse answer, and of
  // guessing high is an unbounded bill.
  const tier = (ent.limits?.model_tier as ModelTier) ?? 'economy'
  return MODELS[tier] ?? MODELS.economy
}

export function limitOf(ent: Entitlement, key: string): number | null {
  const raw = ent.limits?.[key]
  if (raw === null || raw === undefined) return null
  return Number(raw)
}

export function featureEnabled(ent: Entitlement, key: string): boolean {
  return ent.limits?.[key] === true
}

/**
 * Ceiling on a single tool-loop turn, independent of the iteration cap. A
 * runaway loop is a real failure mode and this is the backstop.
 */
export const MAX_TOKENS_PER_TURN: Record<Plan, number> = {
  free: 30_000,
  // Between Free and Pro, like everything else about this tier.
  plus: 90_000,
  pro: 150_000,
  // Generous, not infinite. On a metered plan the credit balance is the real
  // limit; this only stops one pathological turn from draining it in one go.
  pro_unlimited: 400_000,
  // The customer's own money, so this is a safety rail rather than a margin
  // control: it stops one runaway tool loop emptying their provider account.
  byok: 150_000,
}

// ─── Credits ──────────────────────────────────────────────────────────────────

export function formatMicros(micros: number): string {
  return `$${(micros / MICROS_PER_DOLLAR).toFixed(2)}`
}

/**
 * Can this account make a model call at all? Checks the spend cap and the
 * remaining balance. Call BEFORE the first Anthropic request.
 */
export async function checkCredit(
  db: SupabaseClient,
  accountId: string,
): Promise<CreditCheck> {
  const { data, error } = await db.rpc('check_credit', { target_account: accountId })

  if (error || !data) {
    console.error('[credits] check failed:', error?.message)
    // Fail closed. A broken credit check must not become free inference.
    return { allowed: false, reason: 'out_of_credits', total_left_micros: 0, spend_cap_micros: null }
  }

  const row = Array.isArray(data) ? data[0] : data
  return row as CreditCheck
}

export async function getCreditBalance(
  db: SupabaseClient,
  accountId: string,
): Promise<CreditBalance | null> {
  const { data, error } = await db.rpc('credit_balance', { target_account: accountId })
  if (error || !data) {
    console.error('[credits] balance failed:', error?.message)
    return null
  }
  return (Array.isArray(data) ? data[0] : data) as CreditBalance
}

/**
 * Charge an account for one completed model call. Computes our cost from the
 * model price table, applies the account's markup, draws down the monthly
 * allowance first and purchased credits after.
 *
 * Never throws: a billing failure must not also fail the user's request. It
 * logs loudly instead, because silent unbilled usage is the expensive kind.
 */
export async function chargeUsage(
  db: SupabaseClient,
  accountId: string,
  model: string,
  usage: TokenUsage | null | undefined,
  feature = 'chat',
): Promise<{ billed_micros: number; cost_micros: number; total_left_micros: number } | null> {
  if (!usage) return null

  const input      = usage.input_tokens ?? 0
  const output     = usage.output_tokens ?? 0
  const cacheWrite = usage.cache_creation_input_tokens ?? 0
  const cacheRead  = usage.cache_read_input_tokens ?? 0

  if (input + output + cacheWrite + cacheRead === 0) return null

  const { data, error } = await db.rpc('charge_usage', {
    target_account: accountId,
    target_model: model,
    input_tokens: input,
    output_tokens: output,
    cache_write_tokens: cacheWrite,
    cache_read_tokens: cacheRead,
    feature,
  })

  if (error) {
    console.error(
      `[credits] CHARGE FAILED account=${accountId} model=${model} ` +
      `in=${input} out=${output}: ${error.message}`,
    )
    return null
  }

  return (Array.isArray(data) ? data[0] : data) ?? null
}

/** Structured 402 for an empty balance or a tripped spend cap. */
export function outOfCredits(
  check: CreditCheck,
  corsHeaders: Record<string, string>,
): Response {
  const capped = check.reason === 'spend_cap'
  return new Response(
    JSON.stringify({
      error: capped ? 'spend_cap_reached' : 'out_of_credits',
      reason: check.reason,
      balance_micros: check.total_left_micros,
      spend_cap_micros: check.spend_cap_micros,
      message: capped
        ? `You've hit your spending limit of ${formatMicros(check.spend_cap_micros ?? 0)} for this period. Raise it in Settings to carry on.`
        : check.reason === 'allowance_exhausted'
          ? "You've used this month's included credit. Upgrade to Pro Unlimited to top up and keep going."
          : "You're out of credit. Add more in Settings to keep going.",
    }),
    { status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  )
}

/**
 * Structured 402 the client turns into an upgrade prompt. The shape is part of
 * the contract with useBilling.js — change both together.
 */
export function quotaExceeded(
  quota: QuotaResult,
  feature: string,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      error: 'quota_exceeded',
      feature,
      plan: quota.plan,
      used: quota.used,
      quota: quota.quota,
      message:
        quota.plan === 'free'
          ? `You've used all ${quota.quota} of this month's ${feature} on the free plan.`
          : `You've reached this period's limit of ${quota.quota} ${feature}.`,
    }),
    { status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  )
}

export function planRequired(
  feature: string,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      error: 'plan_required',
      feature,
      message: `${feature} is available on MY WISE Pro.`,
    }),
    { status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  )
}

/** Runs on the customer's own provider key, so nothing is metered or charged. */
export function isByok(ent: Entitlement): boolean {
  return ent.limits?.byok === true
}

/**
 * Structured 402 for a bring-your-own-key account that cannot answer yet.
 * The shape is part of the contract with useChat.js and lib/byok.js.
 */
export function byokKeyRequired(
  problem: 'no_key' | 'unreadable' | 'unavailable' | undefined,
  corsHeaders: Record<string, string>,
): Response {
  const unavailable = problem === 'unavailable'
  return new Response(
    JSON.stringify({
      error: unavailable ? 'byok_unavailable' : 'byok_key_required',
      problem,
      message: unavailable
        ? 'Bring-your-own-key is not available right now. Try again shortly.'
        : problem === 'unreadable'
          ? 'Your saved API key could not be read. Open Integrations and enter it again.'
          : 'Add your API key and choose a model in Integrations to start using WISE.',
    }),
    {
      status: unavailable ? 503 : 402,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    },
  )
}
