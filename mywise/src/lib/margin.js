// src/lib/margin.js
//
// Unit economics. Pure functions, no React, no I/O — so they can be tested,
// and so the same arithmetic backs both the calculator and any later report.
//
// Money is in micros (millionths of a dollar) to match the billing tables.
// Rates are plain fractions: 0.30 is 30%, not 30.
//
// THE DISTINCTION THIS MODULE EXISTS TO ENFORCE:
//   markup is measured against COST     — price = cost × (1 + markup)
//   margin is measured against REVENUE  — margin = (price − cost) / price
// A 30% markup is a 23.1% margin. Conflating them overstates profit by a third.

export const MICROS = 1_000_000

/** Stripe standard US card pricing. Editable — international cards are 4.4%. */
export const DEFAULT_STRIPE = {
  pct: 0.029,
  fixedMicros: 300_000,   // 30¢
}

// ─── Markup vs margin ─────────────────────────────────────────────────────────

/** Gross margin implied by a markup. 0.30 markup -> 0.2308 margin. */
export function marginFromMarkup(markup) {
  const m = Number(markup)
  if (!Number.isFinite(m) || m <= -1) return 0
  return m / (1 + m)
}

/** The markup needed to achieve a target margin. 0.30 margin -> 0.4286 markup. */
export function markupForMargin(margin) {
  const m = Number(margin)
  if (!Number.isFinite(m) || m >= 1) return Infinity
  return m / (1 - m)
}

/** What we pay Anthropic for a given amount of billed value. */
export function costForBilled(billedMicros, markup) {
  const m = Number(markup)
  if (!Number.isFinite(m) || m <= -1) return billedMicros
  return Math.round(Number(billedMicros) / (1 + m))
}

export function billedForCost(costMicros, markup) {
  return Math.ceil(Number(costMicros) * (1 + Number(markup)))
}

// ─── Stripe ───────────────────────────────────────────────────────────────────

export function stripeFeeMicros(revenueMicros, stripe = DEFAULT_STRIPE) {
  if (revenueMicros <= 0) return 0
  return Math.round(Number(revenueMicros) * stripe.pct) + stripe.fixedMicros
}

// ─── A credit pack ────────────────────────────────────────────────────────────
// The customer pays $X and receives $X of billed value, so our cost is
// X / (1 + markup) and the margin is entirely in the markup.

export function packEconomics(revenueMicros, markup, stripe = DEFAULT_STRIPE) {
  const revenue = Number(revenueMicros)
  const cost    = costForBilled(revenue, markup)
  const gross   = revenue - cost
  const fee     = stripeFeeMicros(revenue, stripe)
  const net     = gross - fee

  return {
    revenueMicros: revenue,
    costMicros: cost,
    grossMicros: gross,
    stripeMicros: fee,
    netMicros: net,
    grossMargin: revenue > 0 ? gross / revenue : 0,
    netMargin:   revenue > 0 ? net / revenue : 0,
  }
}

// ─── A subscription ───────────────────────────────────────────────────────────
// The included allowance is a COST CEILING on the base fee: a subscriber who
// uses all of it costs us allowance / (1 + markup) in Anthropic spend.
// `utilization` is 0–1 of the included allowance consumed.

export function subscriptionEconomics({
  priceMicros,
  allowanceMicros,
  utilization = 1,
  markup,
  stripe = DEFAULT_STRIPE,
}) {
  const price = Number(priceMicros)
  const used  = Number(allowanceMicros) * Math.max(0, Math.min(1, utilization))
  const cost  = costForBilled(used, markup)
  const fee   = stripeFeeMicros(price, stripe)
  const net   = price - cost - fee

  return {
    priceMicros: price,
    usedMicros: Math.round(used),
    costMicros: cost,
    stripeMicros: fee,
    netMicros: net,
    netMargin: price > 0 ? net / price : 0,
  }
}

/**
 * The monthly price at which a subscriber who uses their whole allowance earns
 * exactly nothing. Price below this and every heavy user loses money — and
 * heavy users are who an unlimited plan attracts.
 */
export function breakevenPriceMicros({
  allowanceMicros,
  markup,
  stripe = DEFAULT_STRIPE,
}) {
  const cost = costForBilled(allowanceMicros, markup)
  // price = cost + fixed + price*pct  ->  price = (cost + fixed) / (1 - pct)
  return Math.ceil((cost + stripe.fixedMicros) / (1 - stripe.pct))
}

/**
 * Blended monthly net for a cohort: a subscription plus some expected top-up
 * spend. Top-ups are where a metered plan actually makes its money, because
 * they carry no allowance liability.
 */
export function blendedMonthly({
  priceMicros,
  allowanceMicros,
  utilization = 1,
  topUpMicros = 0,
  markup,
  stripe = DEFAULT_STRIPE,
}) {
  const sub = subscriptionEconomics({ priceMicros, allowanceMicros, utilization, markup, stripe })
  const top = topUpMicros > 0
    ? packEconomics(topUpMicros, markup, stripe)
    : { revenueMicros: 0, netMicros: 0, costMicros: 0, stripeMicros: 0 }

  const revenue = sub.priceMicros + top.revenueMicros
  const net     = sub.netMicros + top.netMicros

  return {
    revenueMicros: revenue,
    costMicros: sub.costMicros + top.costMicros,
    stripeMicros: sub.stripeMicros + top.stripeMicros,
    netMicros: net,
    netMargin: revenue > 0 ? net / revenue : 0,
  }
}

// ─── Markup actually retained ─────────────────────────────────────────────────
//
// The billing engine applies the markup exactly: bill = cost × (1 + markup), so
// the intended profit is always markup × cost. Stripe is what erodes it, and it
// erodes it unevenly — the percentage part scales with the transaction but the
// 30¢ does not. On small transactions you keep noticeably less than you set.

/**
 * The markup you actually keep on a transaction after Stripe, expressed the
 * same way the setting is: as a fraction of cost.
 * Set 30% on a $10 pack and you keep 22.3%.
 */
export function retainedMarkup(revenueMicros, markup, stripe = DEFAULT_STRIPE) {
  const cost = costForBilled(revenueMicros, markup)
  if (cost <= 0) return 0
  const kept = (revenueMicros - cost) - stripeFeeMicros(revenueMicros, stripe)
  return kept / cost
}

/**
 * The markup to SET so that, after Stripe, you retain `targetMarkup` of cost on
 * a transaction of this size.
 *
 *   revenue − cost − (revenue·pct + fixed) = target · cost,  cost = revenue/(1+m)
 *   =>  1 + m = (1 + target) · revenue / (revenue·(1 − pct) − fixed)
 */
export function markupToRetain(targetMarkup, revenueMicros, stripe = DEFAULT_STRIPE) {
  const denom = revenueMicros * (1 - stripe.pct) - stripe.fixedMicros
  if (denom <= 0) return Infinity     // the fee alone exceeds the transaction
  return ((1 + targetMarkup) * revenueMicros) / denom - 1
}

/** Smallest transaction that clears the fixed fee at all, at this markup. */
export function minViableRevenueMicros(markup, stripe = DEFAULT_STRIPE) {
  const grossRate = marginFromMarkup(markup)      // gross profit per $ of revenue
  if (grossRate <= stripe.pct) return Infinity
  return Math.ceil(stripe.fixedMicros / (grossRate - stripe.pct))
}

// ─── Formatting ───────────────────────────────────────────────────────────────

export function pct(fraction, digits = 1) {
  if (!Number.isFinite(fraction)) return '—'
  return `${(fraction * 100).toFixed(digits)}%`
}

export function usd(micros, digits = 2) {
  return `$${(Number(micros ?? 0) / MICROS).toFixed(digits)}`
}
