// src/lib/cronLabel.js
//
// Saying a schedule out loud.
//
// This lived inside AgentCard as a local lookup, which meant the Dashboard —
// the other place an agent's schedule is shown — had no way to reach it. The
// Dashboard rendered `Schedule: ${agent.schedule}` instead, against a legacy
// column the app has never written to, so every scheduled agent on the
// Dashboard read the literal words "Schedule: null".
//
// One list, both places.

/** The presets the Agents form offers, spelled out. */
const KNOWN = {
  '0 7 * * *':    'Every day at 7:00 AM',
  '0 8 * * *':    'Every day at 8:00 AM',
  '0 20 * * *':   'Every day at 8:00 PM',
  '0 8 * * 1-5':  'Weekdays at 8:00 AM',
  '0 18 * * 0':   'Sundays at 6:00 PM',
  '0 9 * * 1':    'Every Monday at 9:00 AM',
}

/**
 * A human sentence for a cron expression, or the expression itself.
 *
 * Deliberately only covers the presets. Generating English for an arbitrary
 * cron is a small library's worth of work and gets it subtly wrong at the
 * edges, and showing someone the expression they typed is more honest than
 * showing them a paraphrase that might not match it.
 *
 * (An example of such an expression is not written out here: a stepped field
 * contains the two characters that end a block comment, which closed this one
 * early and turned the rest of the file into a syntax error the build
 * reported as "invalid JS syntax" on the closing brace.)
 */
export function describeCron(cron) {
  if (!cron) return 'No schedule set'
  return KNOWN[cron] ?? cron
}
