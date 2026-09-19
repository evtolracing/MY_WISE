// src/lib/pricing.js
//
// Turning Stripe's numbers into something a person can compare.
//
// Everything here is pure and tested, for one reason: this page makes a
// promise about money. "Save 20%" that turns out to be 17% is not a rounding
// difference, it is a claim the company did not keep, and the person finds out
// at the moment they are handing over a card.
//
// Amounts are in the SMALLEST CURRENCY UNIT, exactly as Stripe reports them —
// cents for USD, pence for GBP. Never converted to a float before arithmetic:
// 19.99 * 12 is 239.88000000000002, and that is how a page ends up saying
// $239.88 while Stripe charges $239.88 and the saving is computed off a number
// that is neither.

/** Currencies with no minor unit. Yen has no "cents". */
const ZERO_DECIMAL = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga',
  'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
])

export function minorUnitsPer(currency) {
  return ZERO_DECIMAL.has((currency ?? 'usd').toLowerCase()) ? 1 : 100
}

/**
 * Money, the way it should read on a pricing card.
 *
 * Whole amounts lose their ".00" — "$99" is what a price looks like, "$99.00"
 * is what an invoice looks like, and this is a card not an invoice.
 */
export function formatPrice(amount, currency = 'usd', { cents = 'auto' } = {}) {
  if (amount == null || !Number.isFinite(amount)) return null
  const per = minorUnitsPer(currency)
  const value = amount / per

  const showCents = cents === 'always'
    ? true
    : cents === 'never'
      ? false
      : per !== 1 && amount % per !== 0

  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: (currency ?? 'usd').toUpperCase(),
      minimumFractionDigits: showCents ? 2 : 0,
      maximumFractionDigits: showCents ? 2 : 0,
    }).format(value)
  } catch {
    // An unknown currency code should not blank the page.
    return `${value.toFixed(showCents ? 2 : 0)} ${(currency ?? '').toUpperCase()}`.trim()
  }
}

/**
 * What an annual price works out at per month.
 *
 * Rounded to the nearest minor unit, and flagged when the rounding is not
 * exact, so the card can say "about" rather than stating a figure that does
 * not multiply back up to the annual price.
 */
export function monthlyEquivalent(annualAmount) {
  if (annualAmount == null || !Number.isFinite(annualAmount)) return null
  const exact = annualAmount / 12
  const rounded = Math.round(exact)
  return { amount: rounded, approximate: rounded * 12 !== annualAmount }
}

/**
 * The real saving from paying annually.
 *
 * Returns null rather than zero when there is nothing to claim — an annual
 * price that is not actually cheaper must produce no badge at all, not a
 * "Save 0%" one. Rounded DOWN, so the page can never overstate it: claiming
 * 20% and delivering 19.6% is the failure worth engineering against.
 */
export function annualSaving(monthlyAmount, annualAmount) {
  if (!Number.isFinite(monthlyAmount) || !Number.isFinite(annualAmount)) return null
  if (monthlyAmount <= 0 || annualAmount <= 0) return null

  const twelveMonths = monthlyAmount * 12
  const saved = twelveMonths - annualAmount
  if (saved <= 0) return null

  return {
    amount: saved,
    percent: Math.floor((saved / twelveMonths) * 100),
    twelveMonths,
  }
}

/**
 * Everything the card needs for one plan at one interval.
 *
 * `prices` is the shape stripe-prices returns: { plus: { month: {...},
 * year: {...} } }. A plan Stripe has no price for comes back as `available:
 * false` — the card then says pricing is unavailable rather than rendering a
 * confident-looking "$0".
 */
export function planPricing(prices, planKey, interval) {
  const forPlan = prices?.[planKey]
  const chosen = forPlan?.[interval]
  if (!chosen || !Number.isFinite(chosen.amount)) {
    return { available: false }
  }

  const currency = chosen.currency ?? 'usd'
  const monthly = forPlan.month
  const annual = forPlan.year

  const saving = monthly && annual
    ? annualSaving(monthly.amount, annual.amount)
    : null

  if (interval === 'year') {
    const per = monthlyEquivalent(chosen.amount)
    return {
      available: true,
      currency,
      // The big number is the per-month figure even on the annual tab: people
      // compare plans per month, and showing $499 beside $49 makes annual look
      // like a different product rather than a cheaper way to buy this one.
      headline: formatPrice(per.amount, currency),
      headlineApproximate: per.approximate,
      unit: '/month',
      // The amount actually charged, said plainly underneath. Hiding it is how
      // a pricing page becomes a complaint.
      billedAs: `${formatPrice(chosen.amount, currency)} billed yearly`,
      saving,
    }
  }

  return {
    available: true,
    currency,
    headline: formatPrice(chosen.amount, currency),
    headlineApproximate: false,
    unit: '/month',
    billedAs: null,
    saving,
  }
}

/**
 * The best saving across all plans, for the toggle's badge.
 *
 * The lowest of them, not the highest: a badge reading "save 20%" next to a
 * toggle is read as a promise about whichever plan the person then picks, and
 * the smallest is the only number true of all of them.
 */
export function bestAnnualSaving(prices) {
  const percents = Object.values(prices ?? {})
    .map((p) => (p?.month && p?.year ? annualSaving(p.month.amount, p.year.amount) : null))
    .filter(Boolean)
    .map((s) => s.percent)

  if (percents.length === 0) return null
  return Math.min(...percents)
}
