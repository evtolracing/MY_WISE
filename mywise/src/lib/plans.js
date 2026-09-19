// src/lib/plans.js
//
// Presentation-side plan metadata. These numbers MIRROR plan_limits() in SQL;
// they do not enforce anything. The database and the edge functions enforce.
//
// Money is in MICROS everywhere: millionths of a dollar. $1 = 1_000_000.
// Never introduce a float dollar value into billing code — format at the edge,
// compare and store as integers.

export const MICROS_PER_DOLLAR = 1_000_000

export const PLANS = {
  free: {
    key: 'free',
    name: 'Free',
    tagline: 'Run your life by hand, for nothing.',
  },
  plus: {
    key: 'plus',
    name: 'Plus',
    tagline: 'Agents, sync, and room to actually use it.',
    // Price lives in Stripe. Never hardcode an amount here — a number in the
    // bundle that disagrees with what Stripe charges is a support ticket at
    // best and a chargeback at worst.
    highlight: 'Most popular',
  },
  pro: {
    key: 'pro',
    name: 'Pro',
    tagline: 'WISE does the work with you.',
  },
  pro_unlimited: {
    key: 'pro_unlimited',
    name: 'Pro Unlimited',
    tagline: 'Double the credit, and it never stops.',
    // Price lives in Stripe. Never hardcode an amount here.
    highlight: 'Best value',
  },
}

export const PLAN_ORDER = ['free', 'plus', 'pro', 'pro_unlimited']

/**
 * Rank, for "is this an upgrade?".
 *
 * Mirrors plan_rank() in SQL. String comparison would be wrong in a way that
 * looks right: 'plus' < 'pro' alphabetically by luck, but 'pro_unlimited'
 * sorting after 'pro' is also luck, and the next tier name breaks it.
 */
export const PLAN_RANK = Object.fromEntries(PLAN_ORDER.map((p, i) => [p, i]))

export function isUpgrade(from, to) {
  const a = PLAN_RANK[from], b = PLAN_RANK[to]
  if (a === undefined || b === undefined) return false
  return b > a
}

/** The next tier up, or null at the top. */
export function nextPlan(plan) {
  const i = PLAN_RANK[plan]
  if (i === undefined) return PLAN_ORDER[1]
  return PLAN_ORDER[i + 1] ?? null
}

/**
 * Comparison rows. `limit` names the key in entitlements.limits so a row can
 * show live usage against the real value.
 */
export const PLAN_FEATURES = [
  { label: 'Tasks, goals, habits, journal', limit: null,                         free: 'Unlimited', plus: 'Unlimited',  pro: 'Unlimited',   pro_unlimited: 'Unlimited' },
  { label: 'Included AI credit',            limit: 'monthly_credit_micros',      free: '—',          plus: 'Half of Pro', pro: 'Standard',   pro_unlimited: '2× Pro' },
  { label: 'WISE chat messages',            limit: 'chat_messages_per_month',    free: '25 / month', plus: '150 / month', pro: '500 / month', pro_unlimited: 'Credit-based' },
  { label: 'Top up when you run out',       limit: 'may_purchase_credits',       free: '—',          plus: 'Yes',        pro: '—',           pro_unlimited: 'Yes' },
  { label: 'Agents',                        limit: 'agents_max',                 free: '—',          plus: '3',          pro: '10',          pro_unlimited: '50' },
  { label: 'Agent runs',                    limit: 'agent_runs_per_day',         free: '—',          plus: '30 / day',   pro: '100 / day',   pro_unlimited: 'Credit-based' },
  { label: 'Google Calendar sync',          limit: 'google_calendar_sync',       free: '—',          plus: 'Yes',        pro: 'Yes',         pro_unlimited: 'Yes' },
  { label: 'Document import',               limit: 'document_imports_per_month', free: '3 / month',  plus: '25 / month', pro: '100 / month', pro_unlimited: 'Credit-based' },
  { label: 'Analytics history',             limit: 'analytics_history_days',     free: '30 days',    plus: '180 days',   pro: 'Full',        pro_unlimited: 'Full' },
  { label: 'AI model',                      limit: 'model_tier',                 free: 'Standard',   plus: 'Standard',   pro: 'Frontier',    pro_unlimited: 'Frontier' },
  { label: 'Webhooks',                      limit: 'webhooks',                   free: '—',          plus: '—',          pro: 'Yes',         pro_unlimited: 'Yes' },
]

/** Usage meters shown to non-metered plans, in display order. */
export const USAGE_METERS = [
  { metric: 'chat_messages',    limitKey: 'chat_messages_per_month',    label: 'WISE messages',    period: 'this month' },
  { metric: 'agent_runs',       limitKey: 'agent_runs_per_day',         label: 'Agent runs',       period: 'today' },
  { metric: 'document_imports', limitKey: 'document_imports_per_month', label: 'Document imports', period: 'this month' },
]

// ─── Money formatting ─────────────────────────────────────────────────────────

export function isUnlimited(value) {
  return value === null || value === undefined
}

/**
 * Format micros as money. Small balances get more decimal places, because
 * "$0.00 left" when you have 4/10ths of a cent reads as a bug.
 */
export function formatMicros(micros, { precise = false } = {}) {
  const n = Number(micros ?? 0)
  const dollars = n / MICROS_PER_DOLLAR
  if (precise || (Math.abs(dollars) > 0 && Math.abs(dollars) < 0.01)) {
    return `$${dollars.toFixed(4)}`
  }
  return `$${dollars.toFixed(2)}`
}

export function dollarsToMicros(dollars) {
  return Math.round(Number(dollars) * MICROS_PER_DOLLAR)
}

export function microsToDollars(micros) {
  return Number(micros ?? 0) / MICROS_PER_DOLLAR
}

// ─── Meters ───────────────────────────────────────────────────────────────────

export function usageFraction(used, quota) {
  if (isUnlimited(quota) || quota === 0) return 0
  return Math.min(used / quota, 1)
}

export function formatQuota(quota) {
  return isUnlimited(quota) ? 'Unlimited' : String(quota)
}

/**
 * How much of the credit for this period is gone, 0–1. Purchased credit is
 * excluded on purpose: the bar shows the monthly allowance, and topped-up
 * credit is reported as a separate figure.
 */
export function creditFraction(balance) {
  if (!balance?.allowance_micros) return 0
  return Math.min(Number(balance.allowance_used_micros ?? 0) / Number(balance.allowance_micros), 1)
}

/**
 * Rough days of credit left at the current burn rate. Returns null when there
 * is not enough of a period elapsed to say anything honest.
 */
export function daysOfCreditLeft(balance, dayOfMonth = new Date().getDate()) {
  const used = Number(balance?.allowance_used_micros ?? 0)
  const left = Number(balance?.total_left_micros ?? 0)
  if (dayOfMonth < 3 || used <= 0 || left <= 0) return null
  const perDay = used / dayOfMonth
  if (perDay <= 0) return null
  return Math.floor(left / perDay)
}

// ─── Errors ───────────────────────────────────────────────────────────────────

export function isUpgradeError(error) {
  if (!error) return false
  const text = `${error.message ?? ''} ${error.hint ?? ''} ${error.details ?? ''}`
  return /upgrade_required|available on MY WISE Pro|Your plan allows/i.test(text)
}

/** The 402 shapes the edge functions return. */
export function isCreditError(payload) {
  return payload?.error === 'out_of_credits' || payload?.error === 'spend_cap_reached'
}
