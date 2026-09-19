# Multi-model support — phase 1

What shipped, what it changes about money, and what to do with it.

Phase 1 is deliberately small: **models become data, billing stops depending on
which vendor answered, and you pick one model per surface by hand.** There is
no router. That is the point — you cannot sensibly automate a choice you have
not yet made manually and measured.

---

## 1. The billing change, first

This is the part worth reading even if you never enable another provider.

Until now every turn billed at **our cost + 30%**. That has a property nobody
notices until they try to save money: if you route a turn to a model that costs
a fifth as much, it also *bills* a fifth as much. The customer gets the saving.
Your margin per turn stays at 23.1% of a much smaller number. Every routing
improvement is an accidental price cut.

So there are now two modes, and you choose in **Admin → Models**:

| Mode | The customer pays | Routing to a cheaper model… |
|---|---|---|
| `cost_plus` (default, unchanged) | our cost × 1.30 | cuts your price |
| `normalized` | a rate set by the **tier of work** | widens your margin |

Under `normalized`, a turn is priced by what grade of work it was, not by which
vendor served it. Rates inherit in three layers:

1. an explicit `bill_input/output_micros_per_mtok` on the model, if set;
2. otherwise the **reference model**'s cost-plus rate (Opus 4.6 at your markup),
   scaled by the model's tier multiplier — frontier 1.0, standard 0.45, fast 0.2;
3. otherwise a conservative floor.

Layer 3 is not defensive padding. "A model with no price is free" is how you
give away inference to everyone the moment somebody adds a row and forgets a
field, and it is invisible until the month closes.

Our cost is still recorded on every single call. Margin remains a query; it
just stops being pinned to one number.

**Switching modes does not change existing customers' bills.** A frontier model
under `normalized` inherits exactly the cost-plus rate it had before. The
difference only appears when you point a surface at something cheaper.

**The markup is editable in the card itself.** Type a number, and before you
apply it the card shows what it does: the resulting margin, what a typical turn
goes from and to on the model chat is actually running, and how much every
metered customer's bill moves. Arrow keys nudge by 1, shift-arrow by 5, enter
applies, escape reverts.

It does not save as you type. A markup is a price for every account, and a
debounce that fires between the `3` and the `0` of `30` bills everybody at 3%.

One number worth having on screen: going from 30% to 40% is **not** a 10% price
rise. It is 7.7% — that is the figure the card shows, because it is the one
that turns up on an invoice.

In normalised mode the three tier multipliers are editable in the same place,
with the same rules. A multiplier of zero is refused: it would bill an entire
grade of work at nothing, and nobody notices until the month closes.

Per-account markup overrides still work and still win, in both modes, and are
untouched by changes here.

---

## 2. Models are rows now

Two tables:

- **`providers`** — `anthropic`, `openai`, `openrouter`. Each has an `adapter`
  (`anthropic` or `openai`), a `base_url`, and a **`secret_name`**.
- **`model_prices`** — extended with `provider_id`, `quality_tier`,
  `supports_tools`, `context_window`, `price_verified` and the bill-rate columns.

### The API key is not in the database

`secret_name` holds the *name* of a Supabase function secret —
`OPENROUTER_API_KEY` — never the key. The edge function reads it from the
environment at call time.

That means a database row decides which environment variable gets read, which
is its own risk: a row naming `SUPABASE_SERVICE_ROLE_KEY` would send the
credential that bypasses every RLS policy to whatever `base_url` that row also
specifies. So the name must match `^[A-Z][A-Z0-9_]{2,48}_API_KEY$` and is
checked against a denylist. See `_shared/providers/secrets.ts`.

### A model cannot go live until its price is checked

`price_verified` gates `active`. A trigger refuses to activate a model whose
cost nobody has confirmed against the provider's published list, because an
unverified cost makes every margin figure downstream fiction — and the UI will
show that fiction confidently.

The seeded OpenAI rows were taken from the published list on 2026-09-18:

| Model | Input $/MTok | Output $/MTok | Tier |
|---|---|---|---|
| GPT-5.6 Luna | 0.20 | 1.20 | fast |
| GPT-5.6 Terra | 2.00 | 12.00 | standard |
| GPT-5.6 Sol | 4.00 | 20.00 | frontier |

For comparison, Claude Opus 4.6 is $5.00 / $25.00. Luna is **25× cheaper on
input and ~20× on output**. That ratio is the entire reason this work exists.

All seeded rows arrive **inactive**, on a **disabled** provider. Nothing starts
running because a migration ran.

---

## 3. The adapters

`supabase/functions/_shared/providers/`:

| File | What it is |
|---|---|
| `types.ts` | The canonical request and the normalised event stream |
| `sse.ts` | A real SSE buffer (see below) |
| `anthropic.ts` | Anthropic's native format — mostly pass-through |
| `openai.ts` | chat-completions: OpenAI, OpenRouter, DeepSeek, Groq, Together, Mistral |
| `collect.ts` | Consume a stream into a finished message, for the agent runner |
| `secrets.ts` | Which env vars a database row may name |
| `index.ts` | Resolve surface → model → provider → key, falling back to Anthropic |

The canonical format is Anthropic's, because that is what the chat loop, the
stored conversation history and the agent runner already speak. Adapters
convert outward only.

Three things in here are load-bearing and easy to get wrong:

**SSE framing.** A network chunk boundary can land in the middle of a JSON
string. The tempting `chunk.split('\n\n').map(JSON.parse)` produces a rare,
unreproducible parse failure under load and nowhere else. `sse.ts` keeps a
buffer.

**Cached-token accounting.** Anthropic reports cache tokens *separately* from
`input_tokens`. OpenAI reports `cached_tokens` as a *subset* of
`prompt_tokens`. Passing both straight through bills cached input twice — only
on long conversations, which is to say on your best customers.

**`stream_options: {include_usage: true}`.** Without it an OpenAI-format
streamed call reports no usage at all, and every one of those calls bills as
free.

---

## 4. Choosing a model

**Admin → Models.**

1. Set the provider's key as a Supabase function secret:
   `supabase secrets set OPENROUTER_API_KEY=sk-or-...`
2. Enable the provider. (The UI refuses if the secret is not set — otherwise the
   failure surfaces mid-request, on a user's turn.)
3. Activate a model. (Refused until `price_verified`.)
4. Point **Chat** or **Agents** at it.

Both surfaces require tool calling, and a model without it is refused rather
than silently accepted. This matters more than it sounds: a tool-less model
does not error. It writes a confident paragraph explaining that it has added
your task, and no task exists.

If anything about the configuration does not resolve — no key, provider off,
model deactivated, unknown adapter — the surface **falls back to the plan's
Claude model** and logs why. A routing decision that cannot be made confidently
should produce the thing that has always worked, not an error page.

---

## 5. What is deliberately not here

Phases 2–5 of the plan — automatic routing, escalation on `needs_changes`,
holdout comparison, read-only cheap agents — are not built. Phase 1 exists to
answer the question they all depend on and none of them can answer: **on your
actual traffic, what does a cheap model get wrong?**

Point chat at Luna for a week. Read the answers. Then decide what routing should
mean.

---

## 5b. Tiered pricing, and GPT-6 Astra

**GPT-6 Astra is in the registry, priced from OpenAI's published Standard API
rates (verified 2026-09-18).** It is the most expensive model here by some way.

| | ≤272K input | >272K input |
|---|---|---|
| Input | $10.00 | $20.00 |
| Cached input | $1.00 | $2.00 |
| Cache writes | $12.50 | $25.00 |
| Output | $50.00 | $75.00 |

Two things about that second column matter more than the numbers.

**The whole request reprices, not the excess.** One token past 272K and every
token in the request — including output, which is not what crossed the line —
charges at the higher rate. A 300K-input turn costs $6.75, not $3.50.

**Every cost function here previously assumed one flat rate per model.** Left
alone, that turn would have been recorded at $3.25 less than it cost, and under
cost-plus the customer would have been billed for the half we thought it cost.
The margin report would have shown a healthy 23% on a turn that lost money —
invisibly, only on the largest requests, and more often as the product gets
more useful.

So three things changed:

1. **Tiers are a property of a model.** `long_context_threshold` plus its own
   rate set. A threshold without rates behind it is rejected by a constraint,
   because a half-configured tier keeps charging the cheap price.
2. **Cached tokens count toward the threshold.** They occupy the context window
   like any other input. Counting only fresh input would let a 500K conversation
   that is mostly cache-hits bill at the short rate — exactly the conversation
   that gets long.
3. **Cost-plus billing now derives from measured cost**, not from a
   reconstructed rate. `billed = cost × (1 + markup)` is what cost-plus always
   meant, and it is immune to any tier added later. Normalised mode keeps its
   vendor-independent price but gains a floor: never bill below what the call
   cost. A predictable price is not a promise to sell at a loss.

Your margin is the same 23.1% either side of the threshold. That is asserted in
`scripts/test-long-context.sql`, along with the published worked example
(100K in + 10K out = $1.50).

### Switching Astra on

It is staged and active but its provider is off, so nothing routes to it yet:

```bash
supabase secrets set OPENAI_API_KEY=sk-...
```

Then **Admin → Models** → enable **OpenAI** → **Test** on GPT-6 Astra → point
Chat or Agents at it. The provider switch stays disabled until the secret is
set, because the alternative is discovering the missing key mid-request on a
user's turn.

Worth thinking about before you do: at $50/MTok output Astra costs twice Opus 5
and ten times Sonnet 5. It is a model to reach for deliberately, not a default.

---

## 6. The retirement incident, and what changed because of it

**Symptom.** `AI action failed (500): 404 {"type":"not_found_error","message":"model: claude-sonnet-4-20250514"}`

**Cause.** Anthropic retired `claude-sonnet-4-20250514` on **2026-06-15**. It was
the free plan's model, hardcoded as a string constant in `entitlements.ts` and
as a row in `model_prices`. Every free-plan chat had been failing since that
date.

The wrong string is not the interesting part. The interesting part is that it
stayed wrong for three months, because nothing in the system could tell that a
string was stale: there was no layer between "the model we ask for" and "the
answer the user sees", and a constant does not expire.

**What the app runs now**

| Tier | Model | Cost per MTok |
|---|---|---|
| Premium (Pro) | `claude-opus-5` | $5.00 / $25.00 |
| Economy (Free) | `claude-sonnet-5` | $2.00 / $10.00 |
| Fast | `claude-haiku-4-5-20251001` | $1.00 / $5.00 |

Free users are now on a model that is both **cheaper and better** than the one
that broke. Opus 5 costs exactly what Opus 4.6 did, so nobody's bill moved.

**Five things that changed so it cannot happen the same way again**

1. **Retirement is a state, not a surprise.** `retired_at` holds a date the
   provider published. A model with a past date cannot be switched on at all —
   the database refuses. Opus 4.6 carries `2027-02-05`, so it keeps working
   until the day it doesn't, and then the guard catches it instead of a user.

2. **A dead model takes itself out of service.** When a provider answers "no
   such model", `mark_model_unavailable()` deactivates it, records what the
   provider actually said, and unpins any surface pointing at it. Only a
   genuine not-found does this — a 429 or an outage is temporary and must never
   deactivate anything.

3. **The user gets an answer anyway.** Every request now carries a chain of
   candidates. If the first cannot start, the next one serves. The rule is
   strict and is the whole design: *a model may only be replaced if the user
   has seen nothing from it.* Once a single token or tool call has been
   delivered, the answer is committed — restarting elsewhere would repeat text,
   contradict what was already said, or re-run tool calls that already had
   effects.

4. **The hot path asks the registry first.** `model_blocked()` is checked
   before a hardcoded plan model is dialled. Previously the registry knew a
   model was retired and nothing consulted it.

5. **Test makes a real call.** Admin → Models → Test sends an actual request.
   It is the only thing that proves a model works; a row in a table does not.
   If it finds a dead model, it quarantines it on the spot.

**Recovery.** A quarantined model comes back on its own the next time it
answers successfully, or by switching it on in Admin → Models. A *retired* one
never comes back, by design.

---

## 7. Verifying

```bash
./scripts/verify-migrations.sh    # 25 migrations + 222 SQL assertions
npx vitest run                    # 283 JS tests
```

Four SQL suites and one JS suite cover the parts that fail quietly:

- `test-models.sql` — a turn costs the same on either vendor under
  `normalized`; cheaper inference widens margin rather than cutting price; an
  unpriced model never bills zero; a disabled provider takes its models out of
  service immediately.
- `test-retirement.sql` — the retired model is out of service but still
  priceable, so June's margin report is still correct; a retired model cannot
  be reactivated; quarantine unpins surfaces; `default_model()` never names
  something known to be broken.
- `test-long-context.sql` — the tier applies to the whole request; cached
  tokens push a request over the line; a flat-priced model is unaffected;
  margin holds either side of the threshold; normalised mode never sells below
  cost.
- `test-hardening.sql` — the four defects an adversarial review found in the
  first version of this fix. Each assertion is a bug that shipped internally
  and was caught before a user saw it.
- `pricingControls.test.js` — the editable markup: an empty box is not zero,
  rounding matches `apply_markup()`'s CEIL, and the price-change figure is the
  change in the bill rather than in the markup.
- `providers.test.js` — the fallback rules, including the one that matters
  most: that a half-delivered answer is never silently replaced by a different
  one, and that a user cannot get a model deactivated by putting the words
  "model does not exist" in a prompt.
