import { Box, Typography, IconButton, Divider, alpha, CircularProgress } from '@mui/material'
import { CloseRounded, DoneAllRounded, FiberManualRecordRounded } from '@mui/icons-material'
import { motion, AnimatePresence } from 'framer-motion'
import * as ScrollArea from '@radix-ui/react-scroll-area'
import { useNavigate } from 'react-router-dom'
import { useUIStore } from '@/store/ui'
import { tokens } from '@/theme'
import { formatDistanceToNow } from 'date-fns'
import { useNotifications, iconFor } from '@/hooks/useNotifications'

// MOCK_NOTIFICATIONS lived here: three invented rows, a hardcoded "2 unread",
// a mark-all-read button with no onClick, and rows with a pointer cursor and
// no handler. All of it sat in front of a real `notifications` table that
// reminders and agents have been writing to the whole time.

export default function NotificationsPanel() {
  const { notificationsOpen, toggleNotifications } = useUIStore()
  const navigate = useNavigate()
  const {
    notifications, unread, isLoading, markRead, markAllRead, markingAll,
  } = useNotifications()

  // Opening one marks it read and follows it, when it has somewhere to go.
  // `action_url` is a column the table has always had and nothing ever read.
  const open = (n) => {
    if (!n.read) markRead(n.id)
    if (n.action_url) {
      toggleNotifications()
      navigate(n.action_url)
    }
  }

  return (
    <AnimatePresence>
      {notificationsOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={toggleNotifications}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 200,
              background: 'rgba(0,0,0,0.3)',
            }}
          />

          {/* Panel */}
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
            style={{
              position: 'fixed',
              // The header is 64px PLUS the notch on a phone in standalone
              // mode (Header.jsx adds pt: var(--safe-top)), so a flat 64 put
              // this panel on top of it.
              top: 'calc(64px + var(--safe-top, 0px))',
              right: 16,
              // 360 + 16 of right inset needs a 376px screen. A 360px-class
              // Android phone was 32px too narrow and the panel hung off the
              // left edge. min() keeps 360 where there is room for it.
              width: 'min(360px, calc(100vw - 32px))',
              maxHeight: 'calc(100dvh - 96px - var(--safe-top, 0px))',
              zIndex: 300,
              borderRadius: 12,
              background: tokens.bg.raised,
              border: `1px solid ${tokens.border.default}`,
              boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Header */}
            <Box
              sx={{
                px: 2.5,
                py: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderBottom: `1px solid ${tokens.border.subtle}`,
              }}
            >
              <Box>
                <Typography variant="h4" sx={{ fontSize: '0.95rem' }}>
                  Notifications
                </Typography>
                <Typography variant="caption">
                  {isLoading
                    ? 'Loading…'
                    : unread === 0
                      ? 'All caught up'
                      : `${unread} unread`}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: 0.5 }}>
                <IconButton
                  size="small"
                  onClick={() => markAllRead()}
                  disabled={unread === 0 || markingAll}
                  aria-label="Mark all as read"
                  title="Mark all as read"
                >
                  {markingAll
                    ? <CircularProgress size={14} sx={{ color: tokens.text.muted }} />
                    : <DoneAllRounded sx={{ fontSize: 16, color: tokens.text.muted }} />}
                </IconButton>
                <IconButton size="small" onClick={toggleNotifications} aria-label="Close notifications">
                  <CloseRounded sx={{ fontSize: 16 }} />
                </IconButton>
              </Box>
            </Box>

            {/* Notifications list */}
            <ScrollArea.Root style={{ flex: 1, overflow: 'hidden' }}>
              <ScrollArea.Viewport style={{ height: '100%', maxHeight: 400 }}>
                <Box sx={{ py: 1 }}>
                  {isLoading && (
                    <Box sx={{ py: 4, display: 'flex', justifyContent: 'center' }}>
                      <CircularProgress size={20} sx={{ color: tokens.gold[400] }} />
                    </Box>
                  )}

                  {!isLoading && notifications.length === 0 && (
                    <Box sx={{ py: 5, px: 3, textAlign: 'center' }}>
                      <Typography sx={{ fontSize: '0.88rem', color: tokens.text.primary }}>
                        Nothing here yet
                      </Typography>
                      <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
                        Reminders and anything your agents want you to know will arrive here.
                      </Typography>
                    </Box>
                  )}

                  {notifications.map((n, i) => (
                    <Box key={n.id}>
                      <Box
                        component="button"
                        type="button"
                        onClick={() => open(n)}
                        aria-label={n.title}
                        sx={{
                          width: '100%',
                          textAlign: 'left',
                          border: 'none',
                          font: 'inherit',
                          color: 'inherit',
                          px: 2.5,
                          py: 1.75,
                          display: 'flex',
                          gap: 1.5,
                          cursor: 'pointer',
                          transition: 'background 0.15s',
                          background: n.read ? 'transparent' : alpha(tokens.gold[400], 0.04),
                          '&:hover': { background: tokens.border.subtle },
                        }}
                      >
                        <Box
                          sx={{
                            width: 36,
                            height: 36,
                            borderRadius: '10px',
                            background: tokens.bg.overlay,
                            border: `1px solid ${tokens.border.default}`,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '1rem',
                            flexShrink: 0,
                          }}
                        >
                          {iconFor(n.type)}
                        </Box>
                        <Box sx={{ flex: 1, overflow: 'hidden' }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.25 }}>
                            <Typography
                              sx={{
                                fontSize: '0.83rem',
                                fontWeight: n.read ? 400 : 600,
                                color: tokens.text.primary,
                                flex: 1,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {n.title}
                            </Typography>
                            {!n.read && (
                              <FiberManualRecordRounded
                                sx={{ fontSize: 8, color: tokens.gold[400], flexShrink: 0 }}
                              />
                            )}
                          </Box>
                          <Typography
                            sx={{
                              fontSize: '0.77rem',
                              color: tokens.text.secondary,
                              lineHeight: 1.4,
                              mb: 0.5,
                            }}
                          >
                            {n.body}
                          </Typography>
                          <Typography variant="caption">
                            {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}
                          </Typography>
                        </Box>
                      </Box>
                      {i < notifications.length - 1 && <Divider />}
                    </Box>
                  ))}
                </Box>
              </ScrollArea.Viewport>
              <ScrollArea.Scrollbar orientation="vertical" style={{ width: 4 }}>
                <ScrollArea.Thumb
                  style={{
                    background: tokens.border.strong,
                    borderRadius: 2,
                  }}
                />
              </ScrollArea.Scrollbar>
            </ScrollArea.Root>

            {/* Footer */}
            <Box
              sx={{
                px: 2.5,
                py: 1.5,
                borderTop: `1px solid ${tokens.border.subtle}`,
                textAlign: 'center',
              }}
            >
              {/* Was "View all notifications", styled as a link, with no
                  onClick and no route behind it — there is no notifications
                  page to go to. A caption that tells you what you are looking
                  at beats an affordance that lies. */}
              <Typography variant="caption">
                {notifications.length >= 50
                  ? 'Showing the 50 most recent'
                  : `${notifications.length} notification${notifications.length === 1 ? '' : 's'}`}
              </Typography>
            </Box>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
