# WISE memory

## What was wrong

The Memory page has worked since March. You can add a memory, promote it,
demote it, delete it, filter by category — all of that was correct.

Nothing ever read them.

A search of the whole repository found `wise_memories` in exactly two places:
its own migrations, and `useMemory.js`. Not the chat function. Not the agent
runner. Not a tool, not the system prompt, not the context the browser sends.
`buildContext()` fetched profile, tasks, events and goals;
`buildSystemPrompt()` destructured the same four. **The assistant had never
been told a single thing anyone stored.**

So you could save "allergic to shellfish" and WISE would suggest a seafood
restaurant that afternoon. It wasn't doing anything because, literally, it
did nothing.

Four related things were also inert:

- **`extractFromConversation`** in `useMemory.js` — 55 lines that asked the
  chat function for JSON in prose and upserted the result. Never called by
  anything. It also named `onConflict: 'content'`, a constraint that does not
  exist (the unique key is `(user_id, content)`), so it would have thrown
  42P10 on the first duplicate had it ever run.
- **`maybe_promote_memory()`** — written in March, never called. So
  `access_count` is zero on every row in existence and the "promoted after 3
  references" line on the page had never once been true. It also took any UUID
  and updated it with no ownership check, as a `SECURITY DEFINER` function
  granted to PUBLIC by default — anyone could promote anyone's memory.
- **`expire_short_term_memories()`** — written, never scheduled. Short-term
  memories were only *hidden*, by a filter in the browser. The rows stayed
  forever, and any reader that didn't know to repeat that filter would have
  served them back as current.
- **The page's own description.** Three of its four claims described behaviour
  no code performed.

## How it works now

### Reading — the fix that matters

`buildContext()` calls `recall_memories(30)`, and `buildSystemPrompt()` renders
a **What you know about them** section. Ordering is decided in SQL: long-term
first, then importance, then most recently used. That ranking *is* the feature
when someone has more memories than fit in a prompt.

The prompt also tells the model how to use them — treat as true, don't recite
back, don't say "according to my memory", and believe the person over the
memory when they conflict.

### Writing

A `save_memory` tool, so WISE remembers while it is reading the conversation
rather than in a batch job afterwards. Its description is most of the work: save
the **fact**, not the conversation; write it so it makes sense a year from now;
don't save what's already known; never save something the person would not want
shown back to them.

It goes through a `remember()` SQL function, so a memory saved by the assistant
and one typed on the Memory page are shaped identically — same trimming, same
clamping, same term inference.

**A repeat is treated as emphasis, not an error.** The table has
`UNIQUE(user_id, content)`, so a second identical insert would raise, and an
error mid-conversation reads as the assistant failing to listen. Instead the
existing memory is touched and its importance raised by one. Saying something
twice is how a person tells you it matters.

### Recall beyond the prompt

A `search_memory` tool over `search_memories()`. Plain `ILIKE` — this table has
no embedding column, and bolting pgvector onto it would have been a far bigger
change than the one that makes the feature work at all.

Wildcards are escaped. Without that, searching for "50%" would match every
memory the person has.

Every hit is counted as a reference via `touch_memories()`. **This is the only
place `access_count` has ever been incremented**, which is what finally makes
auto-promotion real.

### Expiry

`expire_short_term_memories()` now runs hourly under pg_cron. Hourly rather
than by the minute because the client already hides a lapsed memory the instant
it lapses — the only thing this controls is when the row actually goes.

Scheduled from a **separate migration** because it needs pg_cron, which the
test harness doesn't have and therefore skips. Combining them would have meant
skipping the logic too, and the logic is the half worth testing.

## Security notes

All five functions are `SECURITY DEFINER`, which means they run past row-level
security, which means the checks inside them are the only thing between a
guessed UUID and someone else's memory:

- Every one pins `SET search_path = public`. Without it a `SECURITY DEFINER`
  function can be pointed at an attacker's table by setting the path first.
- Every one is `REVOKE ALL ... FROM PUBLIC` then granted to `authenticated`.
  `SECURITY DEFINER` functions are granted to PUBLIC by default, which includes
  the anon role.
- `expire_short_term_memories()` is granted to **nobody** — it deletes across
  all accounts, so it is for the scheduler and the service role only.
- `touch_memories()` caps its batch at 100. An unbounded array from a client is
  an invitation to make one request do arbitrary work.

## Verifying

```bash
bash scripts/verify-migrations.sh        # includes test-memory-wiring.sql
npx deno check supabase/functions/chat/index.ts
```

`deno check` earned its place here: it caught `Cannot find name 'supabase'` in
both new tool cases. The parameter is `supabaseClient`, and that would have
been a `ReferenceError` on the first `save_memory` call — a bug that only
appears when the model decides to remember something, which is exactly the kind
that reaches production.

Chat still has 43 pre-existing type errors, unchanged by this work.

## To turn it on

1. Apply `20260919030000_memory_wiring.sql`.
2. Apply `20260919030001_schedule_memory_expiry.sql` (needs pg_cron enabled in
   the Supabase dashboard).
3. Redeploy the chat function: `supabase functions deploy chat`.

Until the migration runs, `recall_memories` doesn't exist — `buildContext` uses
`Promise.allSettled`, so that costs the memories and nothing else. Chat keeps
working exactly as it does today.

## Known, not done

- **No semantic search.** `search_memory` matches words. A memory saying
  "cannot eat wheat" will not be found by searching "gluten". The knowledge
  base has embeddings; this table does not.
- **Nothing dedupes near-identical memories.** "Prefers mornings" and "likes to
  work in the morning" will both be stored. Exact repeats are merged
  case-insensitively; paraphrases are not.
- **The agent runner still gets no memories.** It has six tools and no memory
  access. Agents run unattended, so giving them write access to memory deserves
  its own decision rather than being folded into this.
- **`updateImportance`** in `useMemory.js` is still exported and unused — the
  page shows importance as dots but offers no way to change it.
- **Nothing surfaces what WISE has learned.** A memory saved by the assistant
  appears in the list with `source_type: 'chat'`, but the page does not
  distinguish it from one you typed. Worth showing, so people can see what is
  being remembered about them.

---

# Controls audit

Triggered by "add a link to the knowledge base and you can't delete it".

## Why you couldn't delete a link

`SourceRow` computed `busy` from the source's status:

```js
const busy = ['indexing', 'pending', 'queued', 'parsing'].includes(source.status)
```

and used it to disable **every control on the row, including Remove**.

A linked source is created at `status: 'pending'` and moves on only when its
import job runs. If the job never starts — the `knowledge-link` function isn't
deployed, the fetch fails, a worker dies mid-claim — the status stays `pending`
for good. And then:

- **Remove** is disabled, so you can't delete it.
- **Re-fetch** is disabled, so you can't retry it.
- **Re-index** — the one control that could unstick it — is disabled *by the
  stuck state it would fix*.
- A progress bar animates forever, implying something is still happening.

A permanent row in a list you own, with every escape route disabled.

Fixed by separating "busy" from "stuck": `stuck = busy && !job`. A live job is
the evidence that something is really happening; without one the row is only
*claiming* to be busy. Remove is now never disabled — removing something has to
work in every state, and deleting mid-index is safe because the chunks cascade
and `advance_import_job` already handles its source vanishing. Retry and
download are allowed when stuck. And a stuck row says so in words instead of
animating a bar.

Incidentally, `'queued'` and `'parsing'` aren't real statuses — the column's
CHECK allows only pending, indexing, ready and failed.

## Confirmation dialogs you couldn't escape

`ConfirmDialog` declares `onClose`. Six callers passed **`onCancel`**:
`PathsPanel` (×2), `PrayerPanel`, `Highlights`, `ReadThrough`, `KnowledgeBase`.

React accepts an unknown prop on a component without a word, so `onClose` was
`undefined` — Cancel did nothing, the backdrop did nothing, and MUI routes
Escape through `onClose` too, so Escape did nothing. **The only way out of a
delete confirmation was to go through with the delete.**

That is worse than a dead button: it pressures you into a destructive action.

All six now pass `onClose`, and the component accepts `onCancel` as an alias
with a development warning — this class of bug is silent enough to deserve
belt and braces.

Same class as `defaultSnap`. Third time in this codebase.

## The notifications panel was a mock

The bell in the global header opened a panel backed by `MOCK_NOTIFICATIONS` —
three invented rows — with a hardcoded "2 unread", a mark-all-read button with
**no `onClick` at all**, rows styled with `cursor: pointer` and no handler, and
a "View all notifications" link with nowhere to go. The header badge was
`badgeContent={3}`, so the bell was permanently lit.

Meanwhile `notifications` is a real table that `deliver_due_reminders()` writes
into and that agents write to through `send_notification`. So the panel showed
three fictional rows while real ones piled up behind them.

Now on `useNotifications`: real rows, a real unread count, working mark-read
and mark-all-read, rows that are real `<button>`s and follow `action_url` (a
column the table has always had and nothing ever read), a genuine empty state,
and a badge that reflects what is actually unread.

## Found and not changed

Recorded rather than fixed, because these are decisions rather than defects:

- **Eight destructive actions have no confirmation.** Deleting a goal, agent,
  habit, journal entry, memory, webhook, admin grant or whole conversation
  fires straight from the icon with no undo. Journal and Chat are the ones
  worth regretting — one mis-tap on a small icon destroys written content.
  `ConfirmDialog` exists and is used in six places; extending it is mechanical.
- **`TaskActionsMenu` declares `onDuplicate`** and renders a Duplicate item
  behind `{onDuplicate && …}`. Neither call site passes it, so "Duplicate task"
  is a feature nobody can see.
- **`KnowledgeLink` is rendered without `onAdded`.** The call is guarded so
  nothing breaks, but adding a link clears the fields and leaves the dialog
  open with no confirmation, while the Paste tab closes on success.
- **`Tasks` row checkbox uses `onClick` rather than `onChange`** — works, but
  logs a controlled-input warning and is not reliably keyboard-toggleable.

## Verified clean

Worth recording so the same ground isn't covered twice. Every `<LocalComponent>`
call site was brace-matched against its destructured parameter list: the only
unknown prop anywhere was the `onCancel` above. Every `disabled={…}` was traced
for a stuck state — the rest settle on error as well as success. Every
`value=`/`checked=` has a paired `onChange`. All 18 `supabase.rpc()` names have
a matching `CREATE FUNCTION`, and all 10 `invokeFunction()` names have a
matching directory under `supabase/functions/`.

Pinned by `mywise/src/lib/__tests__/controls.test.js`, including a rule that
fails on any element with `cursor: 'pointer'` and nothing to click — verified
by putting the dead "View all" link back and watching it fail.

## Every delete now asks

Nine destructive actions fired straight from an icon click with no
confirmation and no undo. Small icons, usually right beside Edit, frequently on
a phone:

| What | Also destroyed |
|---|---|
| A goal | its milestones, and the link from any task under them |
| An agent | its whole run history, and anything it was scheduled to do |
| A habit | every log and the streak behind it |
| A journal entry | something written by hand |
| A memory | a fact WISE knew about you |
| A conversation | every message in it |
| A calendar event | — |
| A webhook | — |
| An admin grant | someone's plan, immediately |

`ConfirmDialog` already existed and was used in six *other* places. The reason
it was missing here is almost certainly friction: each use needs a piece of
state, a handler and a block of JSX, which is enough work to skip when you are
busy. So the friction is what got removed.

`hooks/useConfirm.jsx`:

```js
const { confirm, dialog } = useConfirm()

onClick={() => confirm({
  title: `Delete "${goal.title}"?`,
  body: 'Its milestones go with it. This cannot be undone.',
  onConfirm: () => deleteGoal(goal.id),
})}

{dialog}
```

Three lines — fewer than it takes to not bother.

Every message names the specific thing going and says what else goes with it.
"Are you sure?" with no subject is a dialog people learn to click through.

The dialog closes before the action runs, so a failure surfaces as a toast
rather than leaving a stuck spinner on a half-dead dialog. Deleting a
conversation now also reports an error, which it previously swallowed.

### Pinned

`controls.test.js` fails if any of this is undone:

- Every page that deletes something uses a confirmation.
- Every `confirm()` has its dialog actually mounted — a `confirm()` with no
  dialog is a button that silently does nothing, which is the exact failure
  this file exists to catch.
- No `onClick={() => deleteThing()}` or `onDelete={deleteThing}` anywhere.
- Every confirmation has both a title and an explanation.

Verified by reintroducing `onDelete={deleteHabit}` and watching it fail.

The test found a real bug while being written: `Admin` had its `confirm()` call
wired but the hook itself was never added, so `confirm` was `undefined` and
Revoke would have thrown on click.
