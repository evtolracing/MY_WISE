import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/components/common/WiseToaster'

export const profileKeys = {
  profile:      ['profile'],
  notifPrefs:   ['notif_prefs'],
  integrations: ['integrations'],
  webhooks:     ['webhooks'],
}

// ─── useProfile ───────────────────────────────────────────────────────────────
export function useProfile() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: profileKeys.profile,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single()
      if (error && error.code !== 'PGRST116') throw error
      return data ?? {}
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  const updateProfile = useMutation({
    mutationFn: async (updates) => {
      const { data, error } = await supabase
        .from('profiles')
        .upsert({ id: user.id, ...updates, updated_at: new Date().toISOString() })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onMutate: async (updates) => {
      const prev = qc.getQueryData(profileKeys.profile)
      qc.setQueryData(profileKeys.profile, (old) => ({ ...old, ...updates }))
      return { prev }
    },
    onError: (_, __, ctx) => qc.setQueryData(profileKeys.profile, ctx?.prev),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: profileKeys.profile })
      toast.success('Profile saved')
    },
  })

  // Upload avatar
  const uploadAvatar = useMutation({
    mutationFn: async (file) => {
      const ext  = file.name.split('.').pop()
      const path = `${user.id}/avatar.${ext}`

      const { error: uploadErr } = await supabase.storage
        .from('avatars')
        .upload(path, file, { upsert: true })
      if (uploadErr) throw uploadErr

      const { data } = supabase.storage.from('avatars').getPublicUrl(path)
      await supabase.from('profiles').upsert({ id: user.id, avatar_url: data.publicUrl })
      return data.publicUrl
    },
    onSuccess: (url) => {
      qc.setQueryData(profileKeys.profile, (old) => ({ ...old, avatar_url: url }))
      toast.success('Avatar updated')
    },
    onError: (err) => toast.error(`Upload failed: ${err.message}`),
  })

  return {
    profile:       query.data ?? {},
    isLoading:     query.isLoading,
    updateProfile: updateProfile.mutate,
    uploadAvatar:  uploadAvatar.mutateAsync,
    isUploading:   uploadAvatar.isPending,
  }
}

// ─── useNotificationPrefs ─────────────────────────────────────────────────────
export function useNotificationPrefs() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: profileKeys.notifPrefs,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notification_preferences')
        .select('*')
        .eq('user_id', user.id)
        .single()
      if (error && error.code !== 'PGRST116') throw error
      return data ?? {}
    },
    enabled: !!user,
  })

  const updatePrefs = useMutation({
    mutationFn: async (updates) => {
      const { data, error } = await supabase
        .from('notification_preferences')
        .upsert({ user_id: user.id, ...updates, updated_at: new Date().toISOString() })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onMutate: (updates) => {
      qc.setQueryData(profileKeys.notifPrefs, (old) => ({ ...old, ...updates }))
    },
    onSuccess: () => toast.success('Preferences saved'),
    onError: (err) => toast.error(err.message),
  })

  return {
    prefs:       query.data ?? {},
    isLoading:   query.isLoading,
    updatePrefs: updatePrefs.mutate,
  }
}

// ─── useIntegrations ──────────────────────────────────────────────────────────
export function useIntegrations() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: profileKeys.integrations,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('integrations')
        .select('*')
        .order('created_at')
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
  })

  const disconnectIntegration = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('integrations').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: profileKeys.integrations })
      toast.success('Integration disconnected')
    },
  })

  const toggleSync = useMutation({
    mutationFn: async ({ id, enabled }) => {
      const { error } = await supabase
        .from('integrations').update({ sync_enabled: enabled }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: profileKeys.integrations }),
  })

  return {
    integrations:          query.data ?? [],
    isLoading:             query.isLoading,
    disconnectIntegration: disconnectIntegration.mutate,
    toggleSync:            toggleSync.mutate,
  }
}

// ─── useWebhooks ──────────────────────────────────────────────────────────────
export function useWebhooks() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: profileKeys.webhooks,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('webhooks').select('*').order('created_at')
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
  })

  const createWebhook = useMutation({
    mutationFn: async (data) => {
      const { data: wh, error } = await supabase
        .from('webhooks')
        .insert({ user_id: user.id, ...data })
        .select()
        .single()
      if (error) throw error
      return wh
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: profileKeys.webhooks })
      toast.success('Webhook created')
    },
    onError: (err) => toast.error(err.message),
  })

  const deleteWebhook = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase.from('webhooks').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: profileKeys.webhooks })
      toast.success('Webhook deleted')
    },
  })

  const toggleWebhook = useMutation({
    mutationFn: async ({ id, active }) => {
      const { error } = await supabase
        .from('webhooks').update({ active }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: profileKeys.webhooks }),
  })

  return {
    webhooks:      query.data ?? [],
    isLoading:     query.isLoading,
    createWebhook: createWebhook.mutate,
    deleteWebhook: deleteWebhook.mutate,
    toggleWebhook: toggleWebhook.mutate,
  }
}
