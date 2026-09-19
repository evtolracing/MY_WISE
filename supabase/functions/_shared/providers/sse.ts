// supabase/functions/_shared/providers/sse.ts
//
// Server-sent events, parsed properly.
//
// Every provider streams SSE, and the tempting one-liner —
// `chunk.split('\n\n').map(JSON.parse)` — is wrong in a way that only shows up
// under load: a network chunk boundary can land anywhere, including the middle
// of a JSON string. The result is a rare, unreproducible "Unexpected end of
// JSON input" in production and nowhere else. So: a real buffer.

/**
 * Split a growing buffer into complete SSE events, returning the remainder.
 *
 * Events are separated by a blank line. Both \n\n and \r\n\r\n appear in the
 * wild; normalising line endings first is cheaper than handling both.
 */
export function splitEvents(buffer: string): { events: string[]; rest: string } {
  const normalised = buffer.replace(/\r\n/g, '\n')
  const parts = normalised.split('\n\n')
  // The last part is either an incomplete event or an empty string. Either way
  // it stays in the buffer until more arrives.
  const rest = parts.pop() ?? ''
  return { events: parts.filter((p) => p.trim() !== ''), rest }
}

/**
 * Pull the data payload out of one SSE event.
 *
 * Multi-line `data:` fields concatenate with newlines, per the spec — some
 * providers send pretty-printed JSON that way. Comment lines (starting `:`)
 * are keep-alives and produce no payload.
 */
export function eventData(event: string): string | null {
  const lines = event.split('\n')
  const data: string[] = []
  for (const line of lines) {
    if (line.startsWith(':')) continue
    if (!line.startsWith('data:')) continue
    data.push(line.slice(5).replace(/^ /, ''))
  }
  return data.length ? data.join('\n') : null
}

/** The event's `event:` name, when the provider sends one (Anthropic does). */
export function eventName(event: string): string | null {
  for (const line of event.split('\n')) {
    if (line.startsWith('event:')) return line.slice(6).trim()
  }
  return null
}

/**
 * Read a fetch body as a sequence of parsed SSE payloads.
 *
 * `[DONE]` is OpenAI's end sentinel and is not JSON; it ends the stream.
 * A payload that will not parse is skipped rather than thrown, because one
 * malformed keep-alive should not lose a response the user already half-read.
 */
export async function* readSSE(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<{ name: string | null; data: unknown }> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const { events, rest } = splitEvents(buffer)
      buffer = rest

      for (const raw of events) {
        const payload = eventData(raw)
        if (payload === null) continue
        if (payload.trim() === '[DONE]') return
        try {
          yield { name: eventName(raw), data: JSON.parse(payload) }
        } catch {
          // Not JSON. Nothing useful to do with it.
        }
      }
    }

    // Whatever is left after the body ends, if it happens to be a whole event.
    const tail = eventData(buffer)
    if (tail && tail.trim() !== '[DONE]') {
      try {
        yield { name: eventName(buffer), data: JSON.parse(tail) }
      } catch { /* ignore a truncated tail */ }
    }
  } finally {
    reader.releaseLock()
  }
}
