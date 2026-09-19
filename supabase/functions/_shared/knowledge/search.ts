// supabase/functions/_shared/knowledge/search.ts
//
// Finding the right passage — shared by the search endpoint and by the chat
// tool, so the assistant and the user's own search box can never disagree
// about what is in the library.

import { embedConfig, embedBatch, toVectorLiteral } from './embed.ts'

export interface Passage {
  chunk_id: string
  source_id: string
  source_title: string
  reference: string | null
  content: string
  score: number
}

export interface SearchResult {
  passages: Passage[]
  /** How it was found, so the caller can tell the user when it matters. */
  method: 'semantic' | 'text' | 'hybrid'
  note?: string
}

type Db = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
}

/**
 * Merge two ranked lists.
 *
 * Reciprocal rank fusion: each passage scores 1/(k + rank) in each list it
 * appears in, and the scores add. It needs no comparison between a cosine
 * similarity and a ts_rank — two numbers on entirely different scales that
 * cannot be sensibly averaged — and it rewards a passage that both methods
 * liked, which is the signal worth having.
 */
export function fuseRankings(lists: Passage[][], k = 60, limit = 6): Passage[] {
  const scores = new Map<string, { passage: Passage; score: number }>()

  for (const list of lists) {
    list.forEach((p, rank) => {
      const existing = scores.get(p.chunk_id)
      const add = 1 / (k + rank + 1)
      if (existing) existing.score += add
      else scores.set(p.chunk_id, { passage: p, score: add })
    })
  }

  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ passage, score }) => ({ ...passage, score }))
}

export async function searchKnowledge(
  db: Db,
  accountId: string,
  query: string,
  opts: { limit?: number; sourceId?: string | null } = {},
): Promise<SearchResult> {
  const limit = Math.min(Math.max(opts.limit ?? 6, 1), 20)
  const sourceId = opts.sourceId ?? null

  // Word search always runs. It is fast, free, and it is the only thing that
  // reliably finds an exact phrase someone is half-remembering.
  const textPromise = db.rpc('search_knowledge_text', {
    target_account: accountId,
    query_text: query,
    max_results: limit,
    only_source: sourceId,
  })

  const cfg = embedConfig()

  if (!cfg) {
    const { data, error } = await textPromise
    if (error) throw new Error(String((error as { message?: string }).message ?? error))
    return {
      passages: (data ?? []) as Passage[],
      method: 'text',
      note: 'Searched by words. Semantic search needs an embedding key.',
    }
  }

  // Both, then fused.
  const [textRes, semanticRes] = await Promise.allSettled([
    textPromise,
    (async () => {
      const { vectors } = await embedBatch([query], cfg)
      return db.rpc('search_knowledge_semantic', {
        target_account: accountId,
        query_embedding: toVectorLiteral(vectors[0]),
        max_results: limit,
        min_similarity: 0.15,
        only_source: sourceId,
      })
    })(),
  ])

  const textHits = textRes.status === 'fulfilled' && !textRes.value.error
    ? (textRes.value.data ?? []) as Passage[] : []

  let semanticHits: Passage[] = []
  let note: string | undefined

  if (semanticRes.status === 'fulfilled' && !semanticRes.value.error) {
    semanticHits = (semanticRes.value.data ?? []) as Passage[]
  } else {
    // Degrade rather than fail. A question answered from word search is worth
    // far more to the person asking than an error about an embedding service.
    const reason = semanticRes.status === 'rejected'
      ? (semanticRes.reason as Error)?.message
      : String((semanticRes.value.error as { message?: string })?.message ?? '')
    console.warn('[knowledge] semantic search unavailable:', reason)
    note = 'Searched by words only — the semantic index was unavailable.'
  }

  if (!semanticHits.length) {
    return { passages: textHits.slice(0, limit), method: 'text', note }
  }
  if (!textHits.length) {
    return { passages: semanticHits.slice(0, limit), method: 'semantic', note }
  }

  return { passages: fuseRankings([semanticHits, textHits], 60, limit), method: 'hybrid', note }
}

/**
 * Format passages for a model, with the instruction attached to the data.
 *
 * The rule travels WITH the passages rather than living only in the system
 * prompt, because this block is what the model sees at the moment it decides
 * what to write. A reminder 4,000 tokens earlier competes with everything
 * since; one sitting directly above the text does not.
 */
export function formatForModel(result: SearchResult, query: string): string {
  if (result.passages.length === 0) {
    return [
      `No passage in this person's knowledge base matches "${query}".`,
      '',
      'Say so plainly. Do NOT supply a verse or passage from memory —',
      'a misremembered reference is worse than an honest "I could not find it".',
      'You may offer to search differently, or discuss the question without',
      'quoting anything.',
    ].join('\n')
  }

  const lines = [
    `${result.passages.length} passage(s) from this person's knowledge base, for "${query}":`,
    '',
    'QUOTE ONLY FROM THE TEXT BELOW. Reproduce wording exactly and always give',
    'the reference with it. Do not quote anything that is not here, and do not',
    'correct, modernise or smooth what is here — this is the translation they',
    'chose to keep.',
    '',
  ]

  for (const p of result.passages) {
    lines.push(`--- ${p.reference ?? 'untitled passage'} (${p.source_title})`)
    lines.push(p.content)
    lines.push('')
  }

  if (result.note) lines.push(`(${result.note})`)
  return lines.join('\n')
}
