// src/hooks/useNotifications.js
//
// The bell, connected to the table it has always been standing in front of.
//
// NotificationsPanel shipped with a MOCK_NOTIFICATIONS array, a hardcoded
// "2 unread", a mark-all-read button with no onClick, and rows that showed a
// pointer cursor and did nothing. Meanwhile `notifications` is a real table
// that reminders deliver into (deliver_due_reminders) and that agents write to
// (the agent runner's send_notification tool) — so the panel was showing three
// invented rows while real ones piled up unread underneath it.

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/lib/toast'

export const notificationKeys = {
  all: ['notifications'],
  list: () => ['notifications', 'list'],
}

/** Enough to fill the panel; older than this is history nobody scrolls to. */
const PAGE_SIZE = 50

/** What each `type` looks like. Unknown types get the bell rather than nothing. */
const ICONS = {
  agent: '🤖',
  task: '✓',
  goal: '🎯',
  reminder: '⏰',
  habit: '🔁',
  journal: '📓',
  billing: '💳',
  system: '🔔',
}

export function iconFor(type) {
  return ICONS[type] ?? '🔔'
}

export function useNotifications() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: notificationKeys.list(),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('id, type, title, body, action_url, read, created_at')
        .order('created_at', { ascending: false })
        .limit(PAGE_SIZE)
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: 60_000,
  })

  const items = query.data ?? []
  const unread = items.filter((n) => !n.read).length

  const markRead = useMutation({
    mutationFn: async (id) => {
      const { error } = await supabase
        .from('notifications').update({ read: true }).eq('id', id)
      if (error) throw error
    },
    // Optimistic: opening a notification should feel like opening it, not like
    // waiting for a server to agree.
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: notificationKeys.list() })
      const prev = qc.getQueryData(notificationKeys.list())
      qc.setQueryData(notificationKeys.list(), (old = []) =>
        old.map((n) => (n.id === id ? { ...n, read: true } : n)))
      return { prev }
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(notificationKeys.list(), ctx.prev)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  })

  const markAllRead = useMutation({
    mutationFn: async () => {
      // Scoped to the rows that need it. `eq('read', false)` rather than
      // updating everything: the trimmer the write, the less it fights with
      // anything else touching the table.
      const { error } = await supabase
        .from('notifications').update({ read: true }).eq('read', false)
      if (error) throw error
    },
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: notificationKeys.list() })
      const prev = qc.getQueryData(notificationKeys.list())
      qc.setQueryData(notificationKeys.list(), (old = []) =>
        old.map((n) => ({ ...n, read: true })))
      return { prev }
    },
    onError: (err, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(notificationKeys.list(), ctx.prev)
      toast.error(`Could not mark them read: ${err.message}`)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: notificationKeys.all }),
  })

  return {
    notifications: items,
    unread,
    isLoading: query.isLoading,
    markRead: markRead.mutate,
    markAllRead: markAllRead.mutate,
    markingAll: markAllRead.isPending,
  }
}
