import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '@/components/common/WiseToaster'
import { goalKeys } from '@/hooks/useGoals'
import { taskKeys } from '@/hooks/useTasks'

// ─── useWiseActions ───────────────────────────────────────────────────────────
// Takes a natural-language instruction, sends it to the wise-actions edge
// function, and returns structured items for user review before saving.
// ──────────────────────────────────────────────────────────────────────────────
export function useWiseActions() {
  const { user } = useAuthStore()
  const qc       = useQueryClient()

  const [loading,     setLoading]     = useState(false)
  const [result,      setResult]      = useState(null)
  // result shape: { goals:[], tasks:[], milestones:[], events:[], instruction:'' }

  // ── Send instruction to AI ──────────────────────────────────────────────
  async function runAction(instruction) {
    if (!instruction?.trim()) return
    if (!user) { toast.error('Please sign in first'); return }

    setLoading(true)
    setResult(null)

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Not authenticated')

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/wise-actions`,
        {
          method:  'POST',
          headers: {
            'Content-Type':  'application/json',
            Authorization:   `Bearer ${token}`,
          },
          body: JSON.stringify({ instruction: instruction.trim() }),
        },
      )

      if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new Error(`AI action failed (${res.status}): ${body}`)
      }

      const { result: items } = await res.json()
      const goals      = items?.goals      ?? []
      const tasks      = items?.tasks      ?? []
      const milestones = items?.milestones ?? []
      const events     = items?.events     ?? []

      const total = goals.length + tasks.length + milestones.length + events.length
      if (total === 0) {
        toast.info('WISE didn\'t generate any items for that instruction. Try being more specific.')
        return
      }

      setResult({ goals, tasks, milestones, events, instruction })
    } catch (err) {
      console.error('[useWiseActions] runAction error:', err)
      toast.error(`WISE action failed: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }

  // ── Save selected items to DB ───────────────────────────────────────────
  async function confirmAction({ selectedGoals, selectedTasks, selectedMilestones, selectedEvents, lifeAreaMap }) {
    const total = selectedGoals.length + selectedTasks.length + selectedMilestones.length + selectedEvents.length
    if (total === 0) { toast.error('Nothing selected'); return }

    const toastId = toast.loading(`Creating ${total} item${total !== 1 ? 's' : ''}…`)
    try {
      // ── Goals ─────────────────────────────────────────────────────────
      if (selectedGoals.length) {
        const rows = selectedGoals.map((g) => ({
          user_id:      user.id,
          title:        g.title,
          description:  g.description || null,
          target_date:  g.target_date  || null,
          life_area_id: lifeAreaMap[g.life_area] ?? null,
          status:       'active',
          progress:     0,
        }))
        const { error } = await supabase.from('goals').insert(rows)
        if (error) throw error
        qc.invalidateQueries({ queryKey: goalKeys.all })
      }

      // ── Tasks ─────────────────────────────────────────────────────────
      if (selectedTasks.length) {
        const rows = selectedTasks.map((t) => ({
          user_id:      user.id,
          title:        t.title,
          description:  t.description || null,
          due_date:     t.due_date    || null,
          priority:     t.priority    || 'medium',
          status:       'todo',
          life_area_id: lifeAreaMap[t.life_area] ?? null,
        }))
        const { error } = await supabase.from('tasks').insert(rows)
        if (error) throw error
        qc.invalidateQueries({ queryKey: taskKeys.all })
      }

      // ── Milestones ────────────────────────────────────────────────────
      if (selectedMilestones.length) {
        // Group milestones by goal_name, then find/match goal IDs
        const byGoal = {}
        for (const ms of selectedMilestones) {
          const key = ms.goal_name || 'Unknown'
          if (!byGoal[key]) byGoal[key] = []
          byGoal[key].push(ms)
        }

        for (const [goalName, milestones] of Object.entries(byGoal)) {
          // Try to find the goal by title
          const { data: goals } = await supabase
            .from('goals')
            .select('id')
            .ilike('title', `%${goalName}%`)
            .limit(1)

          const goalId = goals?.[0]?.id
          if (!goalId) {
            console.warn(`[useWiseActions] Goal not found for milestones: "${goalName}"`)
            continue
          }

          // Get current max sort_order
          const { data: existing } = await supabase
            .from('goal_milestones')
            .select('sort_order')
            .eq('goal_id', goalId)
            .order('sort_order', { ascending: false })
            .limit(1)

          const baseOrder = (existing?.[0]?.sort_order ?? 0) + 1

          const rows = milestones.map((ms, i) => ({
            goal_id:    goalId,
            user_id:    user.id,
            title:      ms.title,
            completed:  false,
            sort_order: ms.sort_order ?? (baseOrder + i),
          }))
          const { error } = await supabase.from('goal_milestones').insert(rows)
          if (error) throw error
        }
        qc.invalidateQueries({ queryKey: goalKeys.all })
      }

      // ── Events ────────────────────────────────────────────────────────
      if (selectedEvents.length) {
        const rows = selectedEvents.map((e) => ({
          user_id:     user.id,
          title:       e.title,
          description: e.description || null,
          start_at:    e.start_at,
          end_at:      e.end_at,
          all_day:     e.all_day ?? false,
          source:      'wise_ai',
        }))
        const { error } = await supabase.from('events').insert(rows)
        if (error) throw error
        qc.invalidateQueries({ queryKey: ['events'] })
      }

      const parts = []
      if (selectedGoals.length)      parts.push(`${selectedGoals.length} goal${selectedGoals.length !== 1 ? 's' : ''}`)
      if (selectedTasks.length)      parts.push(`${selectedTasks.length} task${selectedTasks.length !== 1 ? 's' : ''}`)
      if (selectedMilestones.length) parts.push(`${selectedMilestones.length} milestone${selectedMilestones.length !== 1 ? 's' : ''}`)
      if (selectedEvents.length)     parts.push(`${selectedEvents.length} event${selectedEvents.length !== 1 ? 's' : ''}`)

      toast.success(`Created ${parts.join(' + ')}`, { id: toastId })
      reset()
    } catch (err) {
      console.error('[useWiseActions] confirmAction error:', err)
      toast.error(`Import failed: ${err.message}`, { id: toastId })
    }
  }

  function reset() {
    setResult(null)
    setLoading(false)
  }

  return { loading, result, runAction, confirmAction, reset }
}
