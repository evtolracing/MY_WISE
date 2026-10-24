// src/pages/Admin/FallbackChain.jsx
//
// The models a surface tries, in order, when the one above cannot answer —
// wrong key, empty balance, outage. The chosen model is first; these follow it.

import { useState } from 'react'
import { Box, IconButton, MenuItem, Select, Stack, Tooltip, Typography } from '@mui/material'
import {
  ArrowUpwardRounded, ArrowDownwardRounded, CloseRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'

export default function FallbackChain({ chain, primary, options, busy, onChange }) {
  const [pick, setPick] = useState('')

  const nameOf = (id) => options.find((m) => m.model === id)?.display_name || id
  const live = new Set(options.map((m) => m.model))
  const addable = options.filter((m) => m.model !== primary && !chain.includes(m.model))

  const move = (i, delta) => {
    const next = [...chain]
    const j = i + delta
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }

  return (
    <Box sx={{ pl: { sm: '86px' } }}>
      {chain.length === 0 ? (
        <Typography sx={{ fontSize: '0.76rem', color: tokens.text.muted, mb: 0.75 }}>
          No fallbacks chosen. If the model above cannot answer, it moves to the plan’s Claude model.
        </Typography>
      ) : (
        <Stack spacing={0.5} sx={{ mb: 1 }}>
          {chain.map((id, i) => (
            <Stack key={id} direction="row" alignItems="center" spacing={0.5}>
              <Typography sx={{ fontSize: '0.74rem', color: tokens.text.muted, width: 56 }}>
                then {i + 1}
              </Typography>
              <Typography sx={{ fontSize: '0.82rem', color: tokens.text.primary, minWidth: 200 }}>
                {nameOf(id)}
              </Typography>
              {!live.has(id) && (
                <Typography sx={{ fontSize: '0.72rem', color: tokens.status.warning }}>
                  not in service — skipped
                </Typography>
              )}
              <Tooltip title="Try earlier">
                <span>
                  <IconButton size="small" disabled={busy || i === 0} onClick={() => move(i, -1)}>
                    <ArrowUpwardRounded sx={{ fontSize: 15 }} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title="Try later">
                <span>
                  <IconButton size="small" disabled={busy || i === chain.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDownwardRounded sx={{ fontSize: 15 }} />
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title="Remove">
                <span>
                  <IconButton size="small" disabled={busy} onClick={() => onChange(chain.filter((m) => m !== id))}>
                    <CloseRounded sx={{ fontSize: 15 }} />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          ))}
        </Stack>
      )}

      {addable.length > 0 && (
        <Select
          size="small"
          displayEmpty
          value={pick}
          disabled={busy || chain.length >= 10}
          onChange={(e) => { setPick(''); onChange([...chain, e.target.value]) }}
          sx={{ minWidth: 280, fontSize: '0.8rem' }}
        >
          <MenuItem value="" disabled sx={{ fontSize: '0.8rem' }}>Add a fallback…</MenuItem>
          {addable.map((m) => (
            <MenuItem key={m.model} value={m.model} sx={{ fontSize: '0.8rem' }}>
              {m.display_name || m.model}
            </MenuItem>
          ))}
        </Select>
      )}
    </Box>
  )
}
