// src/pages/Journey/index.jsx
//
// The Spiritual Journey section.
//
// Tabs, with Today first and selected by default. That ordering is the whole
// navigation design: someone opening this page almost always wants the one
// thing they are meant to do now, and making them choose between six sections
// before anything happens is how a daily practice becomes a weekly one.
//
// The page stays quieter than the rest of the app throughout — serif headings,
// generous space, no urgency colours. Tasks benefit from pressure. This does
// not.

import { useState } from 'react'
import {
  Box, Stack, Tabs, Tab, Badge, useMediaQuery, useTheme,
} from '@mui/material'
import { SelfImprovementRounded } from '@mui/icons-material'
import { tokens } from '@/theme'
import { JourneyHeading } from '@/components/journey/Scripture'

import Today from '@/components/journey/Today'
import PathsPanel from '@/components/journey/PathsPanel'
import PrayerPanel from '@/components/journey/PrayerPanel'
import ReadThroughPanel from '@/components/journey/ReadThrough'
import HighlightsPanel from '@/components/journey/Highlights'
import MemorisePanel, { MemoriseDialog } from '@/components/journey/Memorise'
import Stillness from '@/components/journey/Stillness'
import Rhythm from '@/components/journey/Rhythm'
import { LectioDialog } from '@/components/journey/Lectio'

import { useMemoryCards } from '@/hooks/usePractice'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get accent() { return tokens.gold[400] },
}

const TABS = [
  ['Today', Today],
  ['Paths', PathsPanel],
  ['Prayer', PrayerPanel],
  ['Read', ReadThroughPanel],
  ['Saved', HighlightsPanel],
  ['Memorise', MemorisePanel],
  ['Stillness', Stillness],
  ['Rhythm', Rhythm],
]

export default function JourneyPage() {
  const [tab, setTab] = useState(0)
  const [memorising, setMemorising] = useState(false)
  const [lectio, setLectio] = useState(null)

  const { due } = useMemoryCards()
  const theme = useTheme()
  const narrow = useMediaQuery(theme.breakpoints.down('sm'))

  const Panel = TABS[tab][1]

  // Passed down so any passage anywhere can open a slow reading or the review
  // queue, without each panel needing its own copy of the dialog.
  const shared = {
    onOpenMemorise: () => setMemorising(true),
    onOpenLectio: (passage) => setLectio(passage),
    onReview: () => setMemorising(true),
  }

  return (
    <Box sx={{
      maxWidth: 780, mx: 'auto',
      // 12px on a phone, and never under the notch in landscape.
      px: { xs: 'max(12px, var(--safe-left))', sm: 3 },
      // Clear of the tab bar as well as the home indicator.
      pb: { xs: 'calc(32px + var(--bottom-nav))', md: 10 },
    }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 0.5, pt: 1 }}>
        <SelfImprovementRounded sx={{ color: C.accent, fontSize: 26 }} />
        <JourneyHeading size="1.5rem">Spiritual Journey</JourneyHeading>
      </Stack>

      <Tabs
        value={tab}
        onChange={(_, v) => setTab(v)}
        variant="scrollable"
        scrollButtons={narrow ? 'auto' : false}
        allowScrollButtonsMobile
        sx={{
          mt: 2.5, mb: 4,
          minHeight: 38,
          borderBottom: `1px solid ${C.border}`,
          '& .MuiTab-root': {
            minHeight: 38, px: 1.75,
            fontSize: '0.84rem', textTransform: 'none',
            color: C.muted,
            '&.Mui-selected': { color: C.accent },
          },
          '& .MuiTabs-indicator': { backgroundColor: C.accent, height: 1.5 },
        }}
      >
        {TABS.map(([label], _i) => (
          <Tab
            key={label}
            label={
              // The only badge on the page, and only when something is
              // genuinely waiting. A permanent count on every tab would turn
              // the section into a list of obligations.
              label === 'Memorise' && due.length > 0 ? (
                <Badge
                  badgeContent={due.length}
                  sx={{
                    '& .MuiBadge-badge': {
                      right: -12, top: 2, fontSize: '0.62rem', height: 15, minWidth: 15,
                      backgroundColor: C.accent, color: '#1a1408',
                    },
                  }}
                >
                  {label}
                </Badge>
              ) : label
            }
          />
        ))}
      </Tabs>

      <Panel {...shared} />

      <MemoriseDialog open={memorising} onClose={() => setMemorising(false)} />
      <LectioDialog open={Boolean(lectio)} passage={lectio} onClose={() => setLectio(null)} />
    </Box>
  )
}
