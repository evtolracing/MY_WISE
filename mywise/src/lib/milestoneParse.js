// src/lib/milestoneParse.js
//
// Reading a list of milestones out of whatever the model actually said.
//
// The old code was `JSON.parse(full.replace(/```json|```/g, '').trim())`, with
// no try/catch, and the call site deleted the goal's existing milestones
// BEFORE the insert. So an answer that opened with "Sure! Here are five
// milestones:" threw — after the delete — and the goal was left with none at
// all. Asking for JSON in prose gets JSON most of the time; this is about the
// rest of the time.
//
// The real fix is tool calling, which is what the new wise-actions function
// uses. This path still goes through the chat function's free-text stream, so
// it needs to be forgiving. Pure, so every shape below is a test rather than
// something discovered in production.

/** Anything that is punctuation, numbering or a bullet at the start of a line. */
const LEADING_MARKER = /^\s*(?:[-*•–—]|\d+[.)]|\(\d+\))\s*/

function tidy(value) {
  if (typeof value !== 'string') return null
  const s = value
    .replace(LEADING_MARKER, '')
    // Models like to wrap a title in quotes when it was meant to be a string
    // in an array they forgot to build.
    .replace(/^["'`]+|["'`,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) return null
  // A whole paragraph is not a milestone title. Cut rather than reject: the
  // first clause is nearly always the actual checkpoint.
  return s.length > 200 ? `${s.slice(0, 197).trimEnd()}…` : s
}

function fromArray(arr) {
  const out = []
  for (const item of arr) {
    // Tolerates both ["Title"] and [{ title: "Title" }], because it returns
    // one or the other depending on the day.
    const raw = typeof item === 'string' ? item
      : (item && typeof item === 'object' ? (item.title ?? item.name ?? item.milestone) : null)
    const t = tidy(raw)
    if (t) out.push(t)
  }
  return out
}

/**
 * Milestone titles from a model's reply. Never throws; returns [] when there
 * is nothing usable, which the caller must treat as a failure rather than as
 * an empty list.
 */
export function parseMilestoneList(text, max = 12) {
  if (typeof text !== 'string' || !text.trim()) return []

  // 1. The happy path, and the fenced-code version of it.
  const unfenced = text.replace(/```(?:json)?/gi, '').trim()
  try {
    const parsed = JSON.parse(unfenced)
    if (Array.isArray(parsed)) return dedupe(fromArray(parsed)).slice(0, max)
    // { milestones: [...] } happens about as often as the bare array.
    if (parsed && typeof parsed === 'object') {
      for (const key of ['milestones', 'items', 'list', 'steps']) {
        if (Array.isArray(parsed[key])) return dedupe(fromArray(parsed[key])).slice(0, max)
      }
    }
  } catch {
    // Prose around the JSON, or no JSON at all. Both handled below.
  }

  // 2. An array embedded in a sentence. Greedy to the LAST bracket, so a
  //    nested array inside the list does not truncate it.
  const first = unfenced.indexOf('[')
  const last = unfenced.lastIndexOf(']')
  if (first !== -1 && last > first) {
    try {
      const parsed = JSON.parse(unfenced.slice(first, last + 1))
      if (Array.isArray(parsed)) {
        const out = dedupe(fromArray(parsed))
        if (out.length) return out.slice(0, max)
      }
    } catch { /* fall through to the line reader */ }
  }

  // 3. No JSON at all: a numbered or bulleted list, which is what a model
  //    gives you when it decides prose is friendlier.
  const lines = unfenced.split('\n')
  const bulleted = []
  for (const line of lines) {
    if (!LEADING_MARKER.test(line)) continue
    const t = tidy(line)
    // Skip the "Here are the milestones:" line if it happens to be bulleted,
    // and anything that is clearly a sentence about the list.
    if (t && !/^here (are|is)\b/i.test(t)) bulleted.push(t)
  }
  return dedupe(bulleted).slice(0, max)
}

function dedupe(list) {
  const seen = new Set()
  const out = []
  for (const t of list) {
    const key = t.toLowerCase().replace(/[^a-z0-9]+/g, '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(t)
  }
  return out
}
