import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'
import { parseMilestoneList } from '@/lib/milestoneParse'
import { withSchemaFallback } from '@/lib/pendingMigration'

// Warned once per page load rather than on every refetch. A console line every
// thirty seconds is how a useful warning becomes noise people filter out.
let warnedAboutMilestoneColumns = false

export const goalKeys = {
  all:    ['goals'],
  list:   (filters) => ['goals', 'list', filters],
  detail: (id)      => ['goals', 'detail', id],
}

// ─── useGoals ─────────────────────────────────────────────────────────────────
export function useGoals(filters = {}) {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: goalKeys.list(filters),
    queryFn: async () => {
      // `auto_completed` arrives with the task-proposals migration and says
      // whether a milestone was ticked by its tasks or by a person. It is a
      // label on a row — but PostgREST does not skip a column it has never
      // heard of, it rejects the whole query with a 400. Naming it
      // unconditionally meant that between deploying this code and running
      // the migration, the Goals page rendered nothing at all.
      const base = 'id, title, completed, completed_at, sort_order'
      const build = (milestoneCols) => {
        let q = supabase
          .from('goals')
          .select(`
            *,
            life_areas(id, name, color, icon),
            milestones:goal_milestones(${milestoneCols})
          `)
          .order('created_at', { ascending: false })
        if (filters.status) q = q.eq('status', filters.status)
        return q
      }

      const { data } = await withSchemaFallback({
        preferred: () => build(`${base}, auto_completed`),
        fallback:  () => build(base),
        onFallback: () => {
          if (warnedAboutMilestoneColumns) return
          warnedAboutMilestoneColumns = true
          console.warn(
            '[useGoals] goal_milestones.auto_completed is missing — run the ' +
            '20260919020000_task_proposals migration. Goals still work; the ' +
            '"done by its tasks" label is hidden until then.',
          )
        },
      })

      return (data ?? []).map((g) => ({
        ...g,
        milestones: (g.milestones ?? []).sort((a, b) => a.sort_order - b.sort_order),
      }))
    },
    enabled: !!user,
    staleTime: 30_000,
    retry: 2,
  })

  // ── Create goal ─────────────────────────────────────────────────────────
  const createGoal = useMutation({
    mutationFn: async (data) => {
      const { data: goal, error } = await supabase
        .from('goals')
        .insert({
          user_id:       user.id,
          title:         data.title,
          description:   data.description ?? null,
          life_area_id:  data.life_area_id ?? null,
          target_date:   data.target_date ?? null,
          status:        'active',
          progress:      0,
          target_value:  data.target_value ?? null,
          current_value: data.current_value ?? null,
          unit:          data.unit ?? null,
        })
        .select('*, life_areas(id, name, color, icon)')
        .single()
      if (error) throw error

      // Create initial milestones if provided
      if (data.milestones?.length) {
        await supabase.from('goal_milestones').insert(
          data.milestones.map((m, i) => ({
            goal_id:    goal.id,
            user_id:    user.id,
            title:      m,
            sort_order: i,
          }))
        )
      }

      return goal
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: goalKeys.all })
      toast.success('Goal created')
    },
    onError: (err) => toast.error(`Failed: ${err.message}`),
  })

  // ── Update goal ─────────────────────────────────────────────────────────
  const updateGoal = useMutation({
    mutationFn: async ({ id, milestones, ...updates }) => {
      // Only send known goal columns — strip form-only fields
      const { msInput: _msInput, ...goalFields } = updates
      const { data, error } = await supabase
        .from('goals')
        .update({ ...goalFields, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single()
      if (error) throw error

      // Sync milestones: insert any new titles not already in goal_milestones
      if (milestones?.length) {
        const { data: existing } = await supabase
          .from('goal_milestones')
          .select('title, sort_order')
          .eq('goal_id', id)

        const existingTitles = new Set((existing ?? []).map((m) => m.title.toLowerCase()))
        const maxOrder = Math.max(-1, ...(existing ?? []).map((m) => m.sort_order ?? 0))

        const newOnes = milestones
          .filter((t) => !existingTitles.has(t.toLowerCase()))
          .map((title, i) => ({ goal_id: id, user_id: user.id, title, sort_order: maxOrder + 1 + i }))

        if (newOnes.length) {
          await supabase.from('goal_milestones').insert(newOnes)
        }
      }

      return data
    },
    onMutate: async ({ id, milestones: _ms, msInput: _ms2, ...updates }) => {
      // Strip form-only fields from optimistic update to avoid corrupting cache
      const prev = qc.getQueryData(goalKeys.list(filters))
      qc.setQueryData(goalKeys.list(filters), (old = []) =>
        old.map((g) => (g.id === id ? { ...g, ...updates } : g))
      )
      return { prev }
    },
    onError: (_, __, ctx) => qc.setQueryData(goalKeys.list(filters), ctx?.prev),
    onSuccess: () => qc.invalidateQueries({ queryKey: goalKeys.all }),
  })

  // ── Delete goal ─────────────────────────────────────────────────────────
  const deleteGoal = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('goals').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: goalKeys.all })
      toast.success('Goal deleted')
    },
  })

  // ── Toggle milestone ────────────────────────────────────────────────────
  const toggleMilestone = useMutation({
    mutationFn: async ({ milestoneId, completed }) => {
      const { data, error } = await supabase
        .from('goal_milestones')
        .update({
          completed,
          completed_at: completed ? new Date().toISOString() : null,
        })
        .eq('id', milestoneId)
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: goalKeys.all }),
  })

  // ── Add milestone ───────────────────────────────────────────────────────
  const addMilestone = useMutation({
    mutationFn: async ({ goalId, title }) => {
      // Get current max sort_order
      const { data: existing } = await supabase
        .from('goal_milestones')
        .select('sort_order')
        .eq('goal_id', goalId)
        .order('sort_order', { ascending: false })
        .limit(1)

      const nextOrder = (existing?.[0]?.sort_order ?? -1) + 1

      const { data, error } = await supabase
        .from('goal_milestones')
        .insert({ goal_id: goalId, user_id: user.id, title, sort_order: nextOrder })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: goalKeys.all }),
  })

  // ── AI: generate milestones for a goal ──────────────────────────────────
  const generateMilestones = useMutation({
    mutationFn: async ({ goalId, goalTitle, count = 5 }) => {
      const { data: { session } } = await supabase.auth.getSession()

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/chat`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization:  `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            messages: [{
              role: 'user',
              content: `Create ${count} milestone checkpoints for achieving this goal. Each milestone should be a measurable, concrete achievement. Return ONLY a JSON array of strings: "${goalTitle}"`,
            }],
            context: {},
          }),
        }
      )

      const reader  = res.body.getReader()
      const decoder = new TextDecoder()
      let   full    = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue
          try {
            const ev = JSON.parse(line.slice(6))
            if (ev.type === 'text') full += ev.delta
          } catch {
            // A keep-alive or partial SSE chunk; nothing to parse yet.
          }
        }
      }

      const titles = parseMilestoneList(full)
      if (titles.length === 0) {
        // Nothing usable came back. Throwing here rather than deleting first
        // is the whole point: the old code parsed, then deleted, then
        // inserted — so a reply that was not bare JSON threw AFTER the delete
        // and left the goal with no milestones at all.
        throw new Error('WISE did not return a usable list of milestones. Try again.')
      }

      // Delete old milestones and insert new ones. Only now that there is
      // something to replace them with.
      await supabase.from('goal_milestones').delete().eq('goal_id', goalId)
      const { error } = await supabase.from('goal_milestones').insert(
        titles.map((title, i) => ({ goal_id: goalId, user_id: user.id, title, sort_order: i }))
      )
      if (error) throw error
      return titles
    },
    onSuccess: (titles) => {
      qc.invalidateQueries({ queryKey: goalKeys.all })
      toast.wise(`Generated ${titles.length} milestones with WISE`)
    },
    onError: (err) => toast.error(`AI failed: ${err.message}`),
  })

  return {
    goals:              query.data ?? [],
    isLoading:          query.isLoading,
    isError:            query.isError,
    error:              query.error,
    createGoal:         createGoal.mutate,
    updateGoal:         updateGoal.mutate,
    deleteGoal:         deleteGoal.mutate,
    toggleMilestone:    toggleMilestone.mutate,
    addMilestone:       addMilestone.mutate,
    generateMilestones: generateMilestones.mutateAsync,
    isGenerating:       generateMilestones.isPending,
  }
}
