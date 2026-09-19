// src/lib/agentActivity.js
//
// What the agents are up to, in one sentence.
//
// The floating tracker and the phone's More sheet both need this, and they
// need to agree: a bubble saying "2 running" beside a menu saying "idle" is
// the kind of small contradiction that makes people stop trusting a status
// indicator altogether, and an indicator nobody trusts is worse than none.
//
// Pure, so the wording can be tested without mounting either of them.

/**
 * Summarise a list of agents.
 *
 * `_running` is set optimistically by useAgents when a run is kicked off, so
 * it can be true for an agent that is also inactive — someone running an
 * archived agent by hand. Running is counted across all of them, deliberately:
 * the question the indicator answers is "is something happening right now",
 * not "is something happening that I have also left switched on".
 */
export function summariseAgents(agents) {
  const list = Array.isArray(agents) ? agents : []

  const running = list.filter((a) => a?._running).length
  const active = list.filter((a) => a?.active).length
  const scheduled = list.filter((a) => a?.active && a?.trigger_type === 'schedule').length

  return {
    running,
    active,
    scheduled,
    total: list.length,
    busy: running > 0,
    label: activityLabel({ running, active, total: list.length }),
    detail: activityDetail({ running, active, scheduled }),
  }
}

/** The short form, for a chip or a bubble. */
export function activityLabel({ running, active, total }) {
  if (running > 0) return `${running} running`
  if (active > 0) return `${active} active`
  // "Idle" reads as broken when the real situation is that none have been set
  // up yet. They are different states and deserve different words.
  return total > 0 ? 'Idle' : 'No agents yet'
}

/** The longer form, for a row with space for it. */
export function activityDetail({ running, active, scheduled }) {
  if (running > 0) {
    return `${running} agent${running === 1 ? '' : 's'} working right now`
  }
  if (active > 0) {
    return scheduled > 0
      ? `${active} active · ${scheduled} on a schedule`
      : `${active} active, waiting to be asked`
  }
  return 'Nothing running'
}
