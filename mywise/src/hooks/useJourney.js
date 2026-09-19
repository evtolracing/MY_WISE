// src/hooks/useJourney.js
//
// Paths, missions and the knowledge base.

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { invokeFunction } from '@/lib/functions'
import { toast } from '@/lib/toast'

// ─── Paths ────────────────────────────────────────────────────────────────────

export function usePaths() {
  const { user } = useAuthStore()

  return useQuery({
    queryKey: ['paths', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('spiritual_paths')
        // path_shares comes along so the UI can show which paths are publicly
        // readable. A revocable link you cannot see is not revocable in
        // practice — the button previously rendered "not shared" on every page
        // load, however many live links existed.
        .select('*, path_steps(*), path_shares(token, revoked_at, expires_at, view_count)')
        .order('created_at', { ascending: false })
      if (error) throw error

      // Steps come back in whatever order Postgres felt like. A path whose
      // days render 3, 1, 2 is not a journey.
      const live = (sh) =>
        !sh.revoked_at && (!sh.expires_at || new Date(sh.expires_at) > new Date())

      return (data ?? []).map((p) => ({
        ...p,
        path_steps: [...(p.path_steps ?? [])].sort((a, b) => a.day - b.day),
        shareToken: (p.path_shares ?? []).find(live)?.token ?? null,
      }))
    },
  })
}

export function useActivePath() {
  const { data, ...rest } = usePaths()
  return {
    ...rest,
    data: (data ?? []).find((p) => p.status === 'active') ?? null,
    all: data ?? [],
  }
}

export function usePathActions() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['paths'] })

  const completeStep = useMutation({
    mutationFn: async ({ stepId, note, journalEntryId }) => {
      const { data, error } = await supabase.rpc('complete_path_step', {
        target_step: stepId,
        entry_id: journalEntryId ?? null,
        step_note: note ?? null,
      })
      if (error) throw error
      return data?.[0] ?? null
    },
    onSuccess: (result) => {
      invalidate()
      if (result?.path_status === 'completed') {
        toast.success('You finished the path. Well walked.')
      }
    },
    onError: (e) => toast.error(e.message),
  })

  const setStatus = useMutation({
    mutationFn: async ({ pathId, status }) => {
      const patch = { status }
      // Starting a paused path should not reset the clock, but a path that
      // never started needs a start date the first time it runs.
      if (status === 'active') patch.started_at = new Date().toISOString()
      if (status === 'completed') patch.completed_at = new Date().toISOString()
      const { error } = await supabase.from('spiritual_paths').update(patch).eq('id', pathId)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const createPath = useMutation({
    mutationFn: async ({ title, theme, intention, days = 7 }) => {
      const { data: path, error } = await supabase
        .from('spiritual_paths')
        .insert({
          user_id: user.id,
          title, theme: theme ?? null, intention: intention ?? null,
          total_days: days, origin: 'user', status: 'active',
          started_at: new Date().toISOString(),
        })
        .select()
        .single()
      if (error) throw error

      // Empty days, ready to fill. A path with no steps would render as a
      // finished one, which is a strange way to begin.
      const steps = Array.from({ length: days }, (_, i) => ({
        path_id: path.id, day: i + 1, title: `Day ${i + 1}`,
      }))
      const { error: stepErr } = await supabase.from('path_steps').insert(steps)
      if (stepErr) {
        await supabase.from('spiritual_paths').delete().eq('id', path.id)
        throw stepErr
      }
      return path
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const updateStep = useMutation({
    mutationFn: async ({ stepId, ...patch }) => {
      const { error } = await supabase.from('path_steps').update(patch).eq('id', stepId)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const deletePath = useMutation({
    mutationFn: async (pathId) => {
      const { error } = await supabase.from('spiritual_paths').delete().eq('id', pathId)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  return { completeStep, setStatus, createPath, updateStep, deletePath }
}

// ─── Missions ─────────────────────────────────────────────────────────────────

export function useMissions() {
  const { user } = useAuthStore()

  return useQuery({
    queryKey: ['missions', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('spiritual_missions')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
  })
}

export function useMissionActions() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['missions'] })

  const create = useMutation({
    mutationFn: async (mission) => {
      const { data, error } = await supabase
        .from('spiritual_missions')
        .insert({ ...mission, user_id: user.id, origin: 'user' })
        .select().single()
      if (error) throw error
      return data
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const setStatus = useMutation({
    mutationFn: async ({ id, status }) => {
      const { error } = await supabase
        .from('spiritual_missions')
        .update({
          status,
          completed_at: status === 'done' ? new Date().toISOString() : null,
        })
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('spiritual_missions').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  return { create, setStatus, remove }
}

// ─── Knowledge base ───────────────────────────────────────────────────────────

export function useKnowledgeSources() {
  const { user } = useAuthStore()

  return useQuery({
    queryKey: ['knowledge-sources', user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('knowledge_sources')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    // An import moves pending → indexing → ready on the server, so the list
    // has to keep looking while anything is mid-flight.
    refetchInterval: (query) =>
      (query.state.data ?? []).some((s) => s.status === 'indexing' || s.status === 'pending')
        ? 3000 : false,
  })
}

export function useKnowledgeActions() {
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: ['knowledge-sources'] })

  const estimate = useMutation({
    mutationFn: (body) => invokeFunction('knowledge-import', { ...body, estimateOnly: true }),
    onError: (e) => toast.error(e.message),
  })

  const importSource = useMutation({
    mutationFn: (body) => invokeFunction('knowledge-import', body),
    onSuccess: (res) => {
      invalidate()
      // A paste is queued like any upload now, so it is no longer finished when
      // this returns. Saying "ready" here would be a lie for anything longer
      // than a psalm, and the job row is what actually reports progress.
      qc.invalidateQueries({ queryKey: ['knowledge-jobs'] })
      toast.info(`${res.title} is being indexed — you can close this.`)
    },
    onError: (e) => toast.error(e.message),
  })

  const search = useMutation({
    mutationFn: (body) => invokeFunction('knowledge-search', body),
    onError: (e) => toast.error(e.message),
  })

  const remove = useMutation({
    mutationFn: async (id) => {
      // Chunks cascade from the source, so one delete is enough.
      const { error } = await supabase.from('knowledge_sources').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })

  return { estimate, importSource, search, remove }
}
