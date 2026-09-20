// supabase/functions/_shared/confirmation.ts
//
// "Are you sure?" for an assistant that acts on a sentence.
//
// Creating is cheap and destroying is not. A task WISE invented takes two
// seconds to delete; a `delete_goal` it misread takes the goal, every
// milestone under it, and the thread connecting a month of tasks to any of
// it. `reschedule_all_tasks` is worse in its quiet way — it moves EVERY
// active task, and nothing anywhere remembers where they were.
//
// The obvious design is a modal: the tool result raises the app's useConfirm
// dialog. It does not work here. The tool runs server-side in the middle of a
// streaming turn, so a dialog would need a whole confirm-then-execute
// transport, a place to park the pending operation, and a way to interrupt a
// stream that is still writing. All of that to reproduce something the
// assistant can simply say.
//
// So the confirmation is a SENTENCE. The tool, called without `confirmed`,
// refuses and hands back a precise description of what it would do — "that is
// 6 tasks and 2 events" — which the model relays and the person answers. Say
// yes and it calls again with `confirmed: true`.
//
// This is better than a modal in the way that matters: a modal says "Delete
// this goal?" and a sentence says "that would delete Get fit and its 4
// milestones, and unlink 11 tasks". The scope is the whole point. A dialog
// that does not name what it is about to destroy is a button that says Yes.
//
// The cost is honest too: the confirmation round trip is a second model turn,
// which is tokens. It is charged like any other turn.

/** The input-schema fragment every destructive tool carries. */
export const CONFIRMED_PROPERTY = {
  confirmed: {
    type: 'boolean',
    description:
      'Set to true ONLY after the person has been told exactly what this will affect and has ' +
      'agreed. Leave it out on the first call: the tool will come back with the scope for you ' +
      'to put to them. Never set it on the strength of the original request alone.',
  },
} as const

export interface ConfirmationRequest {
  success: false
  needs_confirmation: true
  scope: string
  message: string
}

/** Per-request record of which confirmations have been asked for. */
export interface ConfirmSession {
  asked: Set<string>
}

/**
 * Gate a destructive operation.
 *
 * Returns null when the caller may proceed, or the result to hand straight
 * back to the model when it may not.
 *
 * `scope` must describe what will actually happen, counted — not what was
 * asked for. "6 tasks and 2 events tomorrow" is a scope; "your tasks" is not,
 * and someone agreeing to it has agreed to nothing.
 *
 * Call this AFTER working out what would be affected and BEFORE touching a
 * row. Gating before the count is the mistake that makes the whole thing
 * pointless, because then there is nothing to tell them.
 *
 * ── Why the session matters ──
 *
 * Checking `toolInput.confirmed` alone is not a gate at all. The chat function
 * runs an agentic loop of up to twelve tool calls inside ONE request, with no
 * person in between. The model can call delete_goal, read the refusal, and
 * call it again with confirmed: true on the very next iteration — streaming
 * "that would delete Get fit and its 4 milestones, go ahead?" at the same
 * moment the goal disappears. The only thing standing in the way would be a
 * sentence in the system prompt, which is not a control.
 *
 * So a confirmation that was ASKED FOR in this request cannot be answered in
 * this request. The session is created per HTTP request, so saying yes
 * necessarily means a second request — which means a person typed something
 * in between. That is the property worth having.
 *
 * A `confirmed: true` for a scope this request never asked about is allowed
 * through: that is what a genuine second turn looks like, and there is no way
 * to tell it apart from one. Requiring proof of the earlier ask — echoing a
 * token back — was the alternative, and it fails badly: a model that drops
 * the token leaves the person agreeing forever to a question that keeps
 * coming back. A loop with no exit is worse than a gate with one seam.
 */
export function requireConfirmation(
  toolInput: any,
  scope: string,
  session?: ConfirmSession,
  toolName = '',
): ConfirmationRequest | null {
  const key = `${toolName}|${scope}`

  if (toolInput?.confirmed === true) {
    if (!session?.asked.has(key)) return null

    return {
      success: false,
      needs_confirmation: true,
      scope,
      message:
        `You asked this question and answered it yourself in the same turn — the person has not ` +
        `seen it yet. Stop here. Say to them: ${scope}. Then wait for their reply. ` +
        `Do not call this tool again until they have answered.`,
    }
  }

  session?.asked.add(key)

  return {
    success: false,
    needs_confirmation: true,
    scope,
    message:
      `Not done yet — this needs confirming. Tell them exactly this: ${scope}. ` +
      `Then STOP and wait for their answer; do not call this tool again in this turn. ` +
      `If they say yes, call it again with confirmed: true. Do not assume the answer, ` +
      `and do not rephrase the numbers.`,
  }
}

/** Count as a phrase, pluralised. `2` + `task` → `2 tasks`. */
export function plural(n: number, word: string, pluralForm?: string): string {
  return `${n} ${n === 1 ? word : (pluralForm ?? `${word}s`)}`
}
