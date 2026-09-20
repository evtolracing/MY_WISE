# Tasks from goals

How a goal becomes milestones becomes tasks, and how finishing the tasks moves
the goal back the other way.

## What was there before

Three things, which is worth stating because two of them were broken:

- `goals` and `goal_milestones` existed, and a trigger recomputed
  `goals.progress` from the proportion of milestones ticked.
- `tasks` existed, with **no relationship to either**. No `goal_id`, no
  `milestone_id`, no column on the milestone side. A milestone called "Ship the
  beta" and a task called "Write the release notes" were unconnected rows.
- `useWiseActions.js` POSTed to `/functions/v1/wise-actions`, and **that
  function did not exist**. Every AI action from the header bar had been
  returning 404. The client half was written; the server half never was.

Also broken: `useGoals.generateMilestones` asked the chat function to "return
ONLY a JSON array", then `JSON.parse`d the reply with no try/catch — and the
call site deleted the goal's existing milestones *before* the insert. Any reply
that opened with "Sure! Here are five milestones:" threw after the delete and
left the goal with none at all.

## What happens now

### Breaking work down

A ✦ button on each open milestone, and on a goal with nothing under it. It
calls `wise-actions` in `breakdown` mode, which reads the goal, the milestone
and **the tasks already there** — so it proposes what is missing rather than
eight duplicates of what you already wrote.

Nothing is created. The proposal opens in `TaskProposalSheet`, where every
field is editable: title, notes, priority, date, and which rows to keep. The
list handed back on Add is the sheet's state, not the model's output.

The older `ActionReviewModal` showed proposals as read-only chips with a
checkbox, so a good breakdown with one wrong date had to be thrown away whole.
That is why the new sheet is editable.

### The link, and the roll-up

Applied tasks carry `milestone_id` and `goal_id`. When every non-cancelled task
under a milestone is done, the milestone completes itself, and the existing
trigger moves the goal's progress bar. Work finishing moves the goal, which is
what people assume is happening anyway.

The hard part is not the arithmetic, it is not fighting the user:

- `goal_milestones.auto_completed` records **who** decided. The trigger only
  ever reverses its own decision — a milestone you ticked by hand while two
  tasks were still open stays ticked, because you know something the task list
  does not.
- A milestone with **no** tasks is left entirely alone. Deleting the last task
  under a completed milestone does not silently revert it.
- **Cancelled tasks count for nothing**, in either direction. You cannot finish
  a milestone by cancelling everything under it, and a cancelled task cannot
  hold one open.

### Suggestions

An inbox, not an interruption: the ✦ in the header on desktop, a row under More
on a phone, with a dot when something is waiting. Nothing pops up, and nothing
is written to your lists.

Detection is **deterministic and free** — "this goal has no tasks" is a fact
about the database, and `pickCandidates()` in `_shared/proposals.ts` answers it
with a filter. The model is only asked for the part it is good at: what the
tasks should say. A scan that finds nothing makes no model call at all.

Two rules keep the inbox worth opening:

- One pending suggestion per subject, enforced by a partial unique index on
  `(user_id, dedupe_key) WHERE status = 'pending'`.
- A dismissal is respected for 30 days. Re-raising something the morning after
  it was cleared is the fastest way to teach someone to ignore the inbox.

Resolved rows are kept rather than deleted — that history is what the
suppression check reads.

## Where the safety is

**Generating** costs money and happens in the edge function, behind the same
account → entitlement → credit-or-quota → model-chain sequence as `chat`,
recorded on attempt and charged per model on completion. A WISE action counts
against the same allowance as a chat message, because it is the same work.

**Applying** costs nothing and goes through `apply_task_proposals()`, one
transaction. It is not a loop of inserts from the browser, for two reasons: a
dropped connection halfway leaves nobody able to say which half landed, and the
proposal has been out to a browser and back, so ownership of the goal and the
milestone is re-checked in the database where it cannot be edited in devtools.
The function is `SECURITY DEFINER`, so those checks are the only thing standing
between a crafted payload and someone else's goal — `REVOKE ... FROM PUBLIC`
plus `GRANT ... TO authenticated` is deliberate, not boilerplate.

`wise_suggestions` grants the user SELECT and UPDATE but **not INSERT**. A
browser that could write its own suggestion could mint a proposal and hand it
straight back to be applied.

## Getting structured output

`propose_tasks` is a **tool**, not a request for JSON in prose. Asking for JSON
gets JSON most of the time and a code fence, an apology or a trailing comma the
rest of it — which is exactly how `generateMilestones` was losing people's
milestones. With a tool schema the provider enforces the shape, and the failure
mode becomes "no tool call", which is checkable.

Everything that comes back still goes through `normaliseTasks()` on the
assumption that a model will eventually return a priority of "moderate", a due
date of "next Tuesday", a title four thousand characters long, and the same
task eight times. A bad field costs that field; it never costs the proposal.

`cleanDate` is worth a mention: it checks the date **exists**, not just that it
matches `\d{4}-\d{2}-\d{2}`. `2026-02-31` passes any regex you would write, and
`Date.parse` rolls it forward to March — silently giving somebody a due date a
month after the one they approved.

`generateMilestones` still goes through the chat function's free-text stream,
so it now uses `lib/milestoneParse.js`, which reads bare JSON, fenced JSON,
JSON embedded in a sentence, `{milestones:[...]}`, an array of objects, and a
numbered or bulleted list — and returns `[]` rather than throwing. The caller
treats `[]` as a failure and **does not delete anything**.

## Verifying it

```bash
bash scripts/verify-migrations.sh        # real Postgres, incl. test-task-proposals.sql
npx vitest run                           # 596 tests
npx deno check supabase/functions/wise-actions/index.ts
```

`deno check` is worth knowing about: nothing in this repo had ever run it.
`wise-actions` is clean; `agent-runner` has 16 pre-existing type errors and
`chat` has 43. Fixing one shared declaration — `.rpc()` returns a thenable, not
a `Promise` — removed three from each. The rest are still there.

## Known, not done

- **Only tasks are proposed.** `wise-actions` returns empty arrays for goals,
  milestones and events so the existing action bar keeps working, but the bar
  can no longer create those. The old client could, by writing to the tables
  directly from the browser, which bypassed metering entirely.
- **`stalled_goal`, `overdue_tasks` and `slipping_task`** are in the `kind`
  CHECK and have no detector yet. `pickCandidates` only finds empty goals and
  empty milestones.
- **Nothing scans on a schedule.** A scan runs when the inbox is opened and the
  last one was over six hours ago. A background job quietly spending someone's
  credits overnight is not a feature; if it should be, it belongs in
  `agent-runner` with its own switch.
- **A task can only belong to one milestone.** Fine for now; a join table is
  the answer if that stops being true.
