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
import { projectKeys, useProjects } from '@/hooks/useProjects'
import { useSections } from '@/hooks/useSections'
import { isMissingSchema } from '@/lib/pendingMigration'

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

  // Both are cached queries keyed by name, so the three places that mount this
  // hook share one fetch rather than making three. They are here because
  // applying a proposal can CREATE the folder WISE suggested, and creating it
  // through the same mutation the folder form uses means one set of rules
  // about trimming, duplicate names and what the toast says.
  const { projects, createProjectAsync } = useProjects()
  const { byProject: sectionsByProject, createSectionAsync } = useSections()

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

  // `runInstruction` lived here: the header bar's free text, sent to
  // wise-actions' `instruction` mode, answered with a list of proposed tasks.
  // Both it and the mode are gone. The bar now talks to the `chat` function,
  // which can answer a question, create a goal or an event, and remember what
  // was said a moment ago — none of which a task proposer could do.
  //
  // Left here it would have posted `mode: 'instruction'` to a function that
  // no longer serves it, and surfaced `unknown_mode: instruction` as a toast.

  /**
   * The folder these tasks go in, making it first if that is what was chosen.
   *
   * Looked up by name before creating, so pressing Add twice — or having made
   * the folder in another tab while reading the proposal — reuses the folder
   * rather than failing on the unique index. A folder that cannot be made
   * THROWS rather than returning null: filing the tasks loose after the person
   * asked for a new folder is a quiet substitution, and eight tasks in the
   * wrong place is harder to undo than pressing Add again.
   */
  const ensureFolder = useCallback(async (name) => {
    const wanted = name.trim().toLowerCase()
    const existing = projects.find((p) => p.name.trim().toLowerCase() === wanted)
    if (existing) return existing.id

    const row = await createProjectAsync({ name: name.trim() })
    return row.id
  }, [projects, createProjectAsync])

  const ensureSection = useCallback(async (projectId, name) => {
    const wanted = name.trim().toLowerCase()
    const mine = sectionsByProject.get(projectId) ?? []
    const existing = mine.find((s) => s.name.trim().toLowerCase() === wanted)
    if (existing) return existing.id

    const row = await createSectionAsync({
      projectId,
      name: name.trim(),
      sortOrder: mine.length,
    })
    return row.id
  }, [sectionsByProject, createSectionAsync])

  /**
   * Write the kept tasks down.
   *
   * `tasks` is what the person edited, not what the model said — the sheet
   * hands back its own state, so a corrected title or date is what lands. The
   * folder is the same: WISE proposes it, the sheet may have changed it, and
   * what arrives here is the answer.
   */
  const apply = useCallback(async ({
    tasks, goalId, milestoneId, suggestionId, origin,
    projectId = null, sectionId = null, newFolderName = null, newSectionName = null,
  }) => {
    const list = (tasks ?? []).filter((t) => t?.title?.trim())
    if (!list.length) { toast.error('Nothing selected'); return null }

    const toastId = toast.loading(`Adding ${list.length} task${list.length === 1 ? '' : 's'}…`)
    try {
      // Before the tasks, and deliberately. If the folder cannot be made, the
      // proposal stays open with every edit intact and nothing has been
      // written — rather than a list of tasks in the wrong place and a folder
      // to go and make by hand.
      let folderId = projectId
      if (newFolderName?.trim()) folderId = await ensureFolder(newFolderName)

      let sectionOf = folderId ? sectionId : null
      if (folderId && newSectionName?.trim()) {
        sectionOf = await ensureSection(folderId, newSectionName)
      }

      const args = {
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
      }

      let { data, error } = await supabase.rpc('apply_task_proposals', {
        ...args,
        p_project_id: folderId,
        p_section_id: sectionOf,
      })

      // A database that has not run 20260920050000 has a five-argument
      // apply_task_proposals, and PostgREST answers the seven-argument call
      // with "could not find the function". Adding the tasks unfiled is much
      // better than refusing to add them at all — but it is NOT what was
      // asked for, so it is said out loud rather than passed off as success.
      let unfiled = false
      if (error && folderId && isMissingSchema(error)) {
        unfiled = true
        console.warn('[useTaskProposals] apply_task_proposals has no folder arguments yet')
        ;({ data, error } = await supabase.rpc('apply_task_proposals', args))
      }
      if (error) throw error

      const n = Array.isArray(data) ? data.length : 0
      const added = `Added ${n} task${n === 1 ? '' : 's'}`
      if (unfiled) {
        toast.error(
          `${added}, but not into the folder — your database needs migration `
          + '20260920050000_proposal_folders.sql.',
          { id: toastId },
        )
      } else {
        toast.success(added, { id: toastId })
      }

      // Goals too, not just tasks: applying against a milestone can complete
      // it, and a completed milestone moves the goal's progress bar. Leaving
      // the goal list stale means the number the person is watching does not
      // move until they navigate away and back.
      qc.invalidateQueries({ queryKey: taskKeys.all })
      qc.invalidateQueries({ queryKey: goalKeys.all })
      qc.invalidateQueries({ queryKey: ['wise_suggestions'] })
      // And the folder counts: eight tasks just landed in one, and the chip
      // beside its name is read off project_progress rather than off the list.
      qc.invalidateQueries({ queryKey: projectKeys.all })

      setProposal(null)
      return data
    } catch (err) {
      console.error('[useTaskProposals] apply', err)
      toast.error(`Could not add the tasks: ${err.message}`, { id: toastId })
      return null
    }
  }, [qc, ensureFolder, ensureSection])

  return { loading, proposal, setProposal, breakdown, apply, reset }
}
