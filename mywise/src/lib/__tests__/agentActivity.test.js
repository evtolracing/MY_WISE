import { describe, it, expect } from 'vitest'
import { summariseAgents, activityLabel, activityDetail } from '@/lib/agentActivity'

const agent = (over = {}) => ({ active: true, trigger_type: 'manual', ...over })

describe('summariseAgents', () => {
  it('counts running, active and scheduled separately', () => {
    const s = summariseAgents([
      agent({ _running: true }),
      agent({ trigger_type: 'schedule' }),
      agent({ active: false }),
    ])
    expect(s.running).toBe(1)
    expect(s.active).toBe(2)
    expect(s.scheduled).toBe(1)
    expect(s.busy).toBe(true)
  })

  it('counts a running agent even when it is switched off', () => {
    // Someone running an archived agent by hand. The question this answers is
    // "is something happening right now", not "is something happening that I
    // have also left switched on".
    const s = summariseAgents([agent({ active: false, _running: true })])
    expect(s.running).toBe(1)
    expect(s.active).toBe(0)
    expect(s.busy).toBe(true)
  })

  it('survives nothing at all', () => {
    for (const input of [undefined, null, [], 'nonsense']) {
      const s = summariseAgents(input)
      expect(s.running).toBe(0)
      expect(s.busy).toBe(false)
    }
  })

  it('ignores a null in the list rather than throwing', () => {
    expect(() => summariseAgents([null, agent()])).not.toThrow()
    expect(summariseAgents([null, agent()]).active).toBe(1)
  })
})

describe('activityLabel', () => {
  it('leads with what is happening now', () => {
    expect(activityLabel({ running: 2, active: 5, total: 5 })).toBe('2 running')
  })

  it('falls back to what is switched on', () => {
    expect(activityLabel({ running: 0, active: 3, total: 4 })).toBe('3 active')
  })

  it('distinguishes idle from never set up', () => {
    // "Idle" over an empty list reads as something being broken. They are
    // different states and deserve different words.
    expect(activityLabel({ running: 0, active: 0, total: 3 })).toBe('Idle')
    expect(activityLabel({ running: 0, active: 0, total: 0 })).toBe('No agents yet')
  })
})

describe('activityDetail', () => {
  it('says one agent, not 1 agents', () => {
    expect(activityDetail({ running: 1, active: 1, scheduled: 0 }))
      .toBe('1 agent working right now')
    expect(activityDetail({ running: 3, active: 3, scheduled: 0 }))
      .toBe('3 agents working right now')
  })

  it('mentions the schedule only when there is one', () => {
    expect(activityDetail({ running: 0, active: 2, scheduled: 1 })).toMatch(/on a schedule/)
    expect(activityDetail({ running: 0, active: 2, scheduled: 0 })).toMatch(/waiting to be asked/)
  })

  it('says nothing is running when nothing is', () => {
    expect(activityDetail({ running: 0, active: 0, scheduled: 0 })).toBe('Nothing running')
  })
})
