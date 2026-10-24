// supabase/functions/_shared/providers/fallback.ts
//
// Try the next model when the first one cannot answer at all.
//
// Written after a real incident: claude-sonnet-4-20250514 was retired by
// Anthropic on 2026-06-15, the free plan kept asking for it, and every free
// user got a 500 with a raw 404 inside it for three months. The model ID was
// wrong, but the reason it stayed wrong for three months is that there was no
// layer between "the model we asked for" and "the answer the user sees".
//
// THE RULE, and it is the whole design:
//
//     A candidate may be replaced only if the USER has seen nothing from it.
//
// Once a single token has reached the user, the answer is committed. Restarting
// on a different model would repeat text, contradict what was already said, or
// re-run tool calls that already had effects. A half-delivered answer that
// stops is honest; a half-delivered answer that silently becomes a different
// answer is not.
//
// "Seen nothing" means no TEXT and no TOOL CALL — not "no events". The first
// event Anthropic sends is a usage count from message_start, which is invisible
// to the user, and Anthropic reports an overloaded model as an error event
// AFTER that. Counting usage as output would refuse to fall back on exactly the
// overload case this exists to survive, and a scheduled 3am agent run would
// fail with a working model sitting right behind it.
//
// So this is not a retry loop. It is a "did the user see anything" guard.

import {
  type Adapter, type CompletionRequest, type ProviderConfig, type StreamEvent,
  ProviderError,
} from './types.ts'

export interface Candidate {
  model: string
  adapter: Adapter
  config: ProviderConfig
  /** Runs on the customer's own key. Set means: never bill, never quarantine. */
  byok?: { keyId: string }
}

/** Events the user can actually perceive. Usage counts are not among them. */
function isVisibleOutput(ev: StreamEvent): boolean {
  return ev.type === 'text' || ev.type === 'tool_start' || ev.type === 'tool_input'
}

export interface FallbackReport {
  /** The candidate that failed. */
  failed: Candidate
  /** What it said. */
  error: ProviderError | Error
  /** The candidate being tried instead, if there is one. */
  next: Candidate | null
  /** True when the provider said the model does not exist. */
  modelGone: boolean
}

/**
 * Should we move on from this candidate?
 *
 * Pure, and the interesting half of this file. Four cases:
 *
 *   - model not found: yes, permanently. The model is gone and no amount of
 *     retrying brings it back.
 *   - busy or broken (429, 5xx, timeout): yes, if we have somewhere to go.
 *     Transient, but the user is waiting now.
 *   - a platform-owned provider that cannot serve us at all — key rejected
 *     (401/403), payment required (402) or an empty balance: yes. The account
 *     is ours, the user did nothing wrong, and another provider can answer. A
 *     customer's own key is never skipped — that rejection is theirs to hear
 *     about.
 *   - anything else (400 and the like, or a blocked provider with no candidate
 *     given): no. We sent something wrong. Sending the same wrong thing to a
 *     second model wastes the user's time and our money, and produces two
 *     confusing log lines instead of one.
 */
export function shouldFallBack(err: unknown, candidate?: Candidate): boolean {
  if (!(err instanceof ProviderError)) {
    // A network-level failure — DNS, connection reset, abort. Worth one try
    // elsewhere; an abort is filtered out by the caller before it gets here.
    return true
  }
  if (err.isProviderBlocked && candidate && !candidate.byok) return true
  return err.isModelNotFound || err.retryable
}

// A provider whose account is blocked stays blocked for more than one request.
// Without this every message — and every iteration of a tool loop — would dial
// it, wait for the refusal, and only then move on. Per isolate and short on
// purpose: a topped-up balance or a rotated key should be picked up within a
// minute without anyone redeploying.
const BLOCKED_FOR_MS = 60_000
const blockedUntil = new Map<string, number>()

export function noteProviderBlocked(providerId: string, now = Date.now()): void {
  blockedUntil.set(providerId, now + BLOCKED_FOR_MS)
}

export function isProviderSkipped(providerId: string, now = Date.now()): boolean {
  const until = blockedUntil.get(providerId)
  if (until === undefined) return false
  if (until <= now) { blockedUntil.delete(providerId); return false }
  return true
}

export function clearBlockedProviders(): void {
  blockedUntil.clear()
}

/**
 * Stream from the first candidate that manages to start.
 *
 * `onFallback` is called before each switch, so the caller can log it and
 * quarantine a model that has gone missing. It is awaited: taking a dead model
 * out of service matters more than the few milliseconds it costs, because the
 * alternative is the next user hitting the same wall.
 */
export async function* streamWithFallback(
  candidates: Candidate[],
  req: Omit<CompletionRequest, 'model'>,
  onFallback?: (report: FallbackReport) => void | Promise<void>,
  /**
   * Fired the first time a candidate produces anything the user can see.
   *
   * This, not onFallback, is what the caller should bill against. onFallback
   * announces a candidate we are ABOUT to try, and it may fail too — moving
   * the billing model on that signal charges the account for a model that
   * produced nothing.
   */
  onActive?: (candidate: Candidate) => void,
): AsyncGenerator<StreamEvent> {
  if (candidates.length === 0) {
    throw new Error('no model candidates')
  }

  let lastError: unknown = null

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i]
    const next = candidates[i + 1] ?? null

    // Known-blocked and there is somewhere else to go: do not wait to be told
    // again. The last candidate is always tried, so this cannot leave a
    // request with nothing.
    if (next && !candidate.byok && isProviderSkipped(candidate.config.id)) {
      console.warn(`[providers] skipping ${candidate.model}: ${candidate.config.id} is blocked`)
      continue
    }

    // The guard. Set the instant something the USER can see reaches them.
    let delivered = false

    try {
      for await (const ev of candidate.adapter.stream(
        { ...req, model: candidate.model },
        candidate.config,
      )) {
        if (!delivered && isVisibleOutput(ev)) {
          delivered = true
          onActive?.(candidate)
        }
        yield ev
      }
      // It finished. Even a turn that produced only tool calls or only usage
      // counts is a completed turn, and the caller needs to know which model
      // did it in order to bill correctly.
      if (!delivered) onActive?.(candidate)
      return
    } catch (err) {
      lastError = err

      // The user closed the tab. Not a failure of the model, and there is
      // nobody left to serve.
      if ((err as Error)?.name === 'AbortError') throw err

      // Past the point of no return: the user has already read part of this.
      if (delivered) throw err

      if (err instanceof ProviderError && err.isProviderBlocked && !candidate.byok) {
        noteProviderBlocked(candidate.config.id)
        console.error(
          `[providers] ${candidate.config.id} is blocked (${err.status}): ${err.message}`,
        )
      }

      if (!shouldFallBack(err, candidate)) throw err

      // A customer's own endpoint saying "no such model" is about THEIR model
      // name. Reporting it as gone would let a typo take the registry model of
      // the same name out of service for every account.
      const modelGone = !candidate.byok && err instanceof ProviderError && err.isModelNotFound

      if (onFallback) {
        await onFallback({
          failed: candidate,
          error: err as Error,
          next,
          modelGone,
        })
      }

      if (!next) throw err
      // …and round again, with the next candidate.
    }
  }

  throw lastError ?? new Error('every model candidate failed')
}

/**
 * Build the candidate list: what we wanted, then what we know works.
 *
 * Deduplicated by model id, because a list whose fallback is the thing that
 * just failed is not a fallback — it is the same 404 twice, at twice the
 * latency.
 */
export function candidateChain(...candidates: (Candidate | null | undefined)[]): Candidate[] {
  const seen = new Set<string>()
  const out: Candidate[] = []
  for (const c of candidates) {
    if (!c) continue
    const key = `${c.config.id}:${c.model}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(c)
  }
  return out
}
