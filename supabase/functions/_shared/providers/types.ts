// supabase/functions/_shared/providers/types.ts
//
// One request shape, one event shape, many vendors.
//
// The canonical format here is Anthropic's — messages as content blocks, tools
// with input_schema. Not because it is better, but because it is what this
// codebase already speaks: the chat loop, the stored conversation history and
// the agent runner all assume it. Choosing any other canonical form would mean
// converting on the path that is already working, which is where bugs come
// from. Adapters convert outward, never inward.

export type Role = 'user' | 'assistant'

export interface TextBlock { type: 'text'; text: string }
export interface ToolUseBlock { type: 'tool_use'; id: string; name: string; input: unknown }
export interface ToolResultBlock {
  type: 'tool_result'
  tool_use_id: string
  content: string
  is_error?: boolean
}

export type Block = TextBlock | ToolUseBlock | ToolResultBlock
export interface Message { role: Role; content: string | Block[] }

export interface ToolDef {
  name: string
  description?: string
  input_schema: Record<string, unknown>
}

export interface CompletionRequest {
  model: string
  system?: string
  messages: Message[]
  tools?: ToolDef[]
  maxTokens?: number
  temperature?: number
  /** Aborts the upstream request when the client goes away mid-stream. */
  signal?: AbortSignal
}

// ── Normalised stream events ─────────────────────────────────────────────────
// Deliberately close to what the existing chat loop already handles, so wiring
// it up is a translation rather than a rewrite.

export type StreamEvent =
  /** Token counts, emitted as they arrive. May arrive more than once. */
  | { type: 'usage'; input?: number; output?: number; cacheWrite?: number; cacheRead?: number }
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; name: string }
  /** A fragment of the tool's JSON arguments. Concatenate in arrival order. */
  | { type: 'tool_input'; id: string; partial: string }
  | { type: 'tool_end'; id: string }
  | { type: 'stop'; reason?: string }

export interface Usage {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
}

export interface ProviderConfig {
  id: string
  adapter: 'anthropic' | 'openai' | 'openai-responses'
  baseUrl: string
  apiKey: string
  /** Sent as identifying headers where the provider wants them (OpenRouter). */
  referer?: string
  title?: string
}

export interface Adapter {
  readonly name: string
  stream(req: CompletionRequest, cfg: ProviderConfig): AsyncGenerator<StreamEvent>
}

/**
 * A provider that answered with a real HTTP error. Carries enough to decide
 * whether falling back to another model is reasonable: a 429 or 5xx is worth
 * retrying elsewhere, a 400 means we sent something wrong and will send it
 * wrong again.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly provider: string,
    readonly body?: string,
  ) {
    super(message)
    this.name = 'ProviderError'
  }

  /** Worth trying a different provider. A bad request is not. */
  get retryable(): boolean {
    return this.status === 408 || this.status === 429 || this.status >= 500
  }

  /**
   * The provider says this model does not exist.
   *
   * Distinct from every other failure, because it is permanent: a rate limit
   * clears and an outage ends, but a retired model never comes back. It is the
   * only error that should take a model out of service.
   *
   * Both halves of this are load-bearing.
   *
   * THE STATUS must be 404, or a 400/403 carrying an explicit machine-readable
   * code. Matching on the body alone is dangerous: the messages array comes
   * straight from the request, so a user can put text into a prompt that comes
   * back inside a 400 from the provider. Phrases like "does not exist" are
   * everywhere in free text. One crafted message should not be able to switch
   * off the model serving every account.
   *
   * THE BODY must agree, because a 404 on its own can just as easily mean a
   * wrong base_url, and quarantining a healthy model over a typo'd URL would
   * be worse than the bug this was written for.
   */
  get isModelNotFound(): boolean {
    const plausibleStatus = this.status === 404 || this.status === 400 || this.status === 403
    if (!plausibleStatus) return false

    const body = `${this.body ?? ''} ${this.message}`

    // Machine-readable markers. These are emitted by the provider's own error
    // serialiser and cannot be produced by putting words in a prompt.
    if (/"?(not_found_error|model_not_found|invalid_model|unknown_model)"?/i.test(body)) {
      return true
    }

    // OpenRouter's phrasing has no code, so it is matched by shape — the model
    // id has to appear alongside it, which a prompt cannot arrange for a model
    // it does not know the name of.
    if (/no endpoints found/i.test(body)) return true

    // A 404 whose body mentions a model at all. Narrow on purpose: a 400 is
    // not enough here, because a 400 body can contain echoed prompt text.
    return this.status === 404 && /\bmodel\b/i.test(body)
  }

  /**
   * Our account with this provider cannot serve anyone right now: the key is
   * rejected, or the balance is empty.
   *
   * Not the user's fault and not fixable by resending — but another provider
   * can still answer, so a platform-owned candidate that hits this should be
   * skipped, not surfaced.
   *
   * The balance case arrives as a 400 on Anthropic ("credit balance is too
   * low"), which is why status alone is not enough. Only the provider's own
   * error message is read, never the whole body, so text echoed from a prompt
   * has to arrive in exactly that field to matter.
   */
  get isProviderBlocked(): boolean {
    if (this.status === 401 || this.status === 402 || this.status === 403) return true
    if (this.status !== 400 && this.status !== 429) return false

    let text = this.message
    try {
      const parsed = JSON.parse(this.body ?? '')
      const m = parsed?.error?.message ?? parsed?.message
      if (typeof m === 'string') text = m
    } catch {
      // Not JSON; fall back to the message we were given.
    }
    return /credit balance is too low|insufficient[_ ]quota|exceeded your current quota|billing hard limit|payment required|insufficient (credits|funds)|out of credits|requires more credits/i
      .test(text)
  }
}

export function emptyUsage(): Usage {
  return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }
}

/** Fold usage events into a running total as a stream is consumed. */
export function addUsage(total: Usage, e: Extract<StreamEvent, { type: 'usage' }>): Usage {
  return {
    input:      total.input      + (e.input      ?? 0),
    output:     total.output     + (e.output     ?? 0),
    cacheWrite: total.cacheWrite + (e.cacheWrite ?? 0),
    cacheRead:  total.cacheRead  + (e.cacheRead  ?? 0),
  }
}
