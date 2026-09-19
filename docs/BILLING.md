# Billing and multi-tenancy — deployment runbook

Everything in this document is one-time setup. Do it in order; each step
assumes the one before it.

---

## 0. Before anything else

The migration files are out of order. `003`–`013` sort ahead of
`20260304230000_initial_schema.sql`, so `supabase db push` against an empty
database applies alters before the tables exist. Your live database is fine —
it was built by hand in the right order — but no new environment can be stood
up, which means no staging, which means testing Stripe against production.

```bash
./scripts/fix-migration-order.sh
```

It renames the files with `git mv` and then prints the
`supabase migration repair` commands that tell the live database about the new
version numbers. Read them, then run them, then confirm:

```bash
supabase migration list     # both columns should agree on every row
```

Also move the CI workflow. GitHub only reads `.github/workflows/` at the
repository root, so the copy under `mywise/` has never run. The corrected
version is at `scripts/github-workflow-deploy.yml` — it sets
`working-directory: mywise` so `npm ci` finds the package, and points the
artifact path at `mywise/dist/`. Put it where GitHub will see it:

```bash
mkdir -p .github/workflows
git mv scripts/github-workflow-deploy.yml .github/workflows/deploy.yml
git rm mywise/.github/workflows/deploy.yml
```

Then add these repository secrets under Settings → Secrets → Actions:
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VERCEL_TOKEN`,
`VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`.

---

## 1. Verify before you deploy

```bash
./scripts/verify-migrations.sh
```

Spins up a throwaway Postgres, applies every migration from empty, and runs 38
assertions against the entitlement resolver — plan precedence, the grace
window, forever-pass claiming, quota maths, gating triggers. If this fails, do
not deploy; the failure is real.

The JS side:

```bash
cd mywise && npm run test -- --run
```

---

## 2. Apply the migrations

```bash
supabase db push
```

Five new migrations, all additive:

| File | What it adds |
| --- | --- |
| `20260917010000_accounts.sql` | `accounts`, `account_members`, `account_id` on 21 tables, backfill |
| `20260917020000_entitlements.sql` | `entitlements`, `admin_grants`, `admin_users`, the resolver, the signup trigger |
| `20260917030000_usage_counters.sql` | `usage_counters`, `record_usage`, `check_quota` |
| `20260917040000_billing.sql` | `subscriptions`, `stripe_events`, `sync_stripe_entitlement` |
| `20260917050000_gating.sql` | Gating triggers, admin policies, `admin_accounts` view |

Two things to know about what these do to existing data:

- Every existing user gets an account, a membership and a free entitlement.
  **They will lose Pro features until you grant yourself a forever pass** —
  step 5.
- Duplicate life areas are deleted. Two separate triggers were seeding them
  (`handle_new_user` and `create_default_life_areas` from migration 006) and
  the `ON CONFLICT DO NOTHING` never fired because nothing was unique, so every
  account has twelve instead of six. The migration de-duplicates by name and
  adds the missing unique index.

---

## 3. Stripe

In **test mode** first.

1. **Product and prices.** Create one product, *MY WISE Pro*, with a monthly
   recurring price. Create the annual price now too — adding prices later is
   trivial, migrating subscribers between products is not.
2. **Customer Portal.** Settings → Billing → Customer portal. Turn on
   cancellation, payment-method updates and invoice history.
3. **Webhook endpoint.** Point it at
   `https://<project-ref>.supabase.co/functions/v1/stripe-webhook` and subscribe
   to exactly these:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_failed`
   - `invoice.payment_succeeded`

---

## 4. Secrets and functions

```bash
supabase secrets set \
  STRIPE_SECRET_KEY=sk_test_... \
  STRIPE_WEBHOOK_SECRET=whsec_... \
  STRIPE_PRICE_ID_MONTHLY=price_... \
  STRIPE_PRICE_ID_ANNUAL=price_... \
  APP_URL=https://your-app.vercel.app
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected
automatically. Do not set them, and never put any of these behind a `VITE_`
prefix — that compiles them into the browser bundle.

```bash
supabase functions deploy stripe-checkout
supabase functions deploy stripe-portal
supabase functions deploy admin
supabase functions deploy chat
supabase functions deploy agent-runner

# The webhook is called by Stripe, which has no Supabase JWT:
supabase functions deploy stripe-webhook --no-verify-jwt
```

That last flag matters. Without it every webhook gets a 401, Stripe retries for
days, and subscriptions silently never activate.

---

## 5. Make yourself an admin and grant your forever pass

The gating migration tries to add `evtolracing@gmail.com` to `admin_users`.
If that account did not exist when the migration ran, do it now:

```sql
insert into admin_users (user_id, note)
select id, 'owner' from auth.users where lower(email) = lower('you@example.com')
on conflict do nothing;
```

Then open `/admin` in the app, go to **Forever passes**, and grant one to
yourself. A pass can be granted before the recipient has signed up — it is
claimed automatically when they confirm that email address.

---

## 6. Supabase Auth settings

- **Turn on email confirmation.** Forever passes are claimed by email address,
  so an unverified address is a way to claim someone else's pass. The signup
  trigger already refuses to claim for an unconfirmed address, but confirmation
  should be on regardless.
- Set the Site URL and redirect URLs to your deployed domain, or password reset
  and email confirmation links point at localhost.

---

## 7. Test the whole path before opening signup

With Stripe in test mode and card `4242 4242 4242 4242`:

1. Sign up with a fresh address → lands on free, 25 messages.
2. Send 25 WISE messages → the 26th returns a 402 and the upgrade prompt.
3. Try to create an agent on free → refused by the database, not just the UI.
4. Upgrade through Checkout → Settings shows Pro within a few seconds.
5. Cancel in the Customer Portal → still Pro until the period ends.
6. In Stripe, fail a payment → `past_due`, and Pro survives 5 more days.
7. Grant a forever pass to a second address → Pro with no subscription.
8. Revoke it → back to free.

Use `stripe listen --forward-to` locally to watch the webhook while you do this.

---

## What is deliberately not done

- **Pricing.** No price is hardcoded anywhere; the amounts live in Stripe and
  the caps live in `plan_limits()`. Set them after watching a couple of weeks of
  real `usage_counters` data. Guessing first is how you end up selling below
  cost.
- **Terms and privacy policy.** `/terms` and `/privacy` are linked from the
  signup form and do not exist yet. Both need to before you take money for a
  product that stores people's journals.
- **Teams.** `account_id` is populated on every table and `account_members`
  exists, but RLS still enforces `auth.uid() = user_id`. Shipping teams means
  changing those policies to a membership check — it does not mean touching the
  21 tables again.
- **Error reporting.** There is still nothing but `console.error`. Selling to
  strangers means you need to know when their requests fail.

---

## Where the enforcement lives

Three layers, and all three are needed:

| Layer | Where | What it protects |
| --- | --- | --- |
| UI | `UpgradeGate`, `UsageMeter` | Nobody is surprised by a refusal |
| Edge functions | `_shared/entitlements.ts` | Your Anthropic bill |
| Database | Triggers + RLS in `20260917050000_gating.sql` | Direct PostgREST calls with the anon key |

The database layer is the only one that is security. The other two are courtesy.

---

# Pro Unlimited — metered credit

Added after the first billing pass. Pro Unlimited costs a little more than Pro,
includes **2× the credit**, and keeps working past the allowance on credit the
customer buys up front.

## The unit

Everything is **micros**: millionths of a dollar, stored as integers. $1 =
1,000,000. There is no float dollar value anywhere in the billing path, because
rounding drift on a ledger produces balances that do not reconcile and you hear
about it from a customer.

Two numbers are recorded on every single call:

| | |
| --- | --- |
| `cost_micros` | what Anthropic charged us |
| `billed_micros` | what the customer was charged = cost × (1 + markup) |

Margin is therefore a query, not an estimate. `admin_margin` rolls it up per
account per month.

## Draw order

A charge takes the **monthly allowance first**, then **purchased credit**.
Allowance resets each period; purchased credit never expires. A single call that
straddles the boundary splits correctly across both, and the ledger records
which part came from where.

## What you control, without a deploy

All of this is in **Admin → Pricing**:

- **Markup %** — global, default 30. Change it and it applies to the next call.
- **Per-account markup** — overrides the global rate for one account. Set it
  from the admin API (`set_account_markup`); `null` puts them back on global.
- **Model prices** — what Anthropic charges us, per million tokens. Seeded from
  the published list as of 2026-09-17 (Opus 4.6 $5/$25, Sonnet 4 $3/$15).
  Update a row when Anthropic changes a price.
- **Included credit** per plan, for Pro and Pro Unlimited.
- **Default spending limit** — the runaway-bill guard.

A model that is **not** in the price table is charged at the most expensive
active row, never at zero. An unpriced model should cost you margin, never money.

## Spending limit

A hard cap on billed spend per period. You set the default; the account holder
can **raise** their own from Settings but not lower it below their current one —
otherwise someone sets it to zero and reports the product as broken. Admins can
move it either way.

When the cap trips, or credit runs out, agents are **paused** and the account is
notified. Failing the same scheduled run silently forever is worse.

## Stripe setup for this

Two more subscription prices and one product for credit:

```bash
supabase secrets set \
  STRIPE_PRICE_ID_UNLIMITED_MONTHLY=price_... \
  STRIPE_PRICE_ID_UNLIMITED_ANNUAL=price_...
```

Then, for each row in `credit_packs`, create a **one-time** price in Stripe and
put its id in `stripe_price_id`. A pack with no `stripe_price_id` is hidden from
customers rather than sold at a broken price.

Deploy the new function and redeploy the changed ones:

```bash
supabase functions deploy stripe-credits
supabase functions deploy stripe-checkout   # now takes a plan
supabase functions deploy stripe-webhook    # handles packs + refunds
supabase functions deploy admin             # pricing actions
supabase functions deploy chat agent-runner # credit metering
```

Add `charge.refunded` to the webhook endpoint's event list. A refunded pack
claws the credit back proportionally.

## Comping it

**Admin → Forever passes → Grant pass** now asks which tier. Pro Unlimited is
the default for a comped account — it is the plan that does not stop. A comped
account still gets the allowance and the spend cap, so a free account cannot run
up an unbounded bill.

**Admin → Accounts → + Credit** adds free credit to any account. It lands as a
`grant` in the ledger, separate from purchases, so comped credit never pollutes
your revenue figures.

## Setting the numbers

Defaults shipped: 30% markup, $12/month included on Pro, $24 on Pro Unlimited,
$50 default spending limit. These are **starting points, not recommendations** —
the whole reason metering shipped before public signup is so you set them from
measured data. After a couple of weeks, `admin_margin` tells you what an active
account actually costs, and the Pricing tab shows a worked example of a typical
turn at your current markup.

One caution on the Pro allowance: at Opus prices a typical WISE turn costs about
$0.10, so $12 of credit is roughly 120 turns — not 500. If you keep the 500
message cap on Pro *and* the credit allowance, whichever runs out first wins.
Decide which one you actually want to be the limit.

## Tests

```bash
psql "$DB_URL" -f scripts/test-credits.sql
```

53 assertions: cost arithmetic per model including cache tokens, markup
rounding, the allowance-then-purchased split, idempotent top-ups, refund
clawback, the spend cap, per-account overrides, and a comped Unlimited pass.

## Margin calculator

**Admin → Pricing**, below the model prices. It reads your live markup and
allowance and models the consequences; it writes nothing.

It exists because of one distinction that is easy to get wrong and expensive to
get wrong: **markup is measured against cost, margin against revenue.** Cost +
30% is a 23.1% margin, not 30%. To earn a 30% margin the markup has to be 42.9%.

The calculator shows, at your current rate:

- gross margin (before Stripe) and net margin (after)
- the subscription across 0–100% allowance utilisation
- each credit pack's net, since the fixed 30¢ hits small packs hardest
- **breakeven price** — below it, every subscriber who uses their whole
  allowance loses money, and heavy users are who an unlimited plan attracts

At the shipped defaults (30% markup, $24 allowance): gross 23.1%, packs net
17–20%, breakeven $19.32/month. A $29 Unlimited subscriber at full utilisation
nets 32%; at $24 they net 19%.

Stripe's rate is an input, defaulting to US standard 2.9% + 30¢. Set it to 4.4%
to see international cards.

The arithmetic is in `mywise/src/lib/margin.js` with 28 tests in
`mywise/src/lib/__tests__/margin.test.js` — including one that pins the
markup/margin distinction, so nobody "simplifies" it back into a bug.
