import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/components/common/WiseToaster'

export const agentKeys = {
  all:       ['agents'],
  list:      () => ['agents', 'list'],
  templates: () => ['agents', 'templates'],
  runs:      (id) => ['agents', 'runs', id],
}

export function useAgents() {
  const { user, session } = useAuthStore()
  const qc = useQueryClient()

  // ── Fetch agents ────────────────────────────────────────────────────────
  const query = useQuery({
    queryKey: agentKeys.list(),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('agents')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
  })

  // ── Fetch templates ─────────────────────────────────────────────────────
  const templates = useQuery({
    queryKey: agentKeys.templates(),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('agent_templates')
        .select('*')
        .order('is_featured', { ascending: false })
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: Infinity,
  })

  // ── Create agent ────────────────────────────────────────────────────────
  const createAgent = useMutation({
    mutationFn: async (data) => {
      const { data: agent, error } = await supabase
        .from('agents')
        .insert({
          user_id:        user.id,
          name:           data.name,
          description:    data.description ?? null,
          trigger_type:   data.trigger_type ?? 'manual',
          schedule_cron:  data.schedule_cron ?? null,
          system_prompt:  data.system_prompt ?? null,
          tools_enabled:  data.tools_enabled ?? [],
          output_channel: data.output_channel ?? 'notification',
          avatar_emoji:   data.avatar_emoji ?? '🤖',
          color:          data.color ?? '#D4AF37',
          category:       data.category ?? 'productivity',
          active:         true,
        })
        .select()
        .single()
      if (error) throw error
      return agent
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: agentKeys.all })
      toast.success('Agent created')
    },
    onError: (err) => toast.error(err.message),
  })

  // ── Create from template ────────────────────────────────────────────────
  const createFromTemplate = useMutation({
    mutationFn: async (template) => {
      const { data: agent, error } = await supabase
        .from('agents')
        .insert({
          user_id:        user.id,
          name:           template.name,
          description:    template.description,
          trigger_type:   template.trigger_type,
          schedule_cron:  template.schedule_cron,
          system_prompt:  template.system_prompt,
          tools_enabled:  template.tools_enabled ?? [],
          output_channel: template.output_channel ?? 'notification',
          avatar_emoji:   template.avatar_emoji ?? '🤖',
          color:          template.color ?? '#D4AF37',
          category:       template.category ?? 'productivity',
          active:         true,
        })
        .select()
        .single()
      if (error) throw error
      return agent
    },
    onSuccess: (agent) => {
      qc.invalidateQueries({ queryKey: agentKeys.all })
      toast.wise(`Agent "${agent.name}" added`)
    },
    onError: (err) => toast.error(err.message),
  })

  // ── Update agent ────────────────────────────────────────────────────────
  const updateAgent = useMutation({
    mutationFn: async ({ id, ...updates }) => {
      const { data, error } = await supabase
        .from('agents').update(updates).eq('id', id).select().single()
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: agentKeys.all }),
  })

  // ── Toggle active ───────────────────────────────────────────────────────
  const toggleAgent = useMutation({
    mutationFn: async ({ id, active }) => {
      const { error } = await supabase
        .from('agents').update({ active }).eq('id', id)
      if (error) throw error
    },
    onMutate: ({ id, active }) => {
      qc.setQueryData(agentKeys.list(), (old = []) =>
        old.map((a) => a.id === id ? { ...a, active } : a)
      )
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: agentKeys.all }),
  })

  // ── Delete agent ────────────────────────────────────────────────────────
  const deleteAgent = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('agents').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: agentKeys.all })
      toast.success('Agent deleted')
    },
  })

  // ── Run agent now ───────────────────────────────────────────────────────
  const runAgent = useMutation({
    mutationFn: async ({ agentId, triggerData = {} }) => {
      // Always fetch a fresh token
      const { data: { session: freshSession } } = await supabase.auth.getSession()
      const token = freshSession?.access_token ?? session?.access_token
      if (!token) throw new Error('Not authenticated')

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/agent-runner`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ agentId, triggerData }),
        }
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Run failed')
      return data
    },
    onMutate: ({ agentId }) => {
      // Mark agent as running optimistically
      qc.setQueryData(agentKeys.list(), (old = []) =>
        old.map((a) => a.id === agentId ? { ...a, _running: true } : a)
      )
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: agentKeys.all })
      toast.wise(`Agent completed — ${data.actionsTaken?.length ?? 0} actions taken`)
    },
    onError: (err) => {
      qc.invalidateQueries({ queryKey: agentKeys.all })
      toast.error(`Agent failed: ${err.message}`)
    },
  })

  return {
    agents:             query.data ?? [],
    isLoading:          query.isLoading,
    templates:          templates.data ?? [],
    createAgent:        createAgent.mutate,
    createFromTemplate: createFromTemplate.mutate,
    updateAgent:        updateAgent.mutate,
    toggleAgent:        toggleAgent.mutate,
    deleteAgent:        deleteAgent.mutate,
    runAgent:           runAgent.mutateAsync,
    isRunning:          runAgent.isPending,
  }
}

// ── Agent run history ───────────────────────────────────────────────────────
export function useAgentRuns(agentId) {
  const { user } = useAuthStore()
  return useQuery({
    queryKey: agentKeys.runs(agentId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('agent_runs')
        .select('*')
        .eq('agent_id', agentId)
        .order('started_at', { ascending: false })
        .limit(20)
      if (error) throw error
      return data ?? []
    },
    enabled: !!user && !!agentId,
    refetchInterval: 5000, // Poll while runs may be in progress
  })
}
