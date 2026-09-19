// supabase/functions/_shared/providers/anthropic.ts
//
// The canonical format, so this adapter is mostly a pass-through. It exists
// anyway, because the moment one call site special-cases "if anthropic, skip
// the adapter" the two paths start drifting and only one of them gets fixed.

import {
  type Adapter, type CompletionRequest, type ProviderConfig, type StreamEvent,
  ProviderError,
} from './types.ts'
import { readSSE } from './sse.ts'

export const ANTHROPIC_VERSION = '2023-06-01'

export function buildBody(req: CompletionRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens ?? 4096,
    messages: req.messages,
    stream: true,
  }
  if (req.system) body.system = req.system
  if (req.tools?.length) body.tools = req.tools
  if (typeof req.temperature === 'number') body.temperature = req.temperature
  return body
}

/**
 * Turn one Anthropic stream event into zero or more normalised ones.
 *
 * Pure, so it can be tested against recorded event sequences without a
 * network. The block index → tool id map is the caller's, because Anthropic
 * identifies blocks by index in deltas but by id in starts.
 */
export function translateEvent(
  ev: { type?: string; [k: string]: unknown },
  blocks: Map<number, { type: string; id?: string }>,
): StreamEvent[] {
  const out: StreamEvent[] = []

  switch (ev.type) {
    case 'message_start': {
      const u = (ev.message as { usage?: Record<string, number> } | undefined)?.usage
      if (u) {
        out.push({
          type: 'usage',
          input: u.input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          // Not included in input_tokens. Dropping these under-bills every
          // cached call, which is most of them once a conversation is long.
          cacheWrite: u.cache_creation_input_tokens ?? 0,
          cacheRead: u.cache_read_input_tokens ?? 0,
        })
      }
      break
    }

    case 'content_block_start': {
      const idx = ev.index as number
      const cb = ev.content_block as { type: string; id?: string; name?: string }
      blocks.set(idx, { type: cb.type, id: cb.id })
      if (cb.type === 'tool_use' && cb.id && cb.name) {
        out.push({ type: 'tool_start', id: cb.id, name: cb.name })
      }
      break
    }

    case 'content_block_delta': {
      const idx = ev.index as number
      const d = ev.delta as { type: string; text?: string; partial_json?: string }
      if (d.type === 'text_delta' && d.text) {
        out.push({ type: 'text', delta: d.text })
      } else if (d.type === 'input_json_delta') {
        const id = blocks.get(idx)?.id
        // partial_json can legitimately be '' — `?? ''` rather than `|| ''`
        // keeps the event, and concatenating '' is harmless.
        if (id) out.push({ type: 'tool_input', id, partial: d.partial_json ?? '' })
      }
      break
    }

    case 'content_block_stop': {
      const idx = ev.index as number
      const b = blocks.get(idx)
      if (b?.type === 'tool_use' && b.id) out.push({ type: 'tool_end', id: b.id })
      blocks.delete(idx)
      break
    }

    case 'message_delta': {
      const u = ev.usage as { output_tokens?: number } | undefined
      if (u?.output_tokens) out.push({ type: 'usage', output: u.output_tokens })
      const d = ev.delta as { stop_reason?: string } | undefined
      if (d?.stop_reason) out.push({ type: 'stop', reason: d.stop_reason })
      break
    }

    case 'error': {
      const e = ev.error as { message?: string } | undefined
      throw new ProviderError(e?.message ?? 'stream error', 502, 'anthropic')
    }
  }

  return out
}

export const anthropicAdapter: Adapter = {
  name: 'anthropic',

  async *stream(req: CompletionRequest, cfg: ProviderConfig): AsyncGenerator<StreamEvent> {
    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(buildBody(req)),
      signal: req.signal,
    })

    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '')
      throw new ProviderError(
        `anthropic ${res.status}`, res.status, cfg.id, body.slice(0, 500),
      )
    }

    const blocks = new Map<number, { type: string; id?: string }>()
    for await (const { data } of readSSE(res.body)) {
      for (const e of translateEvent(data as Record<string, unknown>, blocks)) yield e
    }
  },
}
