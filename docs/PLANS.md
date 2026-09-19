# The plan ladder

| | Free | **Plus** | Pro | Pro Unlimited |
|---|---|---|---|---|
| **Price** | $0 | **$49.99** | $99 | $199 |
| WISE messages | 25 / mo | **150 / mo** | 500 / mo | credit-based |
| Agents | — | **3** | 10 | 50 |
| Agent runs | — | **30 / day** | 100 / day | credit-based |
| Document import | 3 / mo | **25 / mo** | 100 / mo | credit-based |
| Google Calendar sync | — | **Yes** | Yes | Yes |
| Webhooks | — | **—** | Yes | Yes |
| Analytics history | 30 days | **180 days** | Full | Full |
| AI model | Sonnet 5 | **Sonnet 5** | Opus 5 | Opus 5 |
| Included credit | — | **$6** | $12 | $24 |
| Buy top-ups | — | **Yes** | — | Yes |

## Why Plus is shaped this way

**It gets what Free users leave over.** People who abandon the free tier cite
two things: running out of messages, and not being able to run an agent. Plus
gives 6× the messages and introduces agents. Calendar sync comes down too — it
costs us almost nothing and it is the other common ask.

**Webhooks and the frontier model stay on Pro.** A middle tier only works if
the tier above it still has a clear answer to "why would I pay more". Webhooks
are for people building on the product, which is a Pro-shaped customer, and
Opus 5 is the single most visible difference in day-to-day use.

**Plus runs Sonnet 5, not Opus 5.** This is the margin decision. At 150
messages a heavy Plus user costs roughly $3–6/month in inference against $49.99
of revenue. On Opus the same user costs $15–25, and Pro loses its clearest
differentiator at twice the price.

**Plus can buy top-ups even though it is not metered.** These are two different
questions and the code now treats them as two different flags. Plus counts
*messages*, so `metered` is false — but `may_purchase_credits` is true, so
someone having a busy month can pay instead of stopping. That purchase is also
the best signal you will get that they belong on Pro.

## The ladder is asserted, not assumed

`scripts/test-plus.sql` checks that **every limit is monotonic up the ladder**,
in both directions: no tier may beat the one above it, and Plus must genuinely
beat Free somewhere or it is not worth $49.99.

This matters because a pricing mistake does not crash. It shows up as a tier
that is quietly better than the one above it at some limit nobody thought to
check — and you find out when Pro customers start downgrading. The test also
checks that every plan answers every limit key, because a missing key reads as
`NULL`, and `NULL` means *unlimited* throughout this codebase. A typo in a key
name would hand out unlimited usage rather than none.

## Stripe setup

Create the Plus prices in Stripe, then set:

```bash
supabase secrets set STRIPE_PRICE_ID_PLUS_MONTHLY=price_...
supabase secrets set STRIPE_PRICE_ID_PLUS_ANNUAL=price_...    # if you sell annual
```

The webhook maps a subscription to a plan by its metadata first (set at
checkout) and falls back to matching the price id. An unrecognised price
**defaults to `pro`** and logs an error — deliberately the middle paid tier, so
a misconfiguration can never silently grant the most expensive plan nor drop a
paying customer to the cheapest.

## What did not need changing

The gates. `enforce_webhook_plan`, `enforce_sync_plan` and
`enforce_agent_limit` all read their answer out of `limits` rather than
comparing plan names, so Plus lands on the right side of each one without any
gate knowing Plus exists.

That is worth noticing, because the two tempting alternatives are both wrong
and neither raises an error. A gate written as `plan = 'pro' OR plan =
'pro_unlimited'` silently excludes Plus from everything it should have. A gate
written as `plan <> 'free'` silently includes it in everything — webhooks
included. Both would have been found by a customer rather than by a test.

`sync_stripe_entitlement` needed nothing either, for the same reason: it
already copies `COALESCE(sub.plan, 'pro')` onto the entitlement.

## The plans page

`/plans`, and where every Upgrade button in the app now leads. Before this,
pressing Upgrade sent people straight to Stripe Checkout, where the only thing
on screen was a number. Nobody buys a number — they buy the thing the number is
for, and they can only do that if somebody tells them what it is.

**Cards first, table second.** Each tier leads with a sentence about what it
lets you *do*, then five or six plain-language points. The eleven-row
comparison sits underneath, collapsed on a phone. Those answer two different
questions asked at two different moments: "what would I be able to do" comes
first, and a table of limits does not answer it.

**Each paid tier says what it does not do.** `PLAN_COPY[key].catch` — Free runs
out partway through a busy week, Plus is the standard model, Pro has a fixed
credit. A pricing page that only lists what you get is one people stop
believing.

### Prices come from Stripe, always

`stripe-prices` reads the configured price IDs, asks Stripe what they cost, and
caches for five minutes. **No amount is ever typed into the frontend.** A page
saying $99 while the card is charged $129 is a chargeback, and the person is
right.

The plan→price-ID table moved to `_shared/stripePrices.ts` so checkout and the
pricing page read the same mapping. Two copies of it is exactly how you display
one price and charge another.

If Stripe is unreachable the page still renders everything each plan includes
and says prices are not loading — better than a blank screen, and much better
than a confident `$0`.

### The annual saving is computed, never typed

`annualSaving()` takes the two real amounts and **rounds the percentage down**.
Claiming 20% and delivering 19.6% is the one error on this page that costs
trust outright. An annual price that is not actually cheaper produces no badge
at all rather than "Save 0%".

The badge beside the toggle shows the **smallest** saving across the plans, not
the largest — it sits next to a control, so it reads as a promise about
whichever plan the person picks next, and only the smallest is true of all of
them.

On the yearly tab the big number is the per-month equivalent, because people
compare plans per month — with the amount actually charged stated directly
underneath. Hiding that is how a pricing page becomes a complaint.

### Copy cannot drift from the limits

`plans.test.js` asserts that the sentences agree with `PLAN_FEATURES`: the
message counts quoted in the copy match the table, Free's copy never mentions
agents (and its catch says so), and no tier claims the frontier model unless
the table gives it. The drift this catches is silent — a limit changes in SQL,
the table is updated, and the sentence promising the old number stays exactly
where it was.

### Shown once after signup

Everyone starts on Free. `PlansWelcomeGate` sends a brand-new account to
`/plans?welcome=1` once, with "Start on Free — you are already on it" at the
bottom.

Once, and the fact lives on `profiles.plans_seen_at` rather than in
localStorage — otherwise it returns on their phone, after clearing cookies, and
on a second laptop. A pricing page that keeps coming back is a nag screen.

The gate errs toward **not** interrupting: while the profile is loading, or if
it fails to load, nothing happens. Wrongly skipping the welcome costs one
person one look at a page they can reach from Settings; wrongly showing it
bounces someone out of the app they were trying to use.

Existing accounts were backfilled in the migration, so nobody who has been
using the app gets a welcome screen.

### Changing an existing subscription

Someone already paying who picks a different tier goes to the **Stripe portal**,
not to a fresh checkout — that is where proration is handled and where they can
see what the change will actually cost.
