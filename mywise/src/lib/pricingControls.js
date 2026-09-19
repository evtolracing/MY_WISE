// src/lib/pricingControls.js
//
// The small amount of logic behind an editable price control.
//
// Pulled out of the component because it is the part that can be wrong with
// money: what counts as a valid percentage, what a half-typed one means, and
// what the number actually does to a bill. A component can be eyeballed; this
// can be asserted.
//
// Everything here works in PERCENTAGE POINTS (30 means 30%), because that is
// what `billing_settings.markup_pct` stores and what the person typing is
// thinking in. `margin.js` works in fractions. Mixing the two renders 3000%,
// so the conversion happens in exactly one place: `toFraction`.

import { marginFromMarkup } from './margin'

/** The most anyone should be able to set by accident. */
export const MAX_MARKUP_PCT = 500

export const toFraction = (pct) => Number(pct) / 100

/**
 * Read what someone has typed so far.
 *
 * An empty box is NOT zero. Treating it as zero means that for the instant
 * between clearing the field and typing a new number, every preview on screen
 * says you are selling at cost — which is alarming, and worse, is a state a
 * save button must never be enabled in.
 */
export function parsePercent(raw) {
  const text = String(raw ?? '').trim()
  if (text === '') return { valid: false, empty: true, value: null, reason: 'empty' }

  // Tolerate what people actually type: a trailing %, a comma decimal, spaces.
  const cleaned = text.replace(/%$/, '').replace(',', '.').trim()
  const n = Number(cleaned)

  if (!Number.isFinite(n)) return { valid: false, empty: false, value: null, reason: 'not_a_number' }
  if (n < 0) return { valid: false, empty: false, value: n, reason: 'negative' }
  if (n > MAX_MARKUP_PCT) return { valid: false, empty: false, value: n, reason: 'too_high' }

  // Two decimal places: markup_pct is NUMERIC(6,2), so more would be silently
  // rounded by the database and the screen would disagree with the invoice.
  return { valid: true, empty: false, value: Math.round(n * 100) / 100, reason: null }
}

export const REASON_TEXT = {
  empty: 'Enter a percentage.',
  not_a_number: 'That is not a number.',
  negative: 'A markup cannot be negative — use 0 to bill at cost.',
  too_high: `That is over ${MAX_MARKUP_PCT}%. If you mean it, set it in the database.`,
}

/** Only save when the value is good AND different. */
export function isDirty(typed, saved) {
  const p = parsePercent(typed)
  if (!p.valid) return false
  return p.value !== Number(saved)
}

/**
 * What this markup does to one turn.
 *
 * Deliberately takes a real cost in micros rather than a made-up number, so
 * the preview moves when the chat model changes. A markup is an abstraction;
 * "this turn goes from 10c to 13c" is not.
 */
export function previewTurn(costMicros, markupPct) {
  const cost = Number(costMicros) || 0
  const p = parsePercent(markupPct)
  if (!p.valid) return null

  // CEIL, matching apply_markup() in SQL. Rounding down here would show a
  // number a cent below what the customer is actually charged.
  const billed = Math.ceil(cost * (1 + p.value / 100))
  return {
    cost,
    billed,
    profit: billed - cost,
    // margin.js works in fractions; this is the one place that converts.
    margin: marginFromMarkup(toFraction(p.value)),
  }
}

/**
 * How much one change moves the bill, as a percentage of the old bill.
 *
 * The question anyone actually has before pressing save: "how much more are
 * people about to pay?" Going 30% -> 40% is not a 10% price rise, it is 7.7%.
 */
export function priceChange(fromPct, toPct) {
  const a = parsePercent(fromPct)
  const b = parsePercent(toPct)
  if (!a.valid || !b.valid) return null
  const before = 1 + a.value / 100
  const after = 1 + b.value / 100
  return (after - before) / before
}

// ─── Tier multipliers (normalised mode) ──────────────────────────────────────

export const TIERS = ['frontier', 'standard', 'fast']

/**
 * Validate the three multipliers together.
 *
 * Zero or missing is the dangerous value: a tier multiplier of 0 bills that
 * whole class of work at nothing, and nobody notices until the month closes.
 * Out-of-order multipliers are allowed but flagged — charging more for a fast
 * model than a frontier one is probably a typo, but it is not impossible that
 * someone means it.
 */
export function parseMultipliers(raw) {
  const out = {}
  const errors = {}

  for (const tier of TIERS) {
    const n = Number(String(raw?.[tier] ?? '').trim())
    if (!Number.isFinite(n)) errors[tier] = 'Not a number'
    else if (n <= 0) errors[tier] = 'Must be above zero — a 0 bills this tier at nothing'
    else if (n > 10) errors[tier] = 'Over 10x the reference rate'
    else out[tier] = Math.round(n * 1000) / 1000
  }

  const valid = Object.keys(errors).length === 0
  const outOfOrder = valid && !(out.frontier >= out.standard && out.standard >= out.fast)

  return { valid, values: valid ? out : null, errors, outOfOrder }
}
