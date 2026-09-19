import { create } from 'zustand'
import { auth, db, supabase } from '@/lib/supabase'

export const useAuthStore = create((set, get) => ({
  user: null,
  profile: null,
  session: null,
  loading: true,
  initialized: false,

  setSession: (session) => {
    set({
      session,
      user: session?.user ?? null,
    })
  },

  // Persist Google OAuth tokens to the integrations table so edge functions
  // can use them for calendar sync, Gmail, etc.
  persistProviderTokens: async (session) => {
    if (!session?.provider_token || !session?.user) return
    try {
      const { error } = await supabase.from('integrations').upsert({
        user_id:     session.user.id,
        provider:    'google',
        credentials: {
          access_token:  session.provider_token,
          refresh_token: session.provider_refresh_token ?? null,
          expires_at:    Date.now() + 3600 * 1000,
        },
        status:       'connected',
        last_sync_at: new Date().toISOString(),
        last_synced:  new Date().toISOString(),
      }, { onConflict: 'user_id,provider' })
      if (error) console.error('[auth] Failed to persist provider tokens:', error)
    } catch (err) {
      console.error('[auth] persistProviderTokens error:', err)
    }
  },

  // Returns the row as well as storing it, so the caller can seed react-query
  // with it. useProfile() reads the same row under the ['profile'] key; without
  // the hand-off the profiles table is fetched twice on every cold start, once
  // by each system, neither aware of the other.
  loadProfile: async (userId) => {
    try {
      const { data } = await db.profile.get(userId)
      if (data) set({ profile: data })
      return data ?? null
    } catch (err) {
      console.error('Profile load error:', err)
      return null
    }
  },

  initialize: async () => {
    try {
      // Race getSession against a timeout so the app never hangs
      const result = await Promise.race([
        auth.getSession(),
        new Promise((resolve) => setTimeout(() => resolve({ data: { session: null } }), 4000)),
      ])
      const session = result?.data?.session ?? null
      set({ session, user: session?.user ?? null, loading: false, initialized: true })

      if (session?.user) {
        await get().loadProfile(session.user.id)
      }
    } catch (err) {
      console.error('Auth init error:', err)
      set({ loading: false, initialized: true })
    }
  },

  signInWithGoogle: async () => {
    set({ loading: true })
    const { error } = await auth.signInWithGoogle()
    if (error) {
      set({ loading: false })
      throw error
    }
  },

  signInWithEmail: async (email, password) => {
    set({ loading: true })
    try {
      const { data, error } = await auth.signInWithEmail(email, password)
      if (error) {
        set({ loading: false })
        throw error
      }
      // Set user/session immediately so ProtectedRoute never sees loading:true without a user
      const session = data.session
      set({
        session,
        user: session?.user ?? null,
        loading: false,
      })
      if (session?.user) {
        get().loadProfile(session.user.id)
      }
      return data
    } catch (err) {
      set({ loading: false })
      throw err
    }
  },

  /**
   * Create an account. When email confirmation is on in Supabase Auth — and it
   * should be, because forever passes are claimed by email address — signUp
   * returns a user with no session. That is a success, not a failure: the
   * caller shows "check your inbox".
   */
  signUp: async (email, password) => {
    set({ loading: true })
    try {
      const { data, error } = await auth.signUp(email, password)
      if (error) {
        set({ loading: false })
        throw error
      }

      const session = data.session
      if (session?.user) {
        set({ session, user: session.user, loading: false })
        get().loadProfile(session.user.id)
        return { data, needsConfirmation: false }
      }

      set({ loading: false })
      return { data, needsConfirmation: true }
    } catch (err) {
      set({ loading: false })
      throw err
    }
  },

  requestPasswordReset: async (email) => {
    const { error } = await auth.resetPassword(email)
    if (error) throw error
  },

  signOut: async () => {
    await auth.signOut()
    set({ user: null, session: null, profile: null })
  },

  updateProfile: async (updates) => {
    const { user } = get()
    if (!user) return
    const { data, error } = await db.profile.upsert({ id: user.id, ...updates })
    if (!error && data) set({ profile: data })
    return { data, error }
  },
}))
