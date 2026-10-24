import { describe, it, expect, beforeEach } from 'vitest'

import { splitEvents, eventData, eventName } from '../../../../supabase/functions/_shared/providers/sse.ts'
import { translateEvent, buildBody as anthropicBody } from '../../../../supabase/functions/_shared/providers/anthropic.ts'
import {
  convertMessages, convertTools, normaliseUsage, translateChunk,
  buildBody as openaiBody,
} from '../../../../supabase/functions/_shared/providers/openai.ts'
import { isAllowedSecretName, SECRET_NAME_PATTERN } from '../../../../supabase/functions/_shared/providers/secrets.ts'
import { ProviderError } from '../../../../supabase/functions/_shared/providers/types.ts'
import {
  streamWithFallback, candidateChain, shouldFallBack,
  noteProviderBlocked, isProviderSkipped, clearBlockedProviders,
} from '../../../../supabase/functions/_shared/providers/fallback.ts'

// A blocked provider is remembered across calls; without this reset one test's
// 401 would silently skip candidates in the next.
beforeEach(() => clearBlockedProviders())

// ─── SSE framing ──────────────────────────────────────────────────────────────

describe('splitEvents', () => {
  it('returns complete events and keeps the remainder', () => {
    const { events, rest } = splitEvents('data: {"a":1}\n\ndata: {"b":2}\n\ndata: {"c"')
    expect(events).toEqual(['data: {"a":1}', 'data: {"b":2}'])
    expect(rest).toBe('data: {"c"')
  })

  it('holds a partial event rather than emitting it', () => {
    // This is the whole reason the buffer exists: a chunk boundary inside a
    // JSON string used to produce a rare unparseable event under load.
    const { events, rest } = splitEvents('data: {"text":"hel')
    expect(events).toEqual([])
    expect(rest).toBe('data: {"text":"hel')
  })

  it('handles CRLF line endings', () => {
    const { events } = splitEvents('data: {"a":1}\r\n\r\n')
    expect(events).toEqual(['data: {"a":1}'])
  })

  it('drops blank filler between events', () => {
    const { events } = splitEvents('data: 1\n\n\n\ndata: 2\n\n')
    expect(events).toEqual(['data: 1', 'data: 2'])
  })
})

describe('eventData', () => {
  it('strips the prefix and one leading space', () => {
    expect(eventData('data: {"a":1}')).toBe('{"a":1}')
    expect(eventData('data:{"a":1}')).toBe('{"a":1}')
  })

  it('joins multi-line data with newlines, per the spec', () => {
    expect(eventData('data: {\ndata:   "a": 1\ndata: }')).toBe('{\n  "a": 1\n}')
  })

  it('ignores keep-alive comments', () => {
    expect(eventData(': ping')).toBeNull()
  })

  it('reads the event name when there is one', () => {
    expect(eventName('event: message_start\ndata: {}')).toBe('message_start')
    expect(eventName('data: {}')).toBeNull()
  })
})

// ─── Anthropic translation ────────────────────────────────────────────────────

describe('anthropic translateEvent', () => {
  const run = (events) => {
    const blocks = new Map()
    return events.flatMap((e) => translateEvent(e, blocks))
  }

  it('captures cache tokens as their own counts', () => {
    // These are NOT part of input_tokens. Folding them in, or dropping them,
    // mis-bills every cached call — and once a conversation is long, that is
    // most calls.
    const out = run([{
      type: 'message_start',
      message: {
        usage: {
          input_tokens: 100, output_tokens: 1,
          cache_creation_input_tokens: 2000, cache_read_input_tokens: 8000,
        },
      },
    }])
    expect(out[0]).toEqual({
      type: 'usage', input: 100, output: 1, cacheWrite: 2000, cacheRead: 8000,
    })
  })

  it('emits text deltas in order', () => {
    const out = run([
      { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } },
    ])
    expect(out.filter((e) => e.type === 'text').map((e) => e.delta).join('')).toBe('Hello')
  })

  it('carries a tool call from start to end with its arguments', () => {
    const out = run([
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu_1', name: 'create_task' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"ti' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: 'tle":"x"}' } },
      { type: 'content_block_stop', index: 0 },
    ])
    expect(out[0]).toEqual({ type: 'tool_start', id: 'tu_1', name: 'create_task' })
    const args = out.filter((e) => e.type === 'tool_input').map((e) => e.partial).join('')
    expect(JSON.parse(args)).toEqual({ title: 'x' })
    expect(out.at(-1)).toEqual({ type: 'tool_end', id: 'tu_1' })
  })

  it('keeps two concurrent tool calls apart by index', () => {
    const out = run([
      { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'a', name: 'one' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'b', name: 'two' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'B' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: 'A' } },
    ])
    const inputs = out.filter((e) => e.type === 'tool_input')
    expect(inputs).toEqual([
      { type: 'tool_input', id: 'b', partial: 'B' },
      { type: 'tool_input', id: 'a', partial: 'A' },
    ])
  })

  it('adds output tokens from message_delta', () => {
    const out = run([{ type: 'message_delta', usage: { output_tokens: 42 }, delta: { stop_reason: 'end_turn' } }])
    expect(out).toContainEqual({ type: 'usage', output: 42 })
    expect(out).toContainEqual({ type: 'stop', reason: 'end_turn' })
  })

  it('throws on a mid-stream error event rather than ending quietly', () => {
    expect(() => run([{ type: 'error', error: { message: 'overloaded' } }])).toThrow(/overloaded/)
  })
})

describe('anthropic buildBody', () => {
  it('omits tools entirely when there are none', () => {
    // An empty tools array is rejected by the API.
    expect(anthropicBody({ model: 'm', messages: [] }).tools).toBeUndefined()
    expect(anthropicBody({ model: 'm', messages: [], tools: [] }).tools).toBeUndefined()
  })

  it('always streams', () => {
    expect(anthropicBody({ model: 'm', messages: [] }).stream).toBe(true)
  })
})

// ─── OpenAI conversion ────────────────────────────────────────────────────────

describe('convertTools', () => {
  it('moves input_schema to parameters', () => {
    const [t] = convertTools([
      { name: 'create_task', description: 'Make one', input_schema: { type: 'object', properties: { title: { type: 'string' } } } },
    ])
    expect(t).toEqual({
      type: 'function',
      function: {
        name: 'create_task',
        description: 'Make one',
        parameters: { type: 'object', properties: { title: { type: 'string' } } },
      },
    })
  })

  it('gives a schema-less tool an empty object schema rather than undefined', () => {
    const [t] = convertTools([{ name: 'ping' }])
    expect(t.function.parameters).toEqual({ type: 'object', properties: {} })
  })

  it('returns undefined for no tools', () => {
    expect(convertTools([])).toBeUndefined()
    expect(convertTools(undefined)).toBeUndefined()
  })
})

describe('convertMessages', () => {
  it('puts the system prompt first, as a message', () => {
    const out = convertMessages([{ role: 'user', content: 'hi' }], 'You are WISE.')
    expect(out[0]).toEqual({ role: 'system', content: 'You are WISE.' })
    expect(out[1]).toEqual({ role: 'user', content: 'hi' })
  })

  it('turns tool_use blocks into tool_calls with stringified arguments', () => {
    const out = convertMessages([
      { role: 'assistant', content: [
        { type: 'text', text: 'On it.' },
        { type: 'tool_use', id: 'tu_1', name: 'create_task', input: { title: 'Call mum' } },
      ] },
    ])
    expect(out[0].content).toBe('On it.')
    expect(out[0].tool_calls).toEqual([{
      id: 'tu_1',
      type: 'function',
      function: { name: 'create_task', arguments: '{"title":"Call mum"}' },
    }])
  })

  it('keeps tool results directly after the call that asked for them', () => {
    // The provider rejects the request outright if a tool message does not
    // follow its assistant turn, with an error that names no message.
    const out = convertMessages([
      { role: 'user', content: 'add a task' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'create_task', input: {} }] },
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'tu_1', content: '{"ok":true}' },
        { type: 'text', text: 'thanks' },
      ] },
    ])
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(out[2].tool_call_id).toBe('tu_1')
  })

  it('emits no user message when a turn was only tool results', () => {
    // An empty user message is a 400 on several providers.
    const out = convertMessages([
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] },
    ])
    expect(out.map((m) => m.role)).toEqual(['assistant', 'tool'])
  })

  it('pairs every tool_call with exactly one tool message', () => {
    const out = convertMessages([
      { role: 'assistant', content: [
        { type: 'tool_use', id: 'a', name: 'one', input: {} },
        { type: 'tool_use', id: 'b', name: 'two', input: {} },
      ] },
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'a', content: '1' },
        { type: 'tool_result', tool_use_id: 'b', content: '2' },
      ] },
    ])
    const callIds = out.flatMap((m) => m.tool_calls?.map((c) => c.id) ?? [])
    const resultIds = out.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)
    expect(resultIds.sort()).toEqual(callIds.sort())
  })

  it('gives an assistant turn with only tool calls null content, not undefined', () => {
    const out = convertMessages([
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }] },
    ])
    expect(out[0].content).toBeNull()
    expect('content' in out[0]).toBe(true)
  })

  it('accepts plain string content', () => {
    const out = convertMessages([{ role: 'user', content: 'hello' }])
    expect(out[0]).toEqual({ role: 'user', content: 'hello' })
  })

  it('stringifies a non-string tool result', () => {
    const out = convertMessages([
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: { ok: true } }] },
    ])
    expect(out[1].content).toBe('{"ok":true}')
  })
})

describe('normaliseUsage', () => {
  it('subtracts cached tokens from the input count', () => {
    // OpenAI counts cached tokens INSIDE prompt_tokens; Anthropic counts them
    // outside input_tokens. Passing both straight through bills cached input
    // twice — silently, and only on long conversations.
    expect(normaliseUsage({
      prompt_tokens: 10000,
      completion_tokens: 500,
      prompt_tokens_details: { cached_tokens: 8000 },
    })).toEqual({ type: 'usage', input: 2000, output: 500, cacheRead: 8000, cacheWrite: 0 })
  })

  it('handles a provider that reports no cache detail', () => {
    expect(normaliseUsage({ prompt_tokens: 100, completion_tokens: 5 }))
      .toEqual({ type: 'usage', input: 100, output: 5, cacheRead: 0, cacheWrite: 0 })
  })

  it('never reports negative input', () => {
    expect(normaliseUsage({ prompt_tokens: 5, prompt_tokens_details: { cached_tokens: 50 } }).input).toBe(0)
  })

  it('returns null when there is no usage block', () => {
    expect(normaliseUsage(undefined)).toBeNull()
  })
})

describe('translateChunk', () => {
  const run = (chunks) => {
    const calls = new Map()
    return chunks.flatMap((c) => translateChunk(c, calls))
  }

  it('emits text deltas', () => {
    const out = run([{ choices: [{ delta: { content: 'Hi' } }] }])
    expect(out).toEqual([{ type: 'text', delta: 'Hi' }])
  })

  it('assembles a tool call whose id and arguments arrive separately', () => {
    const out = run([
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'create_task', arguments: '' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"title":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ])
    expect(out[0]).toEqual({ type: 'tool_start', id: 'call_1', name: 'create_task' })
    const args = out.filter((e) => e.type === 'tool_input').map((e) => e.partial).join('')
    expect(JSON.parse(args)).toEqual({ title: 'x' })
    expect(out).toContainEqual({ type: 'tool_end', id: 'call_1' })
    expect(out.at(-1)).toEqual({ type: 'stop', reason: 'tool_use' })
  })

  it('keeps parallel tool calls apart by index', () => {
    const out = run([
      { choices: [{ delta: { tool_calls: [
        { index: 0, id: 'a', function: { name: 'one', arguments: '' } },
        { index: 1, id: 'b', function: { name: 'two', arguments: '' } },
      ] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: 'B' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'A' } }] } }] },
    ])
    expect(out.filter((e) => e.type === 'tool_input')).toEqual([
      { type: 'tool_input', id: 'b', partial: 'B' },
      { type: 'tool_input', id: 'a', partial: 'A' },
    ])
  })

  it('does not start a tool call before it knows its name', () => {
    // A tool_start with an empty name reaches the UI as a nameless spinner.
    const out = run([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'x' }] } }] }])
    expect(out).toEqual([])
  })

  it('reads usage from the final usage-only chunk', () => {
    const out = run([{ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } }])
    expect(out).toEqual([{ type: 'usage', input: 10, output: 2, cacheRead: 0, cacheWrite: 0 }])
  })

  it('maps a plain finish to stop without inventing a tool_use reason', () => {
    const out = run([{ choices: [{ delta: {}, finish_reason: 'stop' }] }])
    expect(out).toEqual([{ type: 'stop', reason: 'stop' }])
  })
})

describe('openai buildBody', () => {
  it('asks for usage, which is otherwise absent from a stream', () => {
    // Without stream_options every streamed call reports zero tokens and bills
    // as free.
    expect(openaiBody({ model: 'm', messages: [] }).stream_options)
      .toEqual({ include_usage: true })
  })

  it('omits tools rather than sending an empty array', () => {
    expect(openaiBody({ model: 'm', messages: [] }).tools).toBeUndefined()
  })
})

// ─── Secret-name allowlist ────────────────────────────────────────────────────

describe('isAllowedSecretName', () => {
  it('accepts a normal provider key name', () => {
    for (const n of ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY']) {
      expect(isAllowedSecretName(n), n).toBe(true)
    }
  })

  it('refuses the service-role key', () => {
    // providers.secret_name is admin-writable and is handed to the
    // environment. Without this, a row could name the key that bypasses every
    // RLS policy, and it would be sent to an arbitrary base_url as a bearer
    // token.
    expect(isAllowedSecretName('SUPABASE_SERVICE_ROLE_KEY')).toBe(false)
    expect(isAllowedSecretName('SUPABASE_SERVICE_ROLE_API_KEY')).toBe(false)
    expect(isAllowedSecretName('STRIPE_SECRET_KEY')).toBe(false)
    expect(isAllowedSecretName('STRIPE_WEBHOOK_SECRET')).toBe(false)
  })

  it('refuses anything that is not a provider key name', () => {
    for (const n of ['', null, undefined, 'PATH', 'api_key', 'X_API_KEY_', 'A_API_KEY']) {
      expect(isAllowedSecretName(n), String(n)).toBe(false)
    }
  })

  it('anchors the pattern at both ends', () => {
    // An unanchored pattern would accept 'SUPABASE_SERVICE_ROLE_KEY_API_KEY'
    // and anything else with the suffix buried in it.
    expect(SECRET_NAME_PATTERN.source.startsWith('^')).toBe(true)
    expect(SECRET_NAME_PATTERN.source.endsWith('$')).toBe(true)
    expect(isAllowedSecretName('PREFIX OPENAI_API_KEY')).toBe(false)
    expect(isAllowedSecretName('OPENAI_API_KEY extra')).toBe(false)
  })
})

// ─── Model-not-found detection ────────────────────────────────────────────────

describe('ProviderError.isModelNotFound', () => {
  const err = (status, body, msg = 'x') =>
    new ProviderError(msg, status, 'anthropic', body)

  it('recognises the exact 404 that broke the free plan', () => {
    // Verbatim from the incident: claude-sonnet-4-20250514 was retired on
    // 2026-06-15 and every free-plan chat answered with this for months.
    const body = '{"type":"error","error":{"type":"not_found_error","message":"model: claude-sonnet-4-20250514"}}'
    expect(err(404, body).isModelNotFound).toBe(true)
  })

  it('recognises the OpenAI-format equivalents', () => {
    expect(err(404, '{"error":{"code":"model_not_found"}}').isModelNotFound).toBe(true)
    expect(err(400, '{"error":{"code":"model_not_found"}}').isModelNotFound).toBe(true)
    expect(err(400, '{"error":{"message":"No endpoints found for foo/bar"}}').isModelNotFound).toBe(true)
  })

  it('cannot be triggered by words a user put in their prompt', () => {
    // The messages array comes straight from the request body, and a provider
    // echoes parts of it back inside a 400. Without a status and a
    // machine-readable code, one crafted message could switch off the model
    // serving every account in the product.
    const echoed = '{"error":{"type":"invalid_request_error","message":' +
      '"messages.0: unexpected content: the model does not exist, unknown model"}}'
    expect(err(400, echoed).isModelNotFound).toBe(false)
    expect(err(422, echoed).isModelNotFound).toBe(false)
  })

  it('needs the body to agree, not just a 404', () => {
    // A wrong base_url is a 404 too. Quarantining a healthy model over a typo'd
    // URL would be worse than the bug this was written for.
    expect(err(404, '<html>404 Not Found</html>').isModelNotFound).toBe(false)
    expect(err(404, 'Cannot POST /v1/messages').isModelNotFound).toBe(false)
  })

  it('does not treat a rate limit or an outage as a missing model', () => {
    // These end on their own. Deactivating a model over one turns a five-minute
    // blip into a permanent downgrade nobody remembers to undo.
    expect(err(429, '{"error":{"type":"rate_limit_error"}}').isModelNotFound).toBe(false)
    expect(err(529, '{"error":{"type":"overloaded_error"}}').isModelNotFound).toBe(false)
    expect(err(500, 'internal server error').isModelNotFound).toBe(false)
  })

  it('separates retryable from permanent', () => {
    expect(err(429, '').retryable).toBe(true)
    expect(err(503, '').retryable).toBe(true)
    expect(err(400, '').retryable).toBe(false)
    expect(err(401, '').retryable).toBe(false)
  })
})

describe('shouldFallBack', () => {
  const err = (status, body) => new ProviderError('x', status, 'p', body)

  it('moves on from a model that does not exist', () => {
    expect(shouldFallBack(err(404, '{"error":{"type":"not_found_error"}}'))).toBe(true)
  })

  it('moves on from busy and broken', () => {
    expect(shouldFallBack(err(429, ''))).toBe(true)
    expect(shouldFallBack(err(502, ''))).toBe(true)
  })

  it('stays put on a bad request or a bad key', () => {
    // Sending the same malformed request to a second model wastes the user's
    // time and our money, and produces two confusing log lines instead of one.
    expect(shouldFallBack(err(400, 'invalid tool schema'))).toBe(false)
    expect(shouldFallBack(err(401, 'bad key'))).toBe(false)
    expect(shouldFallBack(err(403, 'forbidden'))).toBe(false)
  })

  it('moves on from a network-level failure', () => {
    expect(shouldFallBack(new TypeError('fetch failed'))).toBe(true)
  })

  it('moves on from a rejected platform key, but not a customer key', () => {
    const platform = { model: 'm', config: { id: 'openrouter' } }
    const customer = { ...platform, byok: { keyId: 'k' } }
    expect(shouldFallBack(err(401, 'API key expired'), platform)).toBe(true)
    expect(shouldFallBack(err(403, 'forbidden'), platform)).toBe(true)
    expect(shouldFallBack(err(401, 'API key expired'), customer)).toBe(false)
    expect(shouldFallBack(err(400, 'bad schema'), platform)).toBe(false)
  })

  it('treats an empty balance as a blocked provider, whatever the status', () => {
    const platform = { model: 'm', config: { id: 'anthropic' } }
    const credit = err(
      400,
      '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
    )
    expect(credit.isProviderBlocked).toBe(true)
    expect(shouldFallBack(credit, platform)).toBe(true)
    expect(err(429, '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}').isProviderBlocked).toBe(true)
    expect(err(402, '').isProviderBlocked).toBe(true)
  })

  it('does not mistake an ordinary bad request for a blocked provider', () => {
    const platform = { model: 'm', config: { id: 'anthropic' } }
    const bad = err(400, '{"error":{"message":"messages.0: invalid tool schema"}}')
    expect(bad.isProviderBlocked).toBe(false)
    expect(shouldFallBack(bad, platform)).toBe(false)
  })

  it('only reads the provider\'s own error message, not text echoed elsewhere in the body', () => {
    const echoed = err(400, '{"error":{"message":"invalid request"},"echo":"your credit balance is too low"}')
    expect(echoed.isProviderBlocked).toBe(false)
  })
})

// ─── The fallback chain ───────────────────────────────────────────────────────

const fakeCandidate = (model, behaviour) => ({
  model,
  config: { id: 'anthropic', adapter: 'anthropic', baseUrl: 'x', apiKey: 'k' },
  adapter: {
    name: 'fake',
    async *stream() { yield* behaviour() },
  },
})

const works = (text) => function* () {
  yield { type: 'usage', input: 10, output: 2 }
  yield { type: 'text', delta: text }
  yield { type: 'stop', reason: 'end_turn' }
}

const deadModel = (id) => function* () {
  throw new ProviderError(
    'not found', 404, 'anthropic',
    `{"type":"error","error":{"type":"not_found_error","message":"model: ${id}"}}`,
  )
  // eslint-disable-next-line no-unreachable
  yield
}

const failsMidStream = () => function* () {
  yield { type: 'text', delta: 'Half an ans' }
  throw new ProviderError('boom', 503, 'anthropic', '')
}

const drain = async (gen) => {
  const out = []
  for await (const e of gen) out.push(e)
  return out
}

describe('streamWithFallback', () => {
  it('uses the first candidate when it works', async () => {
    const calls = []
    const out = await drain(streamWithFallback(
      [fakeCandidate('good', works('Hello')), fakeCandidate('spare', works('nope'))],
      { messages: [] },
      (r) => calls.push(r),
    ))
    expect(out.filter((e) => e.type === 'text').map((e) => e.delta)).toEqual(['Hello'])
    expect(calls).toEqual([])
  })

  it('falls through a dead model to the next one', async () => {
    // The incident, in miniature: the configured model is gone, and the user
    // still gets an answer instead of a 500.
    const out = await drain(streamWithFallback(
      [
        fakeCandidate('claude-sonnet-4-20250514', deadModel('claude-sonnet-4-20250514')),
        fakeCandidate('claude-sonnet-5', works('Hello')),
      ],
      { messages: [] },
    ))
    expect(out.filter((e) => e.type === 'text').map((e) => e.delta)).toEqual(['Hello'])
  })

  it('reports the switch so the caller can quarantine and re-bill', async () => {
    const reports = []
    await drain(streamWithFallback(
      [fakeCandidate('dead', deadModel('dead')), fakeCandidate('live', works('hi'))],
      { messages: [] },
      (r) => reports.push(r),
    ))
    expect(reports).toHaveLength(1)
    expect(reports[0].failed.model).toBe('dead')
    expect(reports[0].next.model).toBe('live')
    expect(reports[0].modelGone).toBe(true)
  })

  it('does not call it a missing model when the provider was merely busy', async () => {
    const reports = []
    const busy = () => function* () {
      throw new ProviderError('busy', 429, 'anthropic', '{"error":{"type":"rate_limit_error"}}')
      // eslint-disable-next-line no-unreachable
      yield
    }
    await drain(streamWithFallback(
      [fakeCandidate('a', busy()), fakeCandidate('b', works('hi'))],
      { messages: [] },
      (r) => reports.push(r),
    ))
    expect(reports[0].modelGone).toBe(false)
  })

  it('NEVER restarts once output has reached the user', async () => {
    // The rule the whole file exists for. Restarting a half-delivered answer
    // on another model repeats text, contradicts what was already said, or
    // re-runs tool calls that already had effects.
    const reports = []
    const gen = streamWithFallback(
      [fakeCandidate('a', failsMidStream()), fakeCandidate('b', works('a different answer'))],
      { messages: [] },
      (r) => reports.push(r),
    )
    await expect(drain(gen)).rejects.toThrow(/boom/)
    expect(reports).toEqual([])
  })

  it('gives up with the last error when nothing works', async () => {
    await expect(drain(streamWithFallback(
      [fakeCandidate('a', deadModel('a')), fakeCandidate('b', deadModel('b'))],
      { messages: [] },
    ))).rejects.toThrow(/not found/)
  })

  it('stops immediately on a bad request instead of burning the whole chain', async () => {
    const reports = []
    const bad = () => function* () {
      throw new ProviderError('invalid schema', 400, 'anthropic', '')
      // eslint-disable-next-line no-unreachable
      yield
    }
    await expect(drain(streamWithFallback(
      [fakeCandidate('a', bad()), fakeCandidate('b', works('hi'))],
      { messages: [] },
      (r) => reports.push(r),
    ))).rejects.toThrow(/invalid schema/)
    expect(reports).toEqual([])
  })

  it('falls through an expired platform key without quarantining the model', async () => {
    const reports = []
    const expired = () => function* () {
      throw new ProviderError('API key expired', 401, 'openrouter', '')
      // eslint-disable-next-line no-unreachable
      yield
    }
    const out = await drain(streamWithFallback(
      [fakeCandidate('openai/gpt-5.6-luna', expired()), fakeCandidate('claude-sonnet-5', works('hi'))],
      { messages: [] },
      (r) => reports.push(r),
    ))
    expect(out.filter((e) => e.type === 'text').map((e) => e.delta)).toEqual(['hi'])
    expect(reports[0].modelGone).toBe(false)
  })

  it('falls through an empty Anthropic balance to another provider', async () => {
    const broke = () => function* () {
      throw new ProviderError(
        'credit balance', 400, 'anthropic',
        '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
      )
      // eslint-disable-next-line no-unreachable
      yield
    }
    const other = { ...fakeCandidate('gpt-6-astra', works('hi')), config: { id: 'openai', adapter: 'openai', baseUrl: 'x', apiKey: 'k' } }
    const out = await drain(streamWithFallback(
      [fakeCandidate('claude-sonnet-5', broke()), other],
      { messages: [] },
    ))
    expect(out.filter((e) => e.type === 'text').map((e) => e.delta)).toEqual(['hi'])
    expect(isProviderSkipped('anthropic')).toBe(true)
  })

  it('skips a provider it already knows is blocked, but always tries the last candidate', async () => {
    noteProviderBlocked('anthropic')
    const dialled = []
    const recording = (model, id) => ({
      model,
      config: { id, adapter: 'anthropic', baseUrl: 'x', apiKey: 'k' },
      adapter: { name: 'fake', async *stream() { dialled.push(model); yield* works('hi')() } },
    })
    await drain(streamWithFallback(
      [recording('blocked-one', 'anthropic'), recording('good', 'openai')],
      { messages: [] },
    ))
    expect(dialled).toEqual(['good'])

    // Blocked and last: nothing left to skip to, so it is still attempted.
    dialled.length = 0
    await drain(streamWithFallback([recording('only', 'anthropic')], { messages: [] }))
    expect(dialled).toEqual(['only'])
  })

  it('does not hide a rejected customer key behind a platform model', async () => {
    const rejected = () => function* () {
      throw new ProviderError('unauthorized', 401, 'openai', '')
      // eslint-disable-next-line no-unreachable
      yield
    }
    const own = { ...fakeCandidate('gpt-x', rejected()), byok: { keyId: 'k1' } }
    await expect(drain(streamWithFallback(
      [own, fakeCandidate('claude-sonnet-5', works('hi'))],
      { messages: [] },
    ))).rejects.toThrow(/unauthorized/)
  })

  it('passes an abort straight through without trying anything else', async () => {
    const aborted = () => function* () {
      const e = new Error('aborted')
      e.name = 'AbortError'
      throw e
      // eslint-disable-next-line no-unreachable
      yield
    }
    const reports = []
    await expect(drain(streamWithFallback(
      [fakeCandidate('a', aborted()), fakeCandidate('b', works('hi'))],
      { messages: [] },
      (r) => reports.push(r),
    ))).rejects.toThrow(/aborted/)
    expect(reports).toEqual([])
  })

  it('refuses an empty chain rather than hanging', async () => {
    await expect(drain(streamWithFallback([], { messages: [] }))).rejects.toThrow(/no model candidates/)
  })

  it('sends the model of the candidate being tried, not the first one', async () => {
    const seen = []
    const recording = (model) => ({
      model,
      config: { id: 'anthropic', adapter: 'anthropic', baseUrl: 'x', apiKey: 'k' },
      adapter: {
        name: 'fake',
        async *stream(req) {
          seen.push(req.model)
          if (model === 'dead') {
            throw new ProviderError('nf', 404, 'a', '{"error":{"type":"not_found_error"}}')
          }
          yield { type: 'text', delta: 'ok' }
        },
      },
    })
    await drain(streamWithFallback([recording('dead'), recording('live')], { messages: [] }))
    expect(seen).toEqual(['dead', 'live'])
  })
})

describe('candidateChain', () => {
  const c = (model, provider = 'anthropic') => ({
    model, config: { id: provider }, adapter: {},
  })

  it('drops duplicates, so the fallback is never the thing that just failed', () => {
    // A chain whose second entry is the same model is not a fallback — it is
    // the same 404 twice, at twice the latency.
    expect(candidateChain(c('a'), c('a'), c('b')).map((x) => x.model)).toEqual(['a', 'b'])
  })

  it('keeps the same model on a different provider', () => {
    const chain = candidateChain(c('m', 'anthropic'), c('m', 'openrouter'))
    expect(chain).toHaveLength(2)
  })

  it('skips nulls, so an unresolved candidate just is not there', () => {
    expect(candidateChain(null, c('a'), undefined).map((x) => x.model)).toEqual(['a'])
  })

  it('preserves order', () => {
    expect(candidateChain(c('a'), c('b'), c('c')).map((x) => x.model)).toEqual(['a', 'b', 'c'])
  })
})

// ─── The guard is about what the USER saw, not about events ──────────────────

describe('streamWithFallback — the visibility guard', () => {
  const usageThenDie = () => function* () {
    // Exactly Anthropic's shape: message_start carries a usage count, and an
    // overloaded model reports itself as an error event straight after.
    yield { type: 'usage', input: 1200, output: 0 }
    throw new ProviderError('overloaded', 529, 'anthropic', '{"error":{"type":"overloaded_error"}}')
  }

  it('still falls back after a usage event, which the user never sees', () => {
    // Counting usage as delivered output refuses to fall back on exactly the
    // overload case this exists to survive — and a 3am agent run fails with a
    // working model sitting right behind it.
    return expect(drain(streamWithFallback(
      [fakeCandidate('busy', usageThenDie()), fakeCandidate('spare', works('Hello'))],
      { messages: [] },
    ))).resolves.toEqual(
      expect.arrayContaining([{ type: 'text', delta: 'Hello' }]),
    )
  })

  it('will not fall back once a single character has been shown', async () => {
    await expect(drain(streamWithFallback(
      [fakeCandidate('a', failsMidStream()), fakeCandidate('b', works('different'))],
      { messages: [] },
    ))).rejects.toThrow(/boom/)
  })

  it('will not fall back once a tool call has been announced', async () => {
    // A tool call may already have had effects in the world.
    const toolThenDie = () => function* () {
      yield { type: 'tool_start', id: 't1', name: 'create_task' }
      throw new ProviderError('gone', 503, 'anthropic', '')
    }
    await expect(drain(streamWithFallback(
      [fakeCandidate('a', toolThenDie()), fakeCandidate('b', works('hi'))],
      { messages: [] },
    ))).rejects.toThrow(/gone/)
  })
})

describe('streamWithFallback — which model to bill', () => {
  it('names a candidate only once it has actually produced something', async () => {
    // onFallback announces a candidate we are ABOUT to try, and it may fail
    // too. Billing on that signal charges the account for tokens that never
    // existed, and marks a model healthy seconds after it failed.
    const active = []
    await drain(streamWithFallback(
      [
        fakeCandidate('dead', deadModel('dead')),
        fakeCandidate('also-dead', deadModel('also-dead')),
        fakeCandidate('live', works('hi')),
      ],
      { messages: [] },
      () => {},
      (c) => active.push(c.model),
    ))
    expect(active).toEqual(['live'])
  })

  it('names the model even for a turn that produced only tool calls', async () => {
    // Tool-only turns are real turns and cost real tokens.
    const toolOnly = () => function* () {
      yield { type: 'usage', input: 100, output: 20 }
      yield { type: 'stop', reason: 'end_turn' }
    }
    const active = []
    await drain(streamWithFallback(
      [fakeCandidate('quiet', toolOnly())], { messages: [] }, () => {}, (c) => active.push(c.model),
    ))
    expect(active).toEqual(['quiet'])
  })

  it('names nobody when every candidate fails', async () => {
    const active = []
    await expect(drain(streamWithFallback(
      [fakeCandidate('a', deadModel('a'))], { messages: [] }, () => {}, (c) => active.push(c.model),
    ))).rejects.toThrow()
    expect(active).toEqual([])
  })
})
