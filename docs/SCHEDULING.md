# Things that happen on their own

Two features in this app were built as a screen with nothing behind it:
scheduled agents and webhooks. Both now work, and both need one piece of
setup that cannot live in the repository.

## What was wrong

**Scheduled agents.** The Agents page has offered "Every morning 7am" since
March. `agents.next_run_at` has existed in the schema since the very first
migration, and no line of code in the product had ever written to it. The
only caller of the agent runner was the Run Now button, so an agent set to
7am simply never ran. The Dashboard's "N scheduled" counted agents that would
never fire.

**Webhooks.** The Integrations page saved a name, a URL and a list of events.
There was no dispatcher anywhere — no function, no trigger, no queue — so
nothing was ever sent, `fire_count` was never written, and the "N fires" chip
on each row could never appear. The "Copy secret" button copied the webhook's
UUID, because the `secret` column was nullable and nothing filled it in.

## Why the trigger is not in the database

The obvious build for both is pg_cron plus pg_net, posting from Postgres. That
needs the service-role key reachable from SQL, and the service-role key
bypasses row-level security entirely — it is the one credential in this system
that can read every account's data. The rule in this project is that API keys
live in function secrets and never in the database, and a key in a vault row
or a database setting is still in the database.

For webhooks there is a second reason: the URL comes from a form, so it is
attacker-controlled. A database that can POST to an arbitrary URL is a
database that can be aimed at anything on the network.

So the work splits at the security boundary:

| | Does what | Holds what |
|---|---|---|
| **SQL** | Decides who is due, hands them over atomically | Nothing. A leaked database gives an attacker no new reach |
| **Edge function** | Runs the agent, sends the request | The service key and the shared secret, as function secrets |
| **An external cron** | Pokes the edge function | The shared secret |

## Setup

### 1. A shared secret

Generate one and set it as a Supabase function secret. Both functions read the
same one.

```bash
openssl rand -hex 32
supabase secrets set AGENT_SCHEDULER_SECRET=<the value>
```

Neither function will run without it: a missing secret returns 503 rather
than accepting unauthenticated requests. An open endpoint that runs
everybody's agents is worse than one that does not run at all.

### 2. Deploy

```bash
supabase functions deploy agent-scheduler
supabase functions deploy webhook-dispatcher
supabase functions deploy agent-runner     # it gained a scheduler entry point
```

### 3. Apply the migrations

```
20260920010000_agent_schedule.sql
20260920020000_webhook_delivery.sql
```

### 4. Poke them on a schedule

Any scheduler will do. The app deploys through Vercel, so its cron is the
path of least resistance — add to `vercel.json`:

```json
{
  "crons": [
    { "path": "/api/sweep-agents",   "schedule": "*/5 * * * *" },
    { "path": "/api/sweep-webhooks", "schedule": "* * * * *" }
  ]
}
```

…with two small serverless routes that forward to the Supabase functions with
the secret header. **Do not put the secret in a `VITE_` variable** — anything
with that prefix is compiled into the browser bundle.

A GitHub Actions `schedule:` workflow or any external uptime pinger works
equally well. What matters is the header:

```
POST https://<project>.supabase.co/functions/v1/agent-scheduler
x-scheduler-secret: <AGENT_SCHEDULER_SECRET>
```

**Cadence.** Every five minutes for agents: the finest granularity a cron
expression can ask for is a minute, so a five-minute sweep means an agent set
for 07:00 runs somewhere in 07:00–07:05. For a morning briefing that is
indistinguishable from on time. Every minute for webhooks, which are not
interactive but should not lag. A sweep with nothing due is two cheap queries.

## How the agent scheduler works

`claim_due_agents(limit)` is one statement: it selects the agents whose
`next_run_at` has passed and pushes that time forward by a 30-minute lease,
returning what it claimed. One statement, one claim — a select-then-mark pair
would let two overlapping sweeps run the same agent twice, which charges
twice and posts two notifications.

Claiming **leases rather than clears**. If the scheduler dies mid-batch the
lease expires and the agent is retried; clearing `next_run_at` would strand it
for ever, which is indistinguishable from the bug this exists to fix.

The scheduler then works out the next occurrence — `_shared/cron.ts`, in
TypeScript with a test file, because cron arithmetic is the sort of thing that
is wrong on the last Sunday in October and right the rest of the year — and
calls `agent-runner` for each agent. It does **not** decide whether an agent
may run: entitlement, the daily budget, credit and the spending cap are all
enforced inside the runner, on the same path Run Now takes.

**Timezones.** "Every morning at 7" means seven o'clock where the person is,
through clock changes. `claim_due_agents` returns each agent's owner's
timezone and the cron walk happens in it.

**A schedule that cannot be read** takes the agent off its timer and tells the
person why, rather than retrying a broken expression every five minutes for
ever.

### The runner's second entry point

`agent-runner` now accepts `x-scheduler-secret` plus `x-run-as-user` in place
of a JWT, because nobody is signed in at 7am. That path runs on the service
key, which bypasses RLS, so it is wrapped in `_shared/userScoped.ts` — one
module that filters every read by `user_id` and stamps it onto every write.

The alternative was adding `.eq('user_id', userId)` to thirteen call sites and
hoping nobody adds a fourteenth without it. One wrapper with its own tests is
a rule you can see, and a query against a table with no `user_id` column
**fails** rather than returning everybody's rows, which is the right way
round.

## How webhook delivery works

Database triggers enqueue into `webhook_deliveries`; the dispatcher drains it.
Enqueuing in a trigger rather than in the app means a task created by the chat
function, an agent, the importer or a person all fire the same webhook,
without five call sites having to remember.

**Every webhook now gets a signing secret** at insert — 32 random bytes — and
each delivery carries:

```
x-mywise-signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
```

over `<timestamp>.<body>`. The timestamp is inside the signed material on
purpose: signing the body alone means anyone who captures one request can
replay it for ever.

**Delivery is at-least-once.** A receiver may see the same event twice — after
a timeout where the request actually arrived, say. Every payload carries a
stable `id` so a receiver that cares can ignore a repeat. Promising
exactly-once over HTTP would be a lie.

**Backoff** widens across six attempts — roughly a minute, five, twenty-five,
two hours, ten hours — and then the delivery is marked `dead`. A URL that has
refused six times over half a day is not coming back, and retrying it for ever
is how a queue turns into a bill.

**Only public https URLs are delivered to.** The dispatcher refuses plain
http, localhost, and the private and link-local ranges, and does not follow
redirects — a `Location` header would otherwise undo the check in one hop.
Worth being plain about the limit: a *public* hostname that resolves to a
private address is not caught, because that needs resolution before
connection and `fetch` does not expose it.

**What the payloads carry** is deliberately thin, and the journal is the case
that matters: `journal.created` sends the title, the mood and the word count,
and never the entry. A journal is the most private thing in this app and a
webhook is a URL somebody typed into a form; sending what they wrote to it
because they ticked a box once is not a trade anybody knowingly made.

## Checking on it

Every sweep writes a row to `agent_sweeps` — opened before any work, so a
sweep that dies leaves one with no `finished_at`. That is how you tell
"nothing was due" from "the sweep fell over", which is the question you will
actually have at 7am on a Monday.

```sql
select started_at, finished_at, claimed, succeeded, failed
  from agent_sweeps order by started_at desc limit 20;

select status, count(*), max(last_error)
  from webhook_deliveries group by status;
```

A person can see their own deliveries — `webhook_deliveries` is readable by
its owner and writable by nobody but the service role.

## Still not built

**Google Calendar and Gmail sync.** The Integrations page can connect a Google
account and the Calendar has a Sync button; there is no `google-calendar-sync`
function and no Google API code anywhere on the server. This is a feature
build rather than a fix — token refresh, incremental sync, conflict
resolution, and a decision about what wins when both sides changed — and it
needs deciding before it is written.

One thing worth doing regardless of when that happens: connecting currently
requests `gmail.modify`, which is read **and write** access to the person's
mail, and nothing in this app reads mail at all. That scope should come out of
the request until something needs it.
