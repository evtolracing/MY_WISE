// supabase/functions/_shared/providers/byok.ts
//
// The model chain for an account running on its own key.
//
// The rule that shapes this file: a BYOK account NEVER falls through to the
// platform's key. Every other path in this codebase ends in "use the Anthropic
// key that has always worked", which is exactly right for a customer we bill
// and exactly wrong for one we do not. So this returns a chain of at most one
// candidate, and an empty chain means "tell the person to add a key", not
// "use ours".

import { type Adapter } from './types.ts'
import { type Candidate } from './fallback.ts'
import { anthropicAdapter } from './anthropic.ts'
import { openaiAdapter } from './openai.ts'
import { openaiResponsesAdapter } from './openai-responses.ts'
import { BYOK_PROVIDERS, aadFor, checkBaseUrl, decryptKey } from '../byok.ts'

const ADAPTERS: Record<string, Adapter> = {
  anthropic: anthropicAdapter,
  openai: openaiAdapter,
  'openai-responses': openaiResponsesAdapter,
}

export type ByokProblem = 'no_key' | 'unreadable' | 'unavailable'

export interface ByokChain {
  chain: Candidate[]
  /** Why the chain is empty. */
  problem?: ByokProblem
}

interface ByokRow {
  key_id: string
  provider: string
  adapter: string
  base_url: string
  key_ciphertext: string
  model: string
}

// Only what is used, so the module stays free of the supabase-js import.
interface Db {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  from: (table: string) => {
    update: (values: Record<string, unknown>) => {
      eq: (col: string, val: string) => PromiseLike<unknown>
    }
  }
}

export async function byokChain(
  admin: Db,
  accountId: string,
  surface: 'chat' | 'agent',
): Promise<ByokChain> {
  const masterKey = Deno.env.get('BYOK_ENCRYPTION_KEY')
  if (!masterKey) {
    console.error('[byok] BYOK_ENCRYPTION_KEY is not set — cannot read any stored key')
    return { chain: [], problem: 'unavailable' }
  }

  let row: ByokRow | undefined
  try {
    const { data, error } = await admin.rpc('byok_resolve', {
      target_account: accountId, surface,
    })
    if (error) {
      console.error('[byok] byok_resolve failed:', error)
      return { chain: [], problem: 'unavailable' }
    }
    row = ((data ?? []) as ByokRow[])[0]
  } catch (e) {
    console.error('[byok] byok_resolve threw:', e)
    return { chain: [], problem: 'unavailable' }
  }

  if (!row) return { chain: [], problem: 'no_key' }

  const provider = BYOK_PROVIDERS[row.provider]
  const adapter = ADAPTERS[provider?.adapter ?? row.adapter]
  if (!adapter) {
    console.error(`[byok] unknown adapter for provider '${row.provider}'`)
    return { chain: [], problem: 'unreadable' }
  }

  // The address comes from our catalog for every known provider. The row's
  // copy is only trusted for a custom endpoint, and even then it is checked
  // again — this is where the person's key is sent.
  let baseUrl = provider?.baseUrl ?? null
  if (!baseUrl) {
    const c = checkBaseUrl(row.base_url)
    if (!c.ok) {
      console.error(`[byok] refusing stored endpoint for key ${row.key_id}: ${c.reason}`)
      return { chain: [], problem: 'unreadable' }
    }
    baseUrl = c.url!
  }

  let apiKey: string
  try {
    apiKey = await decryptKey(row.key_ciphertext, masterKey, aadFor(accountId, row.provider))
  } catch (e) {
    // Wrong master key, or a row that was moved. Either way it is not safe to
    // guess, and the person needs to re-enter the key.
    console.error(`[byok] could not decrypt key ${row.key_id}:`, (e as Error).message)
    return { chain: [], problem: 'unreadable' }
  }

  return {
    chain: [{
      model: row.model,
      adapter,
      config: {
        id: row.provider,
        adapter: (provider?.adapter ?? row.adapter) as 'anthropic' | 'openai' | 'openai-responses',
        baseUrl,
        apiKey,
        referer: Deno.env.get('PUBLIC_SITE_URL') ?? undefined,
        title: 'MY WISE',
      },
      byok: { keyId: row.key_id },
    }],
  }
}

/**
 * Record that a provider refused the key, so the Integrations page can say so.
 * Only for 401/403 — a rate limit or an outage says nothing about the key.
 */
export async function noteKeyRejected(
  admin: Db, keyId: string, message: string,
): Promise<void> {
  try {
    await admin.from('byok_keys')
      .update({ status: 'rejected', last_error: message.slice(0, 200) })
      .eq('id', keyId)
  } catch (e) {
    console.warn('[byok] could not record rejected key', keyId, e)
  }
}

/** A key that worked clears an earlier rejection. */
export async function noteKeyWorked(admin: Db, keyId: string): Promise<void> {
  try {
    await admin.from('byok_keys')
      .update({ status: 'active', last_error: null, last_verified_at: new Date().toISOString() })
      .eq('id', keyId)
  } catch {
    // Bookkeeping only.
  }
}
