// src/hooks/useSections.js
//
// Sections: the named parts of one folder.
//
// A folder holds one finite piece of work; anything bigger than a weekend has
// stages inside it. "Kitchen remodel" is demolition, then plumbing, then
// tiling — and thirty loose tasks under one heading is a list you stop
// reading.
//
// A section belongs to exactly one folder and cannot move between them. That
// is enforced in the database, not here: see 20260920040000_task_sections.sql.

import { useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/components/common/WiseToaster'
import { taskKeys } from '@/hooks/useTasks'
import { isMissingSchema } from '@/lib/pendingMigration'

export const sectionKeys = {
  all: ['task_sections'],
  list: ['task_sections', 'list'],
}

const EMPTY = []
// A distinct array, so "no sections" and "sections do not exist on this
// database yet" are two different answers rather than one.
const MISSING = []

export function sectionErrorMessage(error, fallback) {
  const code = error?.code
  const msg = error?.message ?? ''
  if (code === '23505' || /duplicate key|already exists/i.test(msg)) {
    return 'That folder already has a section with that name.'
  }
  if (code === '23514' || /name_not_blank/.test(msg)) {
    return 'A section needs a name.'
  }
  if (isMissingSchema(error)) {
    return 'Sections need one more database migration (20260920040000_task_sections.sql) before they work.'
  }
  return fallback
}

/**
 * Every section the person has, across every folder.
 *
 * One query rather than one per folder. Somebody with a dozen folders of four
 * sections each has fifty rows of two columns; fetching them per folder would
 * mean a waterfall of requests every time the grouping changed.
 */
export function useSections() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const list = useQuery({
    queryKey: sectionKeys.list,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('task_sections')
        .select('id, project_id, name, sort_order')
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true })
      if (error) {
        if (isMissingSchema(error)) return MISSING
        throw error
      }
      return data ?? []
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  const sections = list.data ?? EMPTY

  /** project_id -> that folder's sections, in the order they were arranged. */
  const byProject = useMemo(() => {
    const map = new Map()
    for (const s of sections) {
      if (!map.has(s.project_id)) map.set(s.project_id, [])
      map.get(s.project_id).push(s)
    }
    return map
  }, [sections])

  const byId = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections])

  // Renaming a section changes a heading the task list is drawn from, and
  // deleting one changes which tasks are unsectioned — so both clear the task
  // lists as well as the section list.
  const refresh = () => {
    qc.invalidateQueries({ queryKey: sectionKeys.all })
    qc.invalidateQueries({ queryKey: taskKeys.all })
  }

  const createSection = useMutation({
    mutationFn: async ({ projectId, name, sortOrder }) => {
      const { data, error } = await supabase
        .from('task_sections')
        .insert({
          user_id: user.id,
          project_id: projectId,
          name: (name ?? '').trim(),
          sort_order: sortOrder ?? 0,
        })
        .select('id, project_id, name, sort_order')
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => refresh(),
    onError: (err) =>
      toast.error(sectionErrorMessage(err, `Could not add that section: ${err.message}`)),
  })

  const updateSection = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      if (typeof updates.name === 'string') updates.name = updates.name.trim()
      const { error } = await supabase.from('task_sections').update(updates).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => refresh(),
    onError: (err) => toast.error(sectionErrorMessage(err, 'Could not save that section')),
  })

  /**
   * Move a section up or down within its folder.
   *
   * Rewrites every sort_order in the folder rather than swapping two. Rows
   * created before ordering mattered all sit at 0, and swapping two zeroes
   * changes nothing — the arrow would simply not work, with no error.
   */
  const reorderSection = useMutation({
    mutationFn: async ({ projectId, id, direction }) => {
      const ordered = [...(byProject.get(projectId) ?? [])]
      const from = ordered.findIndex((s) => s.id === id)
      const to = from + (direction === 'up' ? -1 : 1)
      if (from < 0 || to < 0 || to >= ordered.length) return

      const [moved] = ordered.splice(from, 1)
      ordered.splice(to, 0, moved)

      for (let i = 0; i < ordered.length; i++) {
        if (ordered[i].sort_order === i) continue
        const { error } = await supabase
          .from('task_sections').update({ sort_order: i }).eq('id', ordered[i].id)
        if (error) throw error
      }
    },
    onSuccess: () => refresh(),
    onError: () => toast.error('Could not reorder the sections'),
  })

  // The tasks survive — section_id is ON DELETE SET NULL, and they keep their
  // folder. The confirmation says so.
  const deleteSection = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('task_sections').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      refresh()
      toast.success('Section removed — its tasks are still in the folder')
    },
    onError: () => toast.error('Could not remove that section'),
  })

  return {
    sections,
    byProject,
    byId,
    isLoading: list.isLoading,
    needsMigration: list.data === MISSING,
    createSection: createSection.mutate,
    createSectionAsync: createSection.mutateAsync,
    updateSection: updateSection.mutate,
    reorderSection: reorderSection.mutate,
    deleteSection: deleteSection.mutate,
    isSaving: createSection.isPending || updateSection.isPending,
  }
}
