// src/hooks/useLifeAreas.js
//
// The permanent buckets: Work, Health, Family, and whatever else a person
// divides their life into. Distinct from folders, which are finite pieces of
// work — see hooks/useProjects.js.
//
// Six of these are created at signup by a database trigger. Until now that was
// the whole story: there was no screen anywhere to rename one, add one or
// remove one, so everybody had the same six for ever and anyone whose life did
// not divide that way simply left the field blank. The mutations below are
// what Settings uses to fix that.

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { db, supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/components/common/WiseToaster'

export const lifeAreaKeys = { all: ['life_areas'] }

/**
 * A life area's name is unique per person, case-insensitively — there is an
 * index enforcing it. Say so in words rather than showing the index name.
 */
export function lifeAreaErrorMessage(error, fallback) {
  const code = error?.code
  const msg = error?.message ?? ''
  if (code === '23505' || /duplicate key|already exists/i.test(msg)) {
    return 'You already have a life area with that name.'
  }
  return fallback
}

export function useLifeAreas() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: lifeAreaKeys.all,
    queryFn: async () => {
      const { data, error } = await db.lifeAreas.list()
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    // Was Infinity, on the reasoning that life areas rarely change. True until
    // there was a screen that changes them — after which a rename would not
    // show up until the tab was reloaded.
    staleTime: 60_000,
  })

  // Renaming or recolouring an area changes how tasks, goals, habits, events
  // and folders are labelled everywhere, so each write clears all of them
  // rather than trying to work out which screens are affected.
  const refresh = () => {
    qc.invalidateQueries({ queryKey: lifeAreaKeys.all })
    for (const key of [['tasks'], ['goals'], ['habits'], ['events'], ['projects']]) {
      qc.invalidateQueries({ queryKey: key })
    }
  }

  const createArea = useMutation({
    mutationFn: async (data) => {
      const { data: row, error } = await db.lifeAreas.create({
        user_id:    user.id,
        name:       (data.name ?? '').trim(),
        color:      data.color || '#D4AF52',
        icon:       data.icon || '◆',
        sort_order: data.sort_order ?? 0,
      })
      if (error) throw error
      return row
    },
    onSuccess: () => { refresh(); toast.success('Life area added') },
    onError: (err) =>
      toast.error(lifeAreaErrorMessage(err, `Could not add it: ${err.message}`)),
  })

  const updateArea = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      if (typeof updates.name === 'string') updates.name = updates.name.trim()
      const { data, error } = await db.lifeAreas.update(id, updates)
      if (error) throw error
      return data
    },
    onSuccess: () => refresh(),
    onError: (err) =>
      toast.error(lifeAreaErrorMessage(err, 'Could not save that life area')),
  })

  // Every column pointing at life_areas is ON DELETE SET NULL, so this
  // unassigns rather than destroying anything. The confirmation says so.
  const deleteArea = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('life_areas').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      refresh()
      toast.success('Life area removed — nothing filed under it was deleted')
    },
    onError: () => toast.error('Could not remove that life area'),
  })

  return {
    lifeAreas: query.data ?? [],
    isLoading: query.isLoading,
    createArea: createArea.mutate,
    updateArea: updateArea.mutate,
    deleteArea: deleteArea.mutate,
    isSaving:   createArea.isPending || updateArea.isPending || deleteArea.isPending,
  }
}
