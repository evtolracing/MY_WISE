import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase environment variables. Check your .env file.'
  )
}

// Build the client once per JS context. During Vite HMR the module can
// re-execute, but we intentionally re-create the client so config changes
// (like the lock function) always take effect.
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'implicit',
    // Bypass navigator.locks to avoid "this.lock is not a function" in
    // environments where it's unavailable or flaky (React Strict Mode, etc.)
    lock: async (_name, _acquireTimeout, fn) => fn(),
    storageKey: `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
})

// ─── Auth helpers ─────────────────────────────────────────────────────────────
export const auth = {
  signInWithGoogle: () =>
    supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        scopes: 'email profile https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/gmail.modify',
      },
    }),

  signInWithEmail: (email, password) =>
    supabase.auth.signInWithPassword({ email, password }),

  signUp: (email, password) =>
    supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    }),

  resetPassword: (email) =>
    supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?mode=recovery`,
    }),

  updatePassword: (password) =>
    supabase.auth.updateUser({ password }),

  signOut: () => supabase.auth.signOut(),

  getSession: () => supabase.auth.getSession(),

  getUser: () => supabase.auth.getUser(),

  onAuthStateChange: (callback) =>
    supabase.auth.onAuthStateChange(callback),
}

// ─── DB helpers ───────────────────────────────────────────────────────────────
export const db = {
  // Tasks
  tasks: {
    list: (filters = {}) => {
      let query = supabase
        .from('tasks')
        .select('*, life_areas(name, color, icon)')
        .order('created_at', { ascending: false })

      if (filters.status) query = query.eq('status', filters.status)
      if (filters.life_area_id) query = query.eq('life_area_id', filters.life_area_id)
      if (filters.priority) query = query.eq('priority', filters.priority)

      return query
    },
    create: (data) => supabase.from('tasks').insert(data).select().single(),
    update: (id, data) =>
      supabase.from('tasks').update(data).eq('id', id).select().single(),
    delete: (id) => supabase.from('tasks').delete().eq('id', id),
  },

  // Goals
  goals: {
    list: () =>
      supabase
        .from('goals')
        .select('*, life_areas(name, color, icon)')
        .order('created_at', { ascending: false }),
    create: (data) => supabase.from('goals').insert(data).select().single(),
    update: (id, data) =>
      supabase.from('goals').update(data).eq('id', id).select().single(),
  },

  // Events
  events: {
    list: (start, end) =>
      supabase
        .from('events')
        .select('*')
        .gte('start_at', start)
        .lte('end_at', end)
        .order('start_at'),
    create: (data) => supabase.from('events').insert(data).select().single(),
    update: (id, data) =>
      supabase.from('events').update(data).eq('id', id).select().single(),
    delete: (id) => supabase.from('events').delete().eq('id', id),
  },

  // Life Areas
  lifeAreas: {
    list: () =>
      supabase.from('life_areas').select('*').order('sort_order'),
    create: (data) => supabase.from('life_areas').insert(data).select().single(),
    update: (id, data) =>
      supabase.from('life_areas').update(data).eq('id', id).select().single(),
  },

  // Agents
  agents: {
    list: () =>
      supabase.from('agents').select('*').order('created_at', { ascending: false }),
    create: (data) => supabase.from('agents').insert(data).select().single(),
    update: (id, data) =>
      supabase.from('agents').update(data).eq('id', id).select().single(),
    delete: (id) => supabase.from('agents').delete().eq('id', id),
    runs: (agentId) =>
      supabase
        .from('agent_runs')
        .select('*')
        .eq('agent_id', agentId)
        .order('started_at', { ascending: false })
        .limit(50),
  },

  // Conversations
  conversations: {
    list: () =>
      supabase
        .from('conversations')
        .select('*')
        .order('updated_at', { ascending: false }),
    get: (id) =>
      supabase.from('conversations').select('*').eq('id', id).single(),
    create: (data) =>
      supabase.from('conversations').insert(data).select().single(),
    update: (id, data) =>
      supabase.from('conversations').update(data).eq('id', id).select().single(),
    delete: (id) =>
      supabase.from('conversations').delete().eq('id', id),
  },

  // Messages
  messages: {
    list: (conversationId) =>
      supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .order('created_at'),
    create: (data) => supabase.from('messages').insert(data).select().single(),
  },

  // Journal
  journal: {
    list: () =>
      supabase
        .from('journal_entries')
        .select('*')
        .order('created_at', { ascending: false }),
    create: (data) =>
      supabase.from('journal_entries').insert(data).select().single(),
    update: (id, data) =>
      supabase.from('journal_entries').update(data).eq('id', id).select().single(),
  },

  // Habits
  habits: {
    list: () =>
      supabase.from('habits').select('*, habit_logs(*)').order('created_at'),
    create: (data) => supabase.from('habits').insert(data).select().single(),
    log: (habitId) =>
      supabase
        .from('habit_logs')
        .insert({ habit_id: habitId, completed_at: new Date().toISOString() })
        .select()
        .single(),
  },

  // Profile
  profile: {
    get: (userId) =>
      supabase.from('profiles').select('*').eq('id', userId).single(),
    upsert: (data) =>
      supabase.from('profiles').upsert(data).select().single(),
  },

  // Notifications
  notifications: {
    list: () =>
      supabase
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50),
    markRead: (id) =>
      supabase.from('notifications').update({ read: true }).eq('id', id),
    markAllRead: () =>
      supabase.from('notifications').update({ read: true }).eq('read', false),
  },
}

export default supabase
