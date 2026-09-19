// supabase/functions/_shared/providers/openai-responses.ts
//
// OpenAI's Responses API. Required for reasoning-family models (o1/o3/o4,
// gpt-6) — they reject function tools on /v1/chat/completions outright:
//   "Function tools with reasoning_effort are not supported for gpt-6-astra
//    in /v1/chat/completions. To use function tools, use /v1/responses..."
// Same canonical request/event shape as the chat-completions adapter; only
// the wire format differs.

import {
  type Adapter, type Block, type CompletionRequest, type Message,
  type ProviderConfig, type StreamEvent, type ToolDef,
  ProviderError,
} from './types.ts'
import { readSSE } from './sse.ts'

interface ResponsesTool {
  type: 'function'
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** Anthropic tool defs → Responses API function tools. Flat, unlike chat-completions. */
export function convertTools(tools: ToolDef[] | undefined): ResponsesTool[] | undefined {
  if (!tools?.length) return undefined
  return tools.map((t) => ({
    type: 'function' as const,
    name: t.name,
    description: t.description ?? '',
    parameters: t.input_schema ?? { type: 'object', properties: {} },
  }))
}

type ResponsesInputItem =
  | { type: 'message'; role: 'user' | 'assistant'; content: string }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string }

function blocksOf(content: string | Block[]): Block[] {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content
}

/**
 * Anthropic-shaped messages → Responses API input items. `system` is not part
 * of this array — it is the top-level `instructions` field on this endpoint.
 */
export function convertInput(messages: Message[]): ResponsesInputItem[] {
  const out: ResponsesInputItem[] = []

  for (const m of messages) {
    const blocks = blocksOf(m.content)

    if (m.role === 'assistant') {
      const text = blocks.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
        .map((b) => b.text).join('')
      if (text) out.push({ type: 'message', role: 'assistant', content: text })

      const calls = blocks.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
      for (const c of calls) {
        out.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.input ?? {}) })
      }
      continue
    }

    // A user turn. Tool results go first, as their own items, directly after
    // the assistant turn that asked for them.
    const results = blocks.filter((b): b is Extract<Block, { type: 'tool_result' }> => b.type === 'tool_result')
    for (const r of results) {
      out.push({
        type: 'function_call_output',
        call_id: r.tool_use_id,
        output: typeof r.content === 'string' ? r.content : JSON.stringify(r.content),
      })
    }

    const text = blocks.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text).join('')
    if (text) out.push({ type: 'message', role: 'user', content: text })
  }

  return out
}

export function buildBody(req: CompletionRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: req.model,
    input: convertInput(req.messages),
    max_output_tokens: req.maxTokens ?? 4096,
    stream: true,
  }
  if (req.system) body.instructions = req.system
  const tools = convertTools(req.tools)
  if (tools) body.tools = tools
  if (typeof req.temperature === 'number') body.temperature = req.temperature
  return body
}

interface FunctionCallState { callId: string }

export const openaiResponsesAdapter: Adapter = {
  name: 'openai-responses',

  async *stream(req: CompletionRequest, cfg: ProviderConfig): AsyncGenerator<StreamEvent> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.apiKey}`,
    }
    if (cfg.referer) headers['http-referer'] = cfg.referer
    if (cfg.title) headers['x-title'] = cfg.title

    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/responses`, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildBody(req)),
      signal: req.signal,
    })

    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '')
      throw new ProviderError(`${cfg.id} ${res.status}`, res.status, cfg.id, body.slice(0, 500))
    }

    // item_id -> call_id. function_call_arguments events only carry item_id;
    // everything else in this codebase (tool_result.tool_use_id, the next
    // request's function_call_output) keys off call_id.
    const calls = new Map<string, FunctionCallState>()
    let sawStop = false

    for await (const { data } of readSSE(res.body)) {
      const chunk = data as Record<string, unknown>
      const type = chunk.type as string | undefined

      if (type === 'error') {
        const e = chunk as { message?: string }
        throw new ProviderError(e.message ?? 'upstream error', 502, cfg.id)
      }

      if (type === 'response.output_item.added') {
        const item = chunk.item as Record<string, unknown>
        if (item?.type === 'function_call') {
          const callId = String(item.call_id)
          calls.set(String(item.id), { callId })
          yield { type: 'tool_start', id: callId, name: String(item.name) }
        }
        continue
      }

      if (type === 'response.function_call_arguments.delta') {
        const state = calls.get(String(chunk.item_id))
        if (state) yield { type: 'tool_input', id: state.callId, partial: String(chunk.delta) }
        continue
      }

      if (type === 'response.output_item.done') {
        const item = chunk.item as Record<string, unknown>
        if (item?.type === 'function_call') yield { type: 'tool_end', id: String(item.call_id) }
        continue
      }

      if (type === 'response.output_text.delta') {
        yield { type: 'text', delta: String(chunk.delta) }
        continue
      }

      if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') {
        const response = chunk.response as Record<string, unknown> | undefined
        const usage = response?.usage as Record<string, unknown> | undefined
        if (usage) {
          const inputDetails = usage.input_tokens_details as Record<string, unknown> | undefined
          const cached = Number(inputDetails?.cached_tokens ?? 0)
          const input = Number(usage.input_tokens ?? 0)
          yield {
            type: 'usage',
            input: Math.max(input - cached, 0),
            output: Number(usage.output_tokens ?? 0),
            cacheRead: cached,
            cacheWrite: 0,
          }
        }
        sawStop = true
        const status = response?.status as string | undefined
        yield { type: 'stop', reason: calls.size ? 'tool_use' : (status ?? 'end_turn') }
        if (type === 'response.failed') {
          const error = response?.error as { message?: string } | undefined
          throw new ProviderError(error?.message ?? 'response failed', 502, cfg.id)
        }
        continue
      }
    }

    // A stream that ends without response.completed/incomplete/failed leaves
    // tool calls unclosed, and the caller waits for arguments that never arrive.
    if (!sawStop) {
      for (const state of calls.values()) yield { type: 'tool_end', id: state.callId }
      yield { type: 'stop', reason: 'incomplete' }
    }
  },
}
