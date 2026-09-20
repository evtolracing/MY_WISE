// src/components/layout/BottomNav.jsx
//
// The phone's navigation.
//
// A sidebar behind a hamburger puts every navigation in the top-left corner,
// which is the furthest point on a phone from where a thumb rests. That is
// tolerable on a site people visit and wrong for an app people live in, and
// this is meant to become an app.
//
// Four destinations and a More sheet. Four rather than five because a fifth
// competing for the same row makes every label too narrow to read, and the
// list under More is derived by subtraction — add a page to navigation.js and
// it appears there without anyone remembering to add it.

import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  Box, Paper, Typography, Drawer, List, ListItemButton, ListItemIcon,
  ListItemText, Divider, alpha,
} from '@mui/material'
import {
  DashboardRounded, ChatRounded, CalendarMonthRounded, SelfImprovementRounded,
  MoreHorizRounded, TaskAltRounded, TrackChangesRounded, SmartToyRounded,
  AutoAwesomeRounded,
  PsychologyRounded, BarChartRounded, AutoStoriesRounded, FitnessCenterRounded,
  PowerRounded, SettingsRounded, ShieldRounded, WorkspacePremiumRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { phoneTabs, moreGroups, activeKeyForPath } from '@/lib/navigation'
import { useAgents } from '@/hooks/useAgents'
import { summariseAgents } from '@/lib/agentActivity'
import { useSuggestions } from '@/hooks/useSuggestions'
import SuggestionsInbox from '@/components/wise/SuggestionsInbox'
import TaskProposalSheet from '@/components/wise/TaskProposalSheet'
import { useTaskProposals } from '@/hooks/useTaskProposals'

const ICONS = {
  dashboard: DashboardRounded,
  chat: ChatRounded,
  calendar: CalendarMonthRounded,
  journey: SelfImprovementRounded,
  tasks: TaskAltRounded,
  goals: TrackChangesRounded,
  agents: SmartToyRounded,
  memory: PsychologyRounded,
  analytics: BarChartRounded,
  journal: AutoStoriesRounded,
  habits: FitnessCenterRounded,
  integrations: PowerRounded,
  plans: WorkspacePremiumRounded,
  settings: SettingsRounded,
  admin: ShieldRounded,
}

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get accent() { return tokens.gold[400] },
  get surface() { return tokens.bg.raised },
}

export default function BottomNav({ isAdmin = false }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [moreOpen, setMoreOpen] = useState(false)

  // The floating agent bubble is desktop-only — bottom-right is where this
  // bar's last button lives, and a bubble over it made More untappable. Its
  // job was ambient awareness, so that job moves here rather than being
  // dropped: a dot on the tab, and the detail inside the sheet.
  //
  // Same query key as everywhere else, so react-query serves it from cache
  // rather than making a second request.
  const { agents } = useAgents()
  const activity = summariseAgents(agents)

  // The suggestions inbox lives behind More on a phone, for the same reason
  // the agent counts do: there is no room on the bar, and a fifth tab would
  // make every label too narrow to read. The dot on More covers both.
  const [inboxOpen, setInboxOpen] = useState(false)
  const { count: suggestionCount } = useSuggestions()
  const proposals = useTaskProposals()
  const [applying, setApplying] = useState(false)

  const applyProposal = async (args) => {
    setApplying(true)
    try { await proposals.apply(args) } finally { setApplying(false) }
  }

  const tabs = phoneTabs()
  const activeKey = activeKeyForPath(pathname)
  const onMore = activeKey !== null && !tabs.some((t) => t.key === activeKey)

  const go = (path) => {
    setMoreOpen(false)
    navigate(path)
  }

  return (
    <>
      <Paper
        elevation={0}
        sx={{
          position: 'fixed', left: 0, right: 0, bottom: 0,
          // 900, deliberately.
          //
          // It has to be above page content and BELOW every overlay. The
          // bottom sheet (vaul) sits at 1000/1001 and MUI's drawers and
          // dialogs at 1200/1300 — so the 1200 this started at put the tab bar
          // ON TOP of an open sheet, covering the Save button at the bottom of
          // every edit form. Nothing could be saved on a phone.
          //
          // The header is at 100, so 900 clears page content comfortably while
          // staying under the lot.
          zIndex: 900,
          borderRadius: 0,
          borderTop: `1px solid ${C.border}`,
          borderLeft: 'none', borderRight: 'none', borderBottom: 'none',
          background: alpha(C.surface, 0.94),
          backdropFilter: 'blur(14px)',
          // The home indicator on a modern iPhone sits over the bottom ~34px.
          // Without this the last row of buttons is underneath it and the
          // rightmost one is unreachable.
          paddingBottom: 'var(--safe-bottom)',
          display: { xs: 'block', md: 'none' },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'stretch', height: 56 }}>
          {tabs.map((item) => {
            const Icon = ICONS[item.key] ?? DashboardRounded
            const active = activeKey === item.key
            return (
              <Tab
                key={item.key}
                icon={<Icon sx={{ fontSize: 22 }} />}
                label={item.short}
                active={active}
                onClick={() => go(item.path)}
              />
            )
          })}
          <Tab
            icon={<MoreHorizRounded sx={{ fontSize: 22 }} />}
            label="More"
            active={onMore || moreOpen}
            // A quiet dot rather than a number. What matters at this size is
            // "something is happening"; how many is a question for the sheet,
            // and a badge with a digit in it on a 70px tab is just noise.
            dot={activity.busy || suggestionCount > 0}
            onClick={() => setMoreOpen(true)}
          />
        </Box>
      </Paper>

      {/* ── More ────────────────────────────────────────────────────────── */}
      <Drawer
        anchor="bottom"
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        PaperProps={{
          sx: {
            borderTopLeftRadius: 16, borderTopRightRadius: 16,
            maxHeight: '80dvh',
            paddingBottom: 'var(--safe-bottom)',
          },
        }}
      >
        {/* The grab handle: it says "this sheet pulls down" without a caption,
            and people try it before they look for a close button. */}
        <Box sx={{ display: 'flex', justifyContent: 'center', pt: 1.25, pb: 0.5 }}>
          <Box sx={{ width: 36, height: 4, borderRadius: 2,
                     background: alpha(C.muted, 0.4) }} />
        </Box>

        {/* Suggestions first: it is the row with something waiting on the
            person, and the agent row below is ambient status. Shown even at
            zero so the inbox is findable before it has anything in it. */}
        <ListItemButton
          onClick={() => { setMoreOpen(false); setInboxOpen(true) }}
          sx={{
            mx: 1.5, mb: 0.5, borderRadius: 1.5, minHeight: 52,
            border: `1px solid ${alpha(C.accent, suggestionCount > 0 ? 0.35 : 0.15)}`,
            background: alpha(C.accent, suggestionCount > 0 ? 0.07 : 0.03),
          }}
        >
          <ListItemIcon sx={{ minWidth: 38 }}>
            <AutoAwesomeRounded sx={{ fontSize: 20, color: C.accent }} />
          </ListItemIcon>
          <ListItemText
            primary={suggestionCount > 0
              ? `${suggestionCount} suggestion${suggestionCount === 1 ? '' : 's'}`
              : 'WISE suggestions'}
            secondary={suggestionCount > 0
              ? 'Tasks ready for you to look at'
              : 'Check what WISE would do next'}
            primaryTypographyProps={{ fontSize: '0.92rem', color: C.primary }}
            secondaryTypographyProps={{ fontSize: '0.76rem', color: C.muted }}
          />
        </ListItemButton>

        {/* What the agents are doing, at the top where the bubble used to be
            in the corner of the eye. Only when there is something to say —
            "No agents yet" as the first row of a menu is a poor greeting. */}
        {(activity.busy || activity.active > 0) && (
          <ListItemButton
            onClick={() => go('/agents')}
            sx={{
              mx: 1.5, mb: 0.5, borderRadius: 1.5, minHeight: 52,
              border: `1px solid ${alpha(C.accent, activity.busy ? 0.35 : 0.15)}`,
              background: alpha(C.accent, activity.busy ? 0.07 : 0.03),
            }}
          >
            <ListItemIcon sx={{ minWidth: 38, position: 'relative' }}>
              <SmartToyRounded sx={{ fontSize: 20, color: C.accent }} />
              {activity.busy && (
                <Box sx={{
                  position: 'absolute', top: -1, left: 16,
                  width: 7, height: 7, borderRadius: '50%',
                  background: tokens.status.success,
                  boxShadow: `0 0 6px ${tokens.status.success}`,
                }} />
              )}
            </ListItemIcon>
            <ListItemText
              primary={activity.label}
              secondary={activity.detail}
              primaryTypographyProps={{ fontSize: '0.92rem', color: C.primary }}
              secondaryTypographyProps={{ fontSize: '0.76rem', color: C.muted }}
            />
          </ListItemButton>
        )}

        <List sx={{ pb: 2 }}>
          {moreGroups({ isAdmin }).map((group, gi) => (
            <Box key={group.key}>
              {gi > 0 && <Divider sx={{ my: 0.5 }} />}
              {group.label && (
                <Typography sx={{
                  px: 2.5, pt: 1.25, pb: 0.5, fontSize: '0.7rem', color: C.muted,
                  textTransform: 'uppercase', letterSpacing: '0.07em',
                }}>
                  {group.label}
                </Typography>
              )}
              {group.items.map((item) => {
                const Icon = ICONS[item.key] ?? DashboardRounded
                const active = activeKey === item.key
                return (
                  <ListItemButton
                    key={item.key}
                    onClick={() => go(item.path)}
                    sx={{
                      px: 2.5, minHeight: 48,
                      ...(active && { background: alpha(C.accent, 0.08) }),
                    }}
                  >
                    <ListItemIcon sx={{ minWidth: 38 }}>
                      <Icon sx={{ fontSize: 20, color: active ? C.accent : C.muted }} />
                    </ListItemIcon>
                    <ListItemText
                      primary={item.label}
                      primaryTypographyProps={{
                        fontSize: '0.95rem',
                        color: active ? C.accent : C.primary,
                      }}
                    />
                  </ListItemButton>
                )
              })}
            </Box>
          ))}
        </List>
      </Drawer>

      <SuggestionsInbox
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        onReview={(p) => { setInboxOpen(false); proposals.setProposal(p) }}
      />

      <TaskProposalSheet
        open={!!proposals.proposal}
        proposal={proposals.proposal}
        onClose={proposals.reset}
        onApply={applyProposal}
        applying={applying}
      />
    </>
  )
}

function Tab({ icon, label, active, onClick, dot = false }) {
  return (
    <Box
      component="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      sx={{
        flex: 1, minWidth: 0,
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 0.25,
        border: 'none', background: 'none', cursor: 'pointer',
        color: active ? C.accent : C.muted,
        // The whole 56px column is the target, not just the icon. Anything
        // smaller and the bar feels unreliable in a way people cannot name.
        py: 0.75,
        // No tap flash, no long-press text selection: both read as "web page"
        // rather than "app".
        WebkitTapHighlightColor: 'transparent',
        userSelect: 'none',
        transition: 'color 120ms',
      }}
    >
      <Box sx={{ position: 'relative', display: 'flex' }}>
        {icon}
        {dot && (
          <Box sx={{
            position: 'absolute', top: -1, right: -3,
            width: 7, height: 7, borderRadius: '50%',
            background: tokens.status.success,
            boxShadow: `0 0 6px ${tokens.status.success}`,
          }} />
        )}
      </Box>
      <Typography sx={{
        fontSize: '0.64rem', fontWeight: active ? 600 : 500,
        lineHeight: 1, letterSpacing: '0.01em',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        maxWidth: '100%',
      }}>
        {label}
      </Typography>
    </Box>
  )
}
