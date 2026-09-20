// src/hooks/useTaskProposals.js
//
// Asking WISE what the tasks are, and then writing down the ones you kept.
//
// Two halves, deliberately separate.
//
// GENERATING costs money and goes to the wise-actions edge function, where the
// credit check lives. Nothing about it touches the person's data.
//
// APPLYING costs nothing and goes to apply_task_proposals(), a single database
// call. It is not done with a loop of inserts from here for two reasons: a
// half-applied proposal after a dropped connection leaves nobody able to say
// which half, and the proposal has been out to a browser and back, so
// ownership of the goal and milestone has to be re-checked somewhere that
// cannot be edited in devtools.

import { useState, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'
import { goalKeys } from '@/hooks/useGoals'
import { taskKeys } from '@/hooks/useTasks'

/** Where a proposal came from, which the task rows record. */
export const ORIGIN = {
  breakdown: 'wise_breakdown',
  suggestion: 'wise_suggestion',
  chat: 'wise_chat',
}

async function callWiseActions(body) {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) throw new Error('Not signed in')

  const res = await fetch(
    `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/wise-actions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    },
  )

  const payload = await res.json().catch(() => ({}))

  if (!res.ok) {
    // The two the person can do something about get their own words. Anything
    // else is a bug and should say so rather than pretending otherwise.
    if (payload.error === 'out_of_credits') throw new Error('You are out of credits.')
    if (payload.error === 'quota_exceeded') throw new Error('You have used this month\'s WISE actions.')
    if (payload.error === 'no_model_configured') {
      throw new Error('No AI model is configured. An admin needs to set one.')
    }
    throw new Error(payload.error ? `${payload.error}` : `Request failed (${res.status})`)
  }

  return payload
}

export function useTaskProposals() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const [loading, setLoading] = useState(false)
  // { title, summary, tasks[], goal_id, milestone_id, suggestion_id? } | null
  const [proposal, setProposal] = useState(null)

  const reset = useCallback(() => setProposal(null), [])

  /** Break a goal or a milestone into tasks. Proposes; does not create. */
  const breakdown = useCallback(async ({ goalId, milestoneId }) => {
    if (!user) { toast.error('Please sign in first'); return }
    if (!goalId && !milestoneId) return

    setLoading(true)
    try {
      const { proposal: p } = await callWiseActions({ mode: 'breakdown', goalId, milestoneId })

      if (!p?.tasks?.length) {
        // Not an error. The model can legitimately have nothing useful to add
        // to a goal that is already fully broken down, and saying "failed"
        // would send someone hunting for a problem that is not there.
        toast.info('WISE did not find anything to add here.')
        return
      }
      setProposal({ ...p, origin: ORIGIN.breakdown })
    } catch (err) {
      console.error('[useTaskProposals] breakdown', err)
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }, [user])

  /** The free-text bar in the header. */
  const runInstruction = useCallback(async (instruction) => {
    if (!instruction?.trim()) return
    if (!user) { toast.error('Please sign in first'); return }

    setLoading(true)
    try {
      const { result } = await callWiseActions({ mode: 'instruction', instruction: instruction.trim() })

      if (!result?.tasks?.length) {
        toast.info('WISE did not turn that into any tasks. Try being more specific.')
        return
      }
      setProposal({
        title: instruction.trim(),
        summary: result.summary,
        tasks: result.tasks,
        goal_id: null,
        milestone_id: null,
        origin: ORIGIN.chat,
      })
    } catch (err) {
      console.error('[useTaskProposals] runInstruction', err)
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }, [user])

  /**
   * Write the kept tasks down.
   *
   * `tasks` is what the person edited, not what the model said — the sheet
   * hands back its own state, so a corrected title or date is what lands.
   */
  const apply = useCallback(async ({ tasks, goalId, milestoneId, suggestionId, origin }) => {
    const list = (tasks ?? []).filter((t) => t?.title?.trim())
    if (!list.length) { toast.error('Nothing selected'); return null }

    const toastId = toast.loading(`Adding ${list.length} task${list.length === 1 ? '' : 's'}…`)
    try {
      const { data, error } = await supabase.rpc('apply_task_proposals', {
        p_tasks: list.map((t) => ({
          title: t.title,
          description: t.description || null,
          priority: t.priority || 'medium',
          due_date: t.due_date || null,
          estimated_minutes: t.estimated_minutes ?? null,
          life_area_id: t.life_area_id || null,
        })),
        p_goal_id: goalId ?? null,
        p_milestone_id: milestoneId ?? null,
        p_suggestion_id: suggestionId ?? null,
        p_origin: origin ?? ORIGIN.breakdown,
      })
      if (error) throw error

      const n = Array.isArray(data) ? data.length : 0
      toast.success(`Added ${n} task${n === 1 ? '' : 's'}`, { id: toastId })

      // Goals too, not just tasks: applying against a milestone can complete
      // it, and a completed milestone moves the goal's progress bar. Leaving
      // the goal list stale means the number the person is watching does not
      // move until they navigate away and back.
      qc.invalidateQueries({ queryKey: taskKeys.all })
      qc.invalidateQueries({ queryKey: goalKeys.all })
      qc.invalidateQueries({ queryKey: ['wise_suggestions'] })

      setProposal(null)
      return data
    } catch (err) {
      console.error('[useTaskProposals] apply', err)
      toast.error(`Could not add the tasks: ${err.message}`, { id: toastId })
      return null
    }
  }, [qc])

  return { loading, proposal, setProposal, breakdown, runInstruction, apply, reset }
}
