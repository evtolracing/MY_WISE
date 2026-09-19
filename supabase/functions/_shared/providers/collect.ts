// supabase/functions/_shared/providers/collect.ts
//
// Consume a stream into a finished message.
//
// The agent runner does not stream to anyone — it runs on a schedule and
// writes its result to a table. It could have used a non-streaming endpoint,
// but that would mean a second request shape per adapter, tested half as well
// and diverging quietly. Streaming and then collecting costs nothing here and
// keeps one path.

import {
  type Adapter, type Block, type CompletionRequest, type Message,
  type ProviderConfig, type StreamEvent, type Usage, emptyUsage,
} from './types.ts'

export interface Completion {
  message: Message
  text: string
  toolUses: Array<{ id: string; name: string; input: unknown }>
  usage: Usage
  stopReason: string
}

export async function collect(
  adapter: Adapter,
  req: CompletionRequest,
  cfg: ProviderConfig,
): Promise<Completion> {
  return collectEvents(adapter.stream(req, cfg))
}

/**
 * The same, over any normalised event stream.
 *
 * Split out so a stream that has a fallback chain behind it can be collected
 * too — the agent runner needs that, and it should not have to care whether
 * one model or three stood behind the events it got.
 */
export async function collectEvents(
  events: AsyncIterable<StreamEvent>,
  /**
   * Updated as tokens arrive, so a caller can still bill for a stream that
   * dies partway.
   *
   * Without it, everything counted so far is discarded with the exception and
   * the provider's charge for those input tokens is never passed on — the
   * agent runner lost real money to this on every failed run. The caller reads
   * it in a `finally`.
   */
  sink?: { usage: Usage },
): Promise<Completion> {
  const content: Block[] = []
  const pendingArgs = new Map<string, string>()
  const toolUses: Completion['toolUses'] = []
  let usage = emptyUsage()
  let stopReason = 'end_turn'
  let text = ''

  for await (const ev of events) {
    switch (ev.type) {
      case 'usage':
        usage = {
          input:      usage.input      + (ev.input      ?? 0),
          output:     usage.output     + (ev.output     ?? 0),
          cacheWrite: usage.cacheWrite + (ev.cacheWrite ?? 0),
          cacheRead:  usage.cacheRead  + (ev.cacheRead  ?? 0),
        }
        if (sink) sink.usage = usage
        break

      case 'text': {
        text += ev.delta
        const last = content.at(-1)
        if (last?.type === 'text') last.text += ev.delta
        else content.push({ type: 'text', text: ev.delta })
        break
      }

      case 'tool_start':
        content.push({ type: 'tool_use', id: ev.id, name: ev.name, input: {} })
        pendingArgs.set(ev.id, '')
        break

      case 'tool_input':
        pendingArgs.set(ev.id, (pendingArgs.get(ev.id) ?? '') + ev.partial)
        break

      case 'tool_end': {
        const block = content.find(
          (b): b is Extract<Block, { type: 'tool_use' }> =>
            b.type === 'tool_use' && b.id === ev.id,
        )
        if (!block) break
        const raw = pendingArgs.get(ev.id) ?? ''
        pendingArgs.delete(ev.id)
        try {
          block.input = raw.trim() === '' ? {} : JSON.parse(raw)
        } catch {
          console.warn(`[providers] unparseable arguments for ${block.name}`)
          block.input = {}
        }
        toolUses.push({ id: block.id, name: block.name, input: block.input })
        break
      }

      case 'stop':
        stopReason = ev.reason ?? 'end_turn'
        break
    }
  }

  // A turn that asked for tools is a tool turn, whatever the provider called
  // the stop reason. Providers disagree on the name ('tool_calls',
  // 'tool_use', sometimes 'stop'), and the caller's loop branches on it.
  if (toolUses.length) stopReason = 'tool_use'

  return { message: { role: 'assistant', content }, text, toolUses, usage, stopReason }
}

/** The shape the existing metering helpers expect. */
export function usageForBilling(u: Usage) {
  return {
    input_tokens: u.input,
    output_tokens: u.output,
    cache_creation_input_tokens: u.cacheWrite,
    cache_read_input_tokens: u.cacheRead,
  }
}
