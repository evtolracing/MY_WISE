// src/pages/SharedPath/index.jsx
//
// A path someone was sent. No account needed.
//
// This is the only page in the app a signed-out visitor can reach with data on
// it, so what it shows is deliberately narrow: the plan, and nothing else. Not
// who made it, not how far along they are, not a word of what they wrote. The
// database function enforces that; this page could not show more if it tried.

import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { Box, Typography, Stack, Button, CircularProgress, alpha } from '@mui/material'
import { SelfImprovementRounded } from '@mui/icons-material'
import { supabase } from '@/lib/supabase'
import { tokens } from '@/theme'
import Scripture, { JourneyHeading, Eyebrow } from '@/components/journey/Scripture'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
}

export default function SharedPathPage() {
  const { token } = useParams()
  const [state, setState] = useState({ loading: true, rows: [] })

  useEffect(() => {
    let cancelled = false
    supabase.rpc('get_shared_path', { share_token: token })
      .then(({ data, error }) => {
        if (cancelled) return
        setState({ loading: false, rows: error ? [] : (data ?? []) })
      })
    return () => { cancelled = true }
  }, [token])

  if (state.loading) {
    return <Box sx={{ py: 10, textAlign: 'center' }}><CircularProgress size={24} /></Box>
  }

  // A revoked, expired or invented token all land here, and all say the same
  // thing. Distinguishing them would tell someone probing which tokens exist.
  if (state.rows.length === 0) {
    return (
      <Box sx={{ maxWidth: 520, mx: 'auto', py: 12, px: 3, textAlign: 'center' }}>
        <JourneyHeading size="1.3rem" sx={{ mb: 1.5 }}>This link is not available</JourneyHeading>
        <Typography sx={{ fontSize: '0.9rem', color: C.muted, lineHeight: 1.8 }}>
          It may have been turned off, or it may never have existed. Ask whoever
          sent it for a new one.
        </Typography>
      </Box>
    )
  }

  const { title, theme, total_days, source_titles } = state.rows[0]

  return (
    <Box sx={{ maxWidth: 680, mx: 'auto', px: { xs: 2.5, sm: 4 }, py: { xs: 5, sm: 8 }, pb: 12 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2 }}>
        <SelfImprovementRounded sx={{ color: C.accent, fontSize: 22 }} />
        <Eyebrow colour={C.accent}>A shared path</Eyebrow>
      </Stack>

      <JourneyHeading size="2rem" sx={{ mb: 1 }}>{title}</JourneyHeading>
      <Typography sx={{ fontSize: '0.88rem', color: C.muted, mb: 6 }}>
        {total_days} {total_days === 1 ? 'day' : 'days'}
        {theme && ` · ${theme}`}
        {source_titles?.length > 0 && ` · readings from ${source_titles.join(', ')}`}
      </Typography>

      <Stack spacing={5}>
        {state.rows.map((row) => (
          <Box key={row.day}>
            <Eyebrow>Day {row.day}</Eyebrow>
            <JourneyHeading size="1.2rem" sx={{ mt: 0.75, mb: row.reading_text ? 2 : 1.25 }}>
              {row.step_title}
            </JourneyHeading>

            {row.reading_text && (
              <Scripture
                reference={row.reading_reference}
                text={row.reading_text}
                size="normal"
                sx={{ mb: 2 }}
              />
            )}

            {row.reflection_prompt && (
              <Typography sx={{ fontSize: '0.95rem', color: C.primary, lineHeight: 1.8 }}>
                {row.reflection_prompt}
              </Typography>
            )}

            {row.practice && (
              <Typography sx={{ fontSize: '0.88rem', color: C.secondary, mt: 1.5,
                                lineHeight: 1.7 }}>
                {row.practice}
              </Typography>
            )}
          </Box>
        ))}
      </Stack>

      <Box sx={{ mt: 10, pt: 4, borderTop: `1px solid ${C.border}`, textAlign: 'center' }}>
        <Typography sx={{ fontSize: '0.85rem', color: C.muted, mb: 2, lineHeight: 1.7 }}>
          Shared from MY WISE.
        </Typography>
        <Button component={Link} to="/" variant="outlined" size="small"
          sx={{ textTransform: 'none' }}>
          Make one of your own
        </Button>
      </Box>
    </Box>
  )
}
