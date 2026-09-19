// supabase/functions/_shared/knowledge/embed.ts
//
// Turning text into vectors, and coping when we cannot.
//
// Anthropic does not offer an embeddings endpoint, and this install is
// Anthropic-first. So semantic search depends on a second provider — OpenAI's
// text-embedding-3-small is the cheap default at $0.02 per million tokens,
// which makes a whole Bible about two cents to index.
//
// That dependency must not become a hard requirement. A knowledge base that
// refuses to accept a text because a key is missing is a broken feature; one
// that imports it and searches by words until the key arrives is a working
// feature with a smaller brain. Everything here is written so the caller can
// carry on without it.

import { isAllowedSecretName } from '../providers/secrets.ts'

export const DEFAULT_EMBED_MODEL = 'text-embedding-3-small'
export const EMBED_DIMENSIONS = 1536

/** $0.02 per MTok, in micros per million tokens. */
export const DEFAULT_EMBED_MICROS_PER_MTOK = 20_000

export interface EmbedConfig {
  model: string
  baseUrl: string
  apiKey: string
  dimensions: number
}

/**
 * Resolve an embedding provider, or null.
 *
 * Null is an ordinary outcome, not an error: it means this install has no
 * embedding key and the knowledge base runs on text search.
 */
export function embedConfig(): EmbedConfig | null {
  // A dedicated variable first, so embeddings can be pointed at a different
  // provider (or a different account) from chat without disturbing either.
  const secretName = Deno.env.get('EMBEDDING_SECRET_NAME') ?? 'OPENAI_API_KEY'
  if (!isAllowedSecretName(secretName)) {
    console.error(`[embed] refusing to read secret '${secretName}'`)
    return null
  }

  const apiKey = Deno.env.get(secretName)
  if (!apiKey) return null

  return {
    model: Deno.env.get('EMBEDDING_MODEL') ?? DEFAULT_EMBED_MODEL,
    baseUrl: Deno.env.get('EMBEDDING_BASE_URL') ?? 'https://api.openai.com/v1',
    apiKey,
    dimensions: Number(Deno.env.get('EMBEDDING_DIMENSIONS') ?? EMBED_DIMENSIONS),
  }
}

export class EmbedError extends Error {
  constructor(message: string, readonly status: number, readonly body?: string) {
    super(message)
    this.name = 'EmbedError'
  }
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500
  }
}

export interface EmbedResult {
  vectors: number[][]
  tokens: number
  model: string
}

/**
 * Embed a batch of texts.
 *
 * The order of the returned vectors matters enormously and is checked rather
 * than assumed: the API returns an `index` on each item, and a provider or
 * proxy that reorders them would attach every passage to the wrong vector.
 * Nothing would error; search would simply return the wrong scripture for
 * every question, which is close to undetectable from the outside.
 */
export async function embedBatch(
  texts: string[],
  cfg: EmbedConfig,
  signal?: AbortSignal,
): Promise<EmbedResult> {
  if (texts.length === 0) return { vectors: [], tokens: 0, model: cfg.model }

  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/embeddings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      input: texts,
      dimensions: cfg.dimensions,
    }),
    signal,
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new EmbedError(`embeddings ${res.status}`, res.status, body.slice(0, 500))
  }

  const json = await res.json() as {
    data?: Array<{ index?: number; embedding?: number[] }>
    usage?: { total_tokens?: number }
  }

  const data = json.data ?? []
  if (data.length !== texts.length) {
    throw new EmbedError(
      `asked for ${texts.length} embeddings, got ${data.length}`, 502,
    )
  }

  // Place each vector by its stated index rather than by arrival order.
  const vectors: number[][] = new Array(texts.length)
  for (let i = 0; i < data.length; i++) {
    const item = data[i]
    const at = item.index ?? i
    if (at < 0 || at >= texts.length || !item.embedding) {
      throw new EmbedError(`embedding ${i} has a bad index`, 502)
    }
    if (item.embedding.length !== cfg.dimensions) {
      // A dimension mismatch stores silently and then never matches anything.
      throw new EmbedError(
        `embedding has ${item.embedding.length} dimensions, expected ${cfg.dimensions}`, 502,
      )
    }
    vectors[at] = item.embedding
  }

  for (let i = 0; i < vectors.length; i++) {
    if (!vectors[i]) throw new EmbedError(`no embedding returned for item ${i}`, 502)
  }

  return {
    vectors,
    tokens: json.usage?.total_tokens ?? 0,
    model: cfg.model,
  }
}

/**
 * How many texts to send at once.
 *
 * Bounded by count and by total size: one request carrying a whole book hits
 * the provider's payload limit and fails the entire import, where twenty
 * smaller requests would each have succeeded.
 */
export function batchTexts(
  texts: string[],
  maxPerBatch = 96,
  maxCharsPerBatch = 90_000,
): string[][] {
  const batches: string[][] = []
  let cur: string[] = []
  let chars = 0

  for (const t of texts) {
    if (cur.length && (cur.length >= maxPerBatch || chars + t.length > maxCharsPerBatch)) {
      batches.push(cur)
      cur = []
      chars = 0
    }
    cur.push(t)
    chars += t.length
  }
  if (cur.length) batches.push(cur)
  return batches
}

/** Postgres vector literal: '[0.1,0.2,...]'. */
export function toVectorLiteral(v: number[]): string {
  return `[${v.join(',')}]`
}
