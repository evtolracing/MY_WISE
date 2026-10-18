// supabase/functions/_shared/byok.ts
//
// Bring-your-own-key: which providers can be connected, whether a key or a
// base URL is acceptable, and how a key is sealed before it is stored.
//
// No Deno imports, so all of it is tested from vitest. The parts that touch the
// database and the environment live in providers/byok.ts and byok-keys/.

import { checkUrl } from './knowledge/url.ts'

export type ByokAdapter = 'anthropic' | 'openai' | 'openai-responses'

export interface ByokProvider {
  id: string
  name: string
  adapter: ByokAdapter
  /** Null only for 'custom', where the person supplies it. */
  baseUrl: string | null
}

// The adapter and base URL come from HERE, never from the browser. A client
// that could choose its own adapter for a known provider could point a stored
// key at an address of its choosing.
export const BYOK_PROVIDERS: Record<string, ByokProvider> = {
  anthropic: { id: 'anthropic', name: 'Anthropic', adapter: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  openai: { id: 'openai', name: 'OpenAI', adapter: 'openai', baseUrl: 'https://api.openai.com/v1' },
  // Reasoning models (o-series, gpt-6) refuse function tools on chat
  // completions and need the Responses endpoint.
  'openai-responses': {
    id: 'openai-responses', name: 'OpenAI (reasoning models)',
    adapter: 'openai-responses', baseUrl: 'https://api.openai.com/v1',
  },
  openrouter: { id: 'openrouter', name: 'OpenRouter', adapter: 'openai', baseUrl: 'https://openrouter.ai/api/v1' },
  google: {
    id: 'google', name: 'Google Gemini', adapter: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  groq: { id: 'groq', name: 'Groq', adapter: 'openai', baseUrl: 'https://api.groq.com/openai/v1' },
  deepseek: { id: 'deepseek', name: 'DeepSeek', adapter: 'openai', baseUrl: 'https://api.deepseek.com/v1' },
  mistral: { id: 'mistral', name: 'Mistral', adapter: 'openai', baseUrl: 'https://api.mistral.ai/v1' },
  together: { id: 'together', name: 'Together AI', adapter: 'openai', baseUrl: 'https://api.together.xyz/v1' },
  xai: { id: 'xai', name: 'xAI', adapter: 'openai', baseUrl: 'https://api.x.ai/v1' },
  custom: { id: 'custom', name: 'Custom (OpenAI-compatible)', adapter: 'openai', baseUrl: null },
}

export const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/

export function isValidModelId(model: unknown): model is string {
  return typeof model === 'string' && MODEL_ID_PATTERN.test(model)
}

export interface Check { ok: boolean; reason?: string }

/** Shape only. Whether the provider accepts it is the provider's call. */
export function checkApiKeyFormat(key: unknown): Check & { key?: string } {
  if (typeof key !== 'string') return { ok: false, reason: 'Paste your API key.' }
  const trimmed = key.trim()
  if (trimmed.length < 8) return { ok: false, reason: 'That key is too short to be an API key.' }
  if (trimmed.length > 400) return { ok: false, reason: 'That key is too long to be an API key.' }
  // A stray newline or space inside a key survives a paste and then fails
  // every request with an authentication error that looks like the provider's
  // fault.
  if (/[\s\u0000-\u001f]/.test(trimmed)) {
    return { ok: false, reason: 'An API key has no spaces or line breaks in it.' }
  }
  return { ok: true, key: trimmed }
}

export function keyHint(key: string): string {
  return key.slice(-4)
}

/**
 * A custom endpoint. https only, a public host, the standard port.
 *
 * The same guard the knowledge-base fetcher uses, plus https: this address
 * receives the person's API key as a bearer token, and a key sent over plain
 * http is a key sent to whoever is on the path.
 */
export function checkBaseUrl(input: unknown): Check & { url?: string } {
  if (typeof input !== 'string') return { ok: false, reason: 'Enter the endpoint address.' }
  const raw = input.trim()
  if (/^http:\/\//i.test(raw)) {
    return { ok: false, reason: 'The endpoint must use https — your key is sent to it.' }
  }
  const c = checkUrl(raw)
  if (!c.ok) return { ok: false, reason: c.reason }

  const u = new URL(c.url!)
  if (u.protocol !== 'https:') return { ok: false, reason: 'The endpoint must use https.' }
  if (u.search) return { ok: false, reason: 'Leave the query string off the endpoint address.' }
  if (u.port && u.port !== '443') return { ok: false, reason: 'Only the standard https port is allowed.' }

  return { ok: true, url: `${u.origin}${u.pathname}`.replace(/\/+$/, '') }
}

// ── Sealing a key ────────────────────────────────────────────────────────────
//
// AES-256-GCM with a fresh 12-byte IV per key. The additional authenticated
// data binds the ciphertext to its account and provider, so a row copied onto
// another account — by a bug, or by someone with write access to the table —
// fails to decrypt instead of quietly spending the wrong person's key.

const VERSION = 'v1'

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

async function importMaster(masterKeyB64: string): Promise<CryptoKey> {
  let raw: Uint8Array
  try {
    raw = fromB64(masterKeyB64.trim())
  } catch {
    throw new Error('BYOK_ENCRYPTION_KEY is not valid base64')
  }
  if (raw.length !== 32) {
    throw new Error('BYOK_ENCRYPTION_KEY must decode to exactly 32 bytes')
  }
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export function aadFor(accountId: string, provider: string): Uint8Array {
  return new TextEncoder().encode(`${accountId}:${provider}`)
}

export async function encryptKey(
  plain: string, masterKeyB64: string, aad: Uint8Array,
): Promise<string> {
  const key = await importMaster(masterKeyB64)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad }, key, new TextEncoder().encode(plain),
  ))
  const packed = new Uint8Array(iv.length + ct.length)
  packed.set(iv, 0)
  packed.set(ct, iv.length)
  return `${VERSION}:${toB64(packed)}`
}

export async function decryptKey(
  blob: string, masterKeyB64: string, aad: Uint8Array,
): Promise<string> {
  const [version, body] = blob.split(':')
  if (version !== VERSION || !body) throw new Error('unrecognised key format')
  const packed = fromB64(body)
  if (packed.length < 13) throw new Error('truncated key')
  const key = await importMaster(masterKeyB64)
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: packed.slice(0, 12), additionalData: aad }, key, packed.slice(12),
  )
  return new TextDecoder().decode(pt)
}

// ── What to tell the person ──────────────────────────────────────────────────

/** A provider's HTTP status, as a sentence for the person who owns the key. */
export function describeKeyFailure(status: number, providerName: string, model?: string): string {
  if (status === 401 || status === 403) {
    return `${providerName} rejected this API key. Check it is current and has access to the model.`
  }
  if (status === 404 && model) {
    return `${providerName} has no model called "${model}" on this account. Choose another in Integrations.`
  }
  if (status === 400 && model) {
    return `${providerName} refused the request for "${model}". The model may not support tool calling — try a different one.`
  }
  if (status === 402) {
    return `${providerName} says this account is out of credit. Top it up with them and try again.`
  }
  if (status === 429) {
    return `${providerName} is rate-limiting this key. Wait a moment, or check the limits on your account with them.`
  }
  if (status >= 500) {
    return `${providerName} is having trouble right now. Try again in a moment.`
  }
  return `${providerName} returned an error (${status}).`
}
