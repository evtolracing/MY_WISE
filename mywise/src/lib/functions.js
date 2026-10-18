// src/lib/functions.js
//
// One way to call an edge function, because supabase-js throws away the part
// that matters.
//
// `supabase.functions.invoke` returns { data, error }. On ANY non-2xx it sets
// data to null and hands back a FunctionsHttpError whose message is the
// famously unhelpful "Edge Function returned a non-2xx status code". The real
// JSON body — our error code, which env var is missing, how much credit is
// left, which feature needs an upgrade — is sitting unread on `error.context`,
// which is the raw Response.
//
// Every structured error the edge functions return is inert until someone
// reads that body. This module reads it.

import { supabase } from '@/lib/supabase'

/** Error codes the edge functions return, mapped to something a person can act on. */
const MESSAGES = {
  price_not_configured: (p) =>
    `That plan isn't set up for payment yet${p.expected_env ? ` — ${p.expected_env} is not set in the Supabase function secrets` : ''}.`,
  pack_not_configured: () =>
    "That credit pack has no Stripe price set yet.",
  unauthorized:  () => 'Your session expired. Sign in again.',
  forbidden:     () => "You don't have access to that.",
  no_account:    () => 'Your account is not set up yet. Sign out and back in, or contact support.',
  no_customer:   () => "There's no billing account to manage yet.",
  pack_not_found:() => 'That credit pack is no longer available.',
  grant_exists:  () => 'That address already has a live pass.',
  quota_exceeded:   (p) => p.message ?? 'You have reached this plan\'s limit.',
  out_of_credits:   (p) => p.message ?? 'You are out of credit.',
  spend_cap_reached:(p) => p.message ?? 'You have hit your spending limit.',
  plan_required:    (p) => p.message ?? 'That feature needs a paid plan.',
  byok_key_required:(p) => p.message ?? 'Add your API key in Integrations to start using WISE.',
  byok_unavailable: (p) => p.message ?? 'Bring-your-own-key is not available right now.',
  key_rejected:     (p) => p.message ?? 'Your provider rejected that API key.',
  bad_key:          (p) => p.message ?? 'That does not look like an API key.',
  bad_base_url:     (p) => p.message ?? 'That endpoint address cannot be used.',
  unknown_provider: () => 'That provider is not one WISE can connect to.',
  key_not_found:    () => 'That key is no longer saved.',
}

/**
 * An edge function error with the parsed body attached.
 * `payload.error` is the machine-readable code; `status` is the HTTP status.
 */
export class EdgeFunctionError extends Error {
  constructor(message, { status, payload, fn } = {}) {
    super(message)
    this.name = 'EdgeFunctionError'
    this.status = status ?? null
    this.payload = payload ?? null
    this.code = payload?.error ?? null
    this.fn = fn ?? null
  }

  /** True for the 402s that should open an upgrade or top-up prompt. */
  get isBillingBlock() {
    return this.status === 402 || [
      'quota_exceeded', 'out_of_credits', 'spend_cap_reached', 'plan_required',
      'byok_key_required',
    ].includes(this.code)
  }
}

/**
 * Pull the JSON body off a FunctionsHttpError. Returns null when there is
 * nothing readable — a network failure, or a body already consumed.
 */
export async function readErrorPayload(error) {
  const res = error?.context
  if (!res || typeof res.json !== 'function') return null
  try {
    return await res.clone().json()
  } catch {
    try {
      const text = await res.clone().text()
      return text ? { error: 'unparseable', message: text.slice(0, 300) } : null
    } catch {
      return null
    }
  }
}

/** Turn a parsed payload into a sentence worth showing someone. */
export function messageForPayload(payload, fallback) {
  if (!payload) return fallback
  const build = MESSAGES[payload.error]
  if (build) return build(payload)
  return payload.message || payload.error || fallback
}

/**
 * Call an edge function and get its data, or throw an EdgeFunctionError that
 * actually says what went wrong.
 */
export async function invokeFunction(name, body = {}) {
  const { data, error } = await supabase.functions.invoke(name, { body })

  if (error) {
    const payload = await readErrorPayload(error)
    const status = error.context?.status ?? null

    // Log the real thing — the generic message is useless in a bug report.
    console.error(`[fn:${name}] ${status ?? '?'}`, payload ?? error.message)

    throw new EdgeFunctionError(
      messageForPayload(payload, `${name} failed (${status ?? 'network error'})`),
      { status, payload, fn: name },
    )
  }

  // A 200 can still carry an application-level error.
  if (data?.error) {
    throw new EdgeFunctionError(
      messageForPayload(data, `${name} failed`),
      { status: 200, payload: data, fn: name },
    )
  }

  return data
}
