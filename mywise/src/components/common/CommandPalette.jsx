import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Box, Typography, InputBase, alpha } from '@mui/material'
import {
  SearchRounded, DashboardRounded, ChatRounded, TaskAltRounded,
  TrackChangesRounded, CalendarMonthRounded, SmartToyRounded,
  AutoStoriesRounded, BarChartRounded, AddRounded, ArrowForwardRounded,
} from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import { useUIStore } from '@/store/ui'
import { tokens } from '@/theme'

/*
 * Every `shortcut` here used to be decoration. `G D`, `G T`, `N E`, `⌘ Enter`
 * — printed beside each row, none of them wired to anything. The only real
 * shortcut in the app is ⌘K, which opens this box. So the fake ones are gone
 * rather than implemented: a printed shortcut that does nothing teaches
 * people the app is unreliable, and the alternative is a chord system nobody
 * asked for.
 *
 * The Quick Actions used to be dead too — `executeCommand` only handled
 * `path`, and the three `action` entries fell through to a comment reading
 * "// Handle actions". They now navigate with `?new=1`, which the destination
 * page opens its create form on and then strips from the URL.
 */
const COMMANDS = [
  {
    group: 'Navigate',
    items: [
      { label: 'Dashboard', icon: DashboardRounded, path: '/' },
      { label: 'WISE Chat', icon: ChatRounded, path: '/chat' },
      { label: 'Tasks', icon: TaskAltRounded, path: '/tasks' },
      { label: 'Goals', icon: TrackChangesRounded, path: '/goals' },
      { label: 'Calendar', icon: CalendarMonthRounded, path: '/calendar' },
      { label: 'Agents', icon: SmartToyRounded, path: '/agents' },
      { label: 'Journal', icon: AutoStoriesRounded, path: '/journal' },
      { label: 'Analytics', icon: BarChartRounded, path: '/analytics' },
    ],
  },
  {
    group: 'Quick Actions',
    items: [
      { label: 'New Task', icon: AddRounded, path: '/tasks?new=1' },
      { label: 'New Goal', icon: AddRounded, path: '/goals?new=1' },
      { label: 'New Event', icon: AddRounded, path: '/calendar?new=1' },
      { label: 'New Journal Entry', icon: AddRounded, path: '/journal?new=1' },
      { label: 'Ask WISE', icon: ChatRounded, path: '/chat' },
    ],
  },
]

export default function CommandPalette() {
  const navigate = useNavigate()
  const { commandPaletteOpen, toggleCommandPalette, closeCommandPalette } = useUIStore()
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef(null)

  // Filter commands
  const filtered = COMMANDS.map((group) => ({
    ...group,
    items: group.items.filter((item) =>
      item.label.toLowerCase().includes(query.toLowerCase())
    ),
  })).filter((g) => g.items.length > 0)

  const allItems = filtered.flatMap((g) => g.items)

  // Keyboard handler
  const executeCommand = useCallback((item) => {
    if (item.path) navigate(item.path)
    closeCommandPalette()
  }, [navigate, closeCommandPalette])

  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        toggleCommandPalette()
      }
      if (!commandPaletteOpen) return

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIndex((i) => Math.min(i + 1, allItems.length - 1))
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIndex((i) => Math.max(i - 1, 0))
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const item = allItems[selectedIndex]
        if (item) executeCommand(item)
      }
      if (e.key === 'Escape') {
        closeCommandPalette()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [commandPaletteOpen, selectedIndex, allItems, closeCommandPalette, executeCommand, toggleCommandPalette])

  useEffect(() => {
    if (!commandPaletteOpen) return undefined
    setQuery('')
    setSelectedIndex(0)
    // Cleared on close. Without this, dismissing the palette inside the 50ms
    // window still fired the focus afterwards, pulling focus back out of
    // whatever the person had just clicked on.
    const t = setTimeout(() => inputRef.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [commandPaletteOpen])

  useEffect(() => {
    setSelectedIndex(0)
  }, [query])

  let itemCounter = 0

  return (
    <AnimatePresence>
      {commandPaletteOpen && (
        <Box
          sx={{
            position: 'fixed',
            inset: 0,
            zIndex: 10000,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            pt: { xs: '8dvh', sm: '15dvh' },
          }}
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={closeCommandPalette}
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(0,0,0,0.7)',
              backdropFilter: 'blur(4px)',
            }}
          />

          {/* Palette */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -10 }}
            transition={{ duration: 0.15 }}
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: 560,
              borderRadius: 14,
              background: tokens.bg.raised,
              border: `1px solid ${tokens.border.default}`,
              boxShadow: '0 24px 80px rgba(0,0,0,0.7)',
              overflow: 'hidden',
            }}
          >
            {/* Search input */}
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                px: 2.5,
                py: 2,
                borderBottom: `1px solid ${tokens.border.subtle}`,
              }}
            >
              <SearchRounded sx={{ color: tokens.text.muted, fontSize: 20 }} />
              <InputBase
                inputRef={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search or run a command…"
                fullWidth
                sx={{
                  fontSize: '0.95rem',
                  color: tokens.text.primary,
                  '& input::placeholder': { color: tokens.text.muted },
                }}
              />
              <Box
                sx={{
                  px: 1,
                  py: 0.25,
                  borderRadius: '5px',
                  background: tokens.bg.overlay,
                  border: `1px solid ${tokens.border.default}`,
                }}
              >
                <Typography sx={{ fontSize: '0.68rem', color: tokens.text.muted, fontWeight: 500 }}>
                  ESC
                </Typography>
              </Box>
            </Box>

            {/* Results */}
            <Box sx={{ maxHeight: 400, overflowY: 'auto', py: 1 }}>
              {filtered.length === 0 ? (
                <Box sx={{ px: 2.5, py: 4, textAlign: 'center' }}>
                  <Typography variant="body2">No commands found for &quot;{query}&quot;</Typography>
                </Box>
              ) : (
                filtered.map((group) => (
                  <Box key={group.group}>
                    <Typography
                      variant="h6"
                      sx={{ px: 2.5, py: 0.75 }}
                    >
                      {group.group}
                    </Typography>
                    {group.items.map((item) => {
                      const idx = itemCounter++
                      const Icon = item.icon
                      const isSelected = idx === selectedIndex
                      return (
                        <Box
                          key={item.label}
                          onClick={() => executeCommand(item)}
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 1.5,
                            px: 2.5,
                            py: 1.1,
                            cursor: 'pointer',
                            background: isSelected ? alpha(tokens.gold[400], 0.08) : 'transparent',
                            transition: 'background 0.1s',
                            '&:hover': { background: alpha(tokens.gold[400], 0.06) },
                          }}
                          onMouseEnter={() => setSelectedIndex(idx)}
                        >
                          <Box
                            sx={{
                              width: 28,
                              height: 28,
                              borderRadius: '7px',
                              background: isSelected ? alpha(tokens.gold[400], 0.15) : tokens.bg.overlay,
                              border: `1px solid ${isSelected ? alpha(tokens.gold[400], 0.3) : tokens.border.default}`,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Icon sx={{ fontSize: 14, color: isSelected ? tokens.gold[400] : tokens.text.muted }} />
                          </Box>
                          <Typography
                            sx={{
                              fontSize: '0.875rem',
                              flex: 1,
                              color: isSelected ? tokens.text.primary : tokens.text.secondary,
                              fontWeight: isSelected ? 500 : 400,
                            }}
                          >
                            {item.label}
                          </Typography>
                          {item.shortcut && (
                            <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted }}>
                              {item.shortcut}
                            </Typography>
                          )}
                          {isSelected && (
                            <ArrowForwardRounded sx={{ fontSize: 14, color: tokens.gold[400] }} />
                          )}
                        </Box>
                      )
                    })}
                  </Box>
                ))
              )}
            </Box>

            {/* Footer hint */}
            <Box
              sx={{
                px: 2.5,
                py: 1.25,
                borderTop: `1px solid ${tokens.border.subtle}`,
                display: 'flex',
                gap: 2,
              }}
            >
              {[['↑↓', 'navigate'], ['↵', 'select'], ['esc', 'close']].map(([key, label]) => (
                <Box key={key} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Box
                    sx={{
                      px: 0.75,
                      py: 0.1,
                      borderRadius: '4px',
                      background: tokens.bg.overlay,
                      border: `1px solid ${tokens.border.default}`,
                    }}
                  >
                    <Typography sx={{ fontSize: '0.65rem', color: tokens.text.muted, fontFamily: 'monospace' }}>
                      {key}
                    </Typography>
                  </Box>
                  <Typography variant="caption">{label}</Typography>
                </Box>
              ))}
            </Box>
          </motion.div>
        </Box>
      )}
    </AnimatePresence>
  )
}
