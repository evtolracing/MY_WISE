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
