import { create } from 'zustand'

export const useUIStore = create((set, get) => ({
  // Sidebar
  sidebarOpen: true,
  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  collapseSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  // Active section
  activeSection: 'dashboard',
  setActiveSection: (section) => set({ activeSection: section }),

  // Notifications panel
  notificationsOpen: false,
  toggleNotifications: () =>
    set((s) => ({ notificationsOpen: !s.notificationsOpen })),

  // Command palette
  commandPaletteOpen: false,
  toggleCommandPalette: () =>
    set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),
  closeCommandPalette: () => set({ commandPaletteOpen: false }),

  // Toast / snack
  toasts: [],
  addToast: (toast) => {
    const id = Date.now().toString()
    set((s) => ({
      toasts: [...s.toasts, { id, ...toast }],
    }))
    // Auto-remove after duration
    setTimeout(() => get().removeToast(id), toast.duration ?? 4000)
    return id
  },
  removeToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  // Global modals
  modals: {},
  openModal: (key, data = null) =>
    set((s) => ({ modals: { ...s.modals, [key]: data ?? true } })),
  closeModal: (key) =>
    set((s) => {
      const { [key]: _, ...rest } = s.modals
      return { modals: rest }
    }),
  isModalOpen: (key) => !!get().modals[key],
  getModalData: (key) => get().modals[key],

  // Loading states
  globalLoading: false,
  setGlobalLoading: (loading) => set({ globalLoading: loading }),

  // Page title
  pageTitle: 'Dashboard',
  setPageTitle: (title) => set({ pageTitle: title }),

  // Theme (future: multiple themes)
  colorScheme: 'obsidian',
}))

// Convenience hook for toasts
export const useToast = () => {
  const addToast = useUIStore((s) => s.addToast)
  return {
    success: (message, options = {}) =>
      addToast({ type: 'success', message, ...options }),
    error: (message, options = {}) =>
      addToast({ type: 'error', message, ...options }),
    info: (message, options = {}) =>
      addToast({ type: 'info', message, ...options }),
    warning: (message, options = {}) =>
      addToast({ type: 'warning', message, ...options }),
  }
}
