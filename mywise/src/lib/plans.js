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
  byok: {
    key: 'byok',
    name: 'Bring your own key',
    tagline: 'Your provider, your key, your bill.',
  },
}

// The ladder people climb. BYOK is deliberately NOT on it: it is a different
// arrangement rather than more of the same, so ranking it would make some
// comparison somewhere claim it is an upgrade or a downgrade from a plan it
// cannot be measured against.
export const PLAN_ORDER = ['free', 'plus', 'pro', 'pro_unlimited']

/** Every plan that can be bought, in the order the pricing page shows them. */
export const PURCHASABLE_PLANS = [...PLAN_ORDER.slice(1), 'byok']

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

/**
 * What each plan is FOR, in sentences.
 *
 * Separate from PLAN_FEATURES on purpose. That table answers "how many agent
 * runs does Pro get" — a question someone asks once they have already decided
 * to compare. This answers "what would I be able to do", which is the question
 * they actually have first, and a table of numbers does not answer it.
 *
 * Nothing here invents a capability. Every line maps to a row of PLAN_FEATURES
 * or to something the app demonstrably does; `planCopyMatchesFeatures` in the
 * tests is what keeps it that way when the limits change.
 */
export const PLAN_COPY = {
  free: {
    summary:
      'Everything you need to run your own life — tasks, goals, habits, a journal, ' +
      'the calendar, and your spiritual practice. WISE is there to ask, in small doses.',
    points: [
      'Tasks, goals, habits, journal and calendar — no limits on any of them',
      '25 questions a month to WISE',
      'Your spiritual journey: paths, prayer list, daily rhythm, readings',
      'One text in the knowledge base — enough for a whole Bible',
      'Import 3 documents a month',
      'A month of history in Analytics',
    ],
    catch: 'No agents, no calendar sync, and WISE runs out partway through a busy week.',
  },

  plus: {
    summary:
      'For when you have started relying on it. WISE answers six times as often, agents ' +
      'run errands in the background, and your calendar stays in step with Google.',
    points: [
      'Everything in Free',
      '150 questions a month — six times as many',
      '3 agents, running up to 30 times a day',
      'Google Calendar sync, both ways',
      '5 texts in the knowledge base, 25 document imports a month',
      'Six months of history',
      'Top up with more credit whenever you want',
    ],
    catch: 'Standard model. Pro is where WISE gets noticeably sharper.',
  },

  pro: {
    summary:
      'The frontier model, and enough of it to work alongside you all day. This is the ' +
      'version people mean when they say the assistant is doing real work.',
    points: [
      'Everything in Plus',
      'The frontier model — better reasoning, longer memory, fewer mistakes',
      '500 questions a month',
      '10 agents, up to 100 runs a day',
      '20 texts in the knowledge base, 100 imports a month',
      'Complete analytics history',
      'Webhooks, for wiring WISE into whatever else you use',
    ],
    catch: 'A fixed monthly credit. Heavy weeks can still reach the end of it.',
  },

  pro_unlimited: {
    summary:
      'Twice the credit, and nothing stops when it runs low — usage simply keeps going ' +
      'and you top up when you choose. For people whose work depends on it.',
    points: [
      'Everything in Pro',
      'Double the monthly credit',
      'Messages, agent runs and imports draw on credit rather than a monthly cap',
      '50 agents',
      '50 texts in the knowledge base',
      'Top up any time, at cost plus the standard margin',
    ],
    catch: null,
  },

  byok: {
    summary:
      'Connect your own Anthropic, OpenAI, OpenRouter or Gemini key and WISE runs on it. ' +
      'You pay your provider directly for usage, and us only for the app.',
    points: [
      'Connect your own API key in Integrations',
      'Any model your provider offers — chosen by you, per surface',
      'No message cap and no agent-run cap from us',
      '10 agents, Google Calendar sync and webhooks',
      'Full analytics history',
      'Your key is encrypted and never shown again, not even to you',
    ],
    catch:
      'You pay your provider for every message. Nothing works until a key is added, and a ' +
      'model without tool calling cannot change anything in WISE.',
  },
}

/**
 * The one line under a plan's name on the card.
 *
 * Short enough to read at a glance on a phone, where four cards stack and
 * nobody reads the third paragraph of the second one.
 */
export function planHeadline(key) {
  return PLANS[key]?.tagline ?? ''
}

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
