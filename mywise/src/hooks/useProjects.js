// src/hooks/useProjects.js
//
// Folders.
//
// A project is a finite piece of work — "Kitchen remodel", "Q4 launch" —
// as distinct from a life area, which is a permanent part of your life and is
// shared with goals, habits, events and every analytics rollup. A task can sit
// in both, either, or neither.
//
// The counts beside each folder come from the project_progress view rather
// than from counting rows in the browser, because the task list the browser
// holds is filtered: whatever is on screen is not the folder's contents, and a
// sidebar that says "3" when the folder holds forty is worse than no number.

import { useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/components/common/WiseToaster'
import { taskKeys } from '@/hooks/useTasks'
import { isMissingSchema } from '@/lib/pendingMigration'

export const projectKeys = {
  all:      ['projects'],
  list:     (includeArchived) => ['projects', 'list', !!includeArchived],
  progress: ['projects', 'progress'],
}

const EMPTY = []

// A distinct empty array, so "no folders" and "folders do not exist on this
// database yet" are two different answers rather than one.
const MISSING = []

/**
 * Postgres reports a duplicate name as a unique-violation on an index whose
 * name means nothing to anybody. Turn the two failures a person can actually
 * cause into sentences; leave everything else alone rather than mislabelling
 * an unrelated error as a naming problem.
 */
export function folderErrorMessage(error, fallback) {
  const code = error?.code
  const msg = error?.message ?? ''
  if (code === '23505' || /duplicate key|already exists/i.test(msg)) {
    return 'You already have a folder with that name.'
  }
  if (code === '23514' || /projects_name_not_blank/.test(msg)) {
    return 'A folder needs a name.'
  }
  // The database has not run the projects migration. Worth its own sentence:
  // 'relation "projects" does not exist' is a true thing to say and a useless
  // one, and this is the error anybody sees on the very first folder they try
  // to make after the code ships ahead of the migration.
  if (isMissingSchema(error)) {
    return 'Folders need one more database migration (20260920030000_projects.sql) before they work.'
  }
  return fallback
}

export function useProjects({ includeArchived = false } = {}) {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const list = useQuery({
    queryKey: projectKeys.list(includeArchived),
    queryFn: async () => {
      let q = supabase
        .from('projects')
        .select('*, life_areas(id, name, color, icon)')
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true })

      if (!includeArchived) q = q.eq('status', 'active')

      const { data, error } = await q
      if (error) {
        // A database that has not run 20260920030000 is not a fault to throw
        // on — it is a state the UI has to be able to describe. Thrown, the
        // Tasks page just shows an empty folder row reading "None yet", which
        // is indistinguishable from having made no folders and sends somebody
        // round in circles making one that cannot save.
        if (isMissingSchema(error)) return MISSING
        throw error
      }
      return data ?? []
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  const progress = useQuery({
    queryKey: projectKeys.progress,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('project_progress')
        .select('project_id, total, done, open, overdue')
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: 30_000,
  })

  /** project_id -> {total, done, open, overdue}, so a lookup is not a scan. */
  const progressById = useMemo(() => {
    const map = new Map()
    for (const row of progress.data ?? []) map.set(row.project_id, row)
    return map
  }, [progress.data])

  // Folders are read in four places and written in one. Rather than each
  // mutation guessing which caches to touch, every write invalidates both
  // folder queries and the task lists — a task's folder chip is stale the
  // moment a folder is renamed.
  const refresh = () => {
    qc.invalidateQueries({ queryKey: projectKeys.all })
    qc.invalidateQueries({ queryKey: taskKeys.all })
  }

  const createProject = useMutation({
    mutationFn: async (data) => {
      const { data: row, error } = await supabase
        .from('projects')
        .insert({
          user_id:      user.id,
          name:         (data.name ?? '').trim(),
          description:  data.description?.trim() || null,
          color:        data.color || '#D4AF52',
          icon:         data.icon || '📁',
          life_area_id: data.life_area_id || null,
          target_date:  data.target_date || null,
          sort_order:   data.sort_order ?? 0,
        })
        .select('*, life_areas(id, name, color, icon)')
        .single()
      if (error) throw error
      return row
    },
    onSuccess: (row) => {
      refresh()
      toast.success(`Folder “${row.name}” created`)
    },
    onError: (err) =>
      toast.error(folderErrorMessage(err, `Could not create the folder: ${err.message}`)),
  })

  const updateProject = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      if (typeof updates.name === 'string') updates.name = updates.name.trim()
      const { data, error } = await supabase
        .from('projects')
        .update(updates)
        .eq('id', id)
        .select('*, life_areas(id, name, color, icon)')
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => refresh(),
    onError: (err) =>
      toast.error(folderErrorMessage(err, 'Could not save the folder')),
  })

  // Archiving is the gentle version of deleting and is what the UI offers
  // first: the folder leaves the sidebar, every task inside it is untouched
  // and still says which folder it is in.
  const archiveProject = useMutation({
    mutationFn: async ({ id, archived = true }) => {
      const { error } = await supabase
        .from('projects')
        .update({ status: archived ? 'archived' : 'active' })
        .eq('id', id)
      if (error) throw error
      return archived
    },
    onSuccess: (archived) => {
      refresh()
      toast.success(archived ? 'Folder archived' : 'Folder restored')
    },
    onError: (err, vars) =>
      toast.error(folderErrorMessage(
        err,
        vars?.archived === false ? 'Could not restore the folder' : 'Could not archive the folder',
      )),
  })

  // The tasks survive — project_id is ON DELETE SET NULL. The confirmation
  // dialog says so, because "delete folder" reads like "delete everything in
  // it" to most people and being wrong in that direction is unrecoverable.
  const deleteProject = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('projects').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      refresh()
      toast.success('Folder deleted — its tasks are still in your list')
    },
    onError: () => toast.error('Could not delete the folder'),
  })

  return {
    projects:    list.data ?? EMPTY,
    isLoading:   list.isLoading,
    isError:     list.isError,
    /** True when the projects migration has not been applied to this database. */
    needsMigration: list.data === MISSING,
    progressById,
    createProject:  createProject.mutate,
    updateProject:  updateProject.mutate,
    // The async pair, for the form: it has to know whether the save actually
    // landed before it closes and throws the half-filled fields away.
    createProjectAsync: createProject.mutateAsync,
    updateProjectAsync: updateProject.mutateAsync,
    archiveProject: archiveProject.mutate,
    deleteProject:  deleteProject.mutate,
    isSaving:       createProject.isPending || updateProject.isPending,
  }
}
