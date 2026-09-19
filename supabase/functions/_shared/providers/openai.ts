// supabase/functions/_shared/providers/openai.ts
//
// The chat-completions wire format, which OpenAI, OpenRouter, DeepSeek, Groq,
// Together and Mistral all speak. One adapter, most of the market.
//
// Everything that converts is a pure exported function, because this is where
// the bugs live: a dropped tool_call_id or a mis-ordered tool message produces
// a 400 from the provider with a message that does not say which message was
// wrong. Easier to assert than to debug.

import {
  type Adapter, type Block, type CompletionRequest, type Message,
  type ProviderConfig, type StreamEvent, type ToolDef,
  ProviderError,
} from './types.ts'
import { readSSE } from './sse.ts'

export interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content?: string | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

/** Anthropic tool defs → OpenAI function defs. */
export function convertTools(tools: ToolDef[] | undefined) {
  if (!tools?.length) return undefined
  return tools.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description ?? '',
      // Same JSON Schema, different key. That is the whole difference.
      parameters: t.input_schema ?? { type: 'object', properties: {} },
    },
  }))
}

function blocksOf(content: string | Block[]): Block[] {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content
}

/**
 * Anthropic messages → OpenAI messages.
 *
 * Three rules the provider enforces and will not explain:
 *   1. every tool_call needs a matching `tool` message,
 *   2. those messages must follow the assistant turn that made the calls,
 *   3. an assistant turn with tool_calls may have null content, but not an
 *      absent one on some providers.
 *
 * Anthropic puts tool results in the NEXT user message, which is why the
 * conversion is not one-to-one: one user message can become several.
 */
export function convertMessages(messages: Message[], system?: string): OpenAIMessage[] {
  const out: OpenAIMessage[] = []
  if (system) out.push({ role: 'system', content: system })

  for (const m of messages) {
    const blocks = blocksOf(m.content)

    if (m.role === 'assistant') {
      const text = blocks.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
        .map((b) => b.text).join('')
      const calls = blocks.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')

      const msg: OpenAIMessage = { role: 'assistant', content: text || null }
      if (calls.length) {
        msg.tool_calls = calls.map((c) => ({
          id: c.id,
          type: 'function' as const,
          function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) },
        }))
      }
      out.push(msg)
      continue
    }

    // A user turn. Tool results come out first, as their own messages, so they
    // sit directly after the assistant turn that asked for them.
    const results = blocks.filter((b): b is Extract<Block, { type: 'tool_result' }> => b.type === 'tool_result')
    for (const r of results) {
      out.push({
        role: 'tool',
        tool_call_id: r.tool_use_id,
        content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content),
      })
    }

    const text = blocks.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text).join('')
    // A user turn that was nothing but tool results adds no user message —
    // sending an empty one is a 400 on several providers.
    if (text) out.push({ role: 'user', content: text })
  }

  return out
}

// Newer OpenAI reasoning-family models (o1/o3/o4, gpt-6) reject `max_tokens`
// and require `max_completion_tokens` instead — same meaning, different key.
const REQUIRES_MAX_COMPLETION_TOKENS = /^(o1|o3|o4|gpt-6)(\D|$)/i

export function buildBody(req: CompletionRequest): Record<string, unknown> {
  const tokenKey = REQUIRES_MAX_COMPLETION_TOKENS.test(req.model) ? 'max_completion_tokens' : 'max_tokens'
  const body: Record<string, unknown> = {
    model: req.model,
    messages: convertMessages(req.messages, req.system),
    [tokenKey]: req.maxTokens ?? 4096,
    stream: true,
    // Without this, a streamed response reports no usage at all and every
    // call bills as zero tokens.
    stream_options: { include_usage: true },
  }
  const tools = convertTools(req.tools)
  if (tools) body.tools = tools
  if (typeof req.temperature === 'number') body.temperature = req.temperature
  return body
}

/**
 * Normalise a usage block.
 *
 * The subtraction is the part that matters. Anthropic reports cache tokens
 * SEPARATELY from input_tokens; OpenAI reports cached_tokens as a SUBSET of
 * prompt_tokens. Passing both through unchanged bills cached input twice.
 */
export function normaliseUsage(u: Record<string, unknown> | undefined): StreamEvent | null {
  if (!u) return null
  const prompt = (u.prompt_tokens as number) ?? 0
  const completion = (u.completion_tokens as number) ?? 0
  const details = u.prompt_tokens_details as { cached_tokens?: number } | undefined
  const cached = details?.cached_tokens ?? 0
  return {
    type: 'usage',
    input: Math.max(prompt - cached, 0),
    output: completion,
    cacheRead: cached,
    cacheWrite: 0,
  }
}

interface ToolCallState { id: string; name: string; started: boolean }

/**
 * One chat-completions chunk → normalised events.
 *
 * `calls` tracks per-index state across chunks: the id and name arrive on the
 * first fragment only, and every later fragment identifies itself by index
 * alone. Losing that map turns arguments into orphans.
 */
export function translateChunk(
  chunk: Record<string, unknown>,
  calls: Map<number, ToolCallState>,
): StreamEvent[] {
  const out: StreamEvent[] = []

  const usage = normaliseUsage(chunk.usage as Record<string, unknown> | undefined)
  if (usage) out.push(usage)

  const choice = (chunk.choices as Array<Record<string, unknown>> | undefined)?.[0]
  if (!choice) return out

  const delta = choice.delta as {
    content?: string | null
    tool_calls?: Array<{
      index: number
      id?: string
      function?: { name?: string; arguments?: string }
    }>
  } | undefined

  if (delta?.content) out.push({ type: 'text', delta: delta.content })

  for (const tc of delta?.tool_calls ?? []) {
    const idx = tc.index ?? 0
    let state = calls.get(idx)

    if (!state) {
      state = { id: tc.id ?? `call_${idx}`, name: tc.function?.name ?? '', started: false }
      calls.set(idx, state)
    }
    // Some providers send the id on the first chunk and the name on the
    // second. Fill in whatever turns up.
    if (tc.id) state.id = tc.id
    if (tc.function?.name) state.name = tc.function.name

    if (!state.started && state.name) {
      state.started = true
      out.push({ type: 'tool_start', id: state.id, name: state.name })
    }

    const args = tc.function?.arguments
    if (args && state.started) out.push({ type: 'tool_input', id: state.id, partial: args })
  }

  const finish = choice.finish_reason as string | null | undefined
  if (finish) {
    // Tool calls are only complete when the turn is: there is no per-call stop
    // event in this format.
    for (const state of calls.values()) {
      if (state.started) out.push({ type: 'tool_end', id: state.id })
    }
    calls.clear()
    out.push({ type: 'stop', reason: finish === 'tool_calls' ? 'tool_use' : finish })
  }

  return out
}

export const openaiAdapter: Adapter = {
  name: 'openai',

  async *stream(req: CompletionRequest, cfg: ProviderConfig): AsyncGenerator<StreamEvent> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.apiKey}`,
    }
    // OpenRouter attributes traffic by these and rate-limits anonymous callers
    // harder. Harmless everywhere else.
    if (cfg.referer) headers['http-referer'] = cfg.referer
    if (cfg.title) headers['x-title'] = cfg.title

    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildBody(req)),
      signal: req.signal,
    })

    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '')
      throw new ProviderError(
        `${cfg.id} ${res.status}`, res.status, cfg.id, body.slice(0, 500),
      )
    }

    const calls = new Map<number, ToolCallState>()
    let sawStop = false

    for await (const { data } of readSSE(res.body)) {
      const chunk = data as Record<string, unknown>
      // OpenRouter reports upstream failures as a 200 with an error body.
      if (chunk.error) {
        const e = chunk.error as { message?: string; code?: number }
        throw new ProviderError(e.message ?? 'upstream error', e.code ?? 502, cfg.id)
      }
      for (const ev of translateChunk(chunk, calls)) {
        if (ev.type === 'stop') sawStop = true
        yield ev
      }
    }

    // A stream that ends without a finish_reason leaves tool calls unclosed,
    // and the caller waits for arguments that will never arrive.
    if (!sawStop) {
      for (const state of calls.values()) {
        if (state.started) yield { type: 'tool_end', id: state.id }
      }
      yield { type: 'stop', reason: 'incomplete' }
    }
  },
}
