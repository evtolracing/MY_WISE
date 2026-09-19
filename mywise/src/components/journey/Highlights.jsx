// src/components/journey/Highlights.jsx
//
// Passages you have marked, and the collections you have gathered them into.
//
// This is the page that turns the knowledge base from a search box into
// something you have built. The collections are the point: "verses for hard
// days" is a thing someone assembles over a year and then actually opens on a
// hard day.

import { useState } from 'react'
import {
  Box, Typography, Paper, Stack, Button, Chip, IconButton, Tooltip, TextField,
  Dialog, DialogTitle, DialogContent, DialogActions, Menu, MenuItem, alpha,
} from '@mui/material'
import {
  AddRounded, DeleteOutlineRounded, PsychologyRounded, FolderOutlined,
  MoreHorizRounded, SelfImprovementRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import Scripture, { JourneyHeading, Eyebrow } from './Scripture'
import { useHighlights, useHighlightActions, useCollections } from '@/hooks/usePractice'
import ConfirmDialog from '@/components/common/ConfirmDialog'

const C = {
  get border() { return tokens.border.default },
  get muted() { return tokens.text.muted },
  get primary() { return tokens.text.primary },
  get secondary() { return tokens.text.secondary },
  get accent() { return tokens.gold[400] },
  get calm() { return tokens.sage[400] },
}

export default function HighlightsPanel({ onOpenLectio }) {
  const { data: highlights = [] } = useHighlights()
  const actions = useHighlightActions()
  const collections = useCollections()

  const [filter, setFilter] = useState(null)     // collection id, or null for all
  const [menu, setMenu] = useState(null)         // { anchor, highlight }
  const [confirm, setConfirm] = useState(null)
  const [naming, setNaming] = useState(false)

  const sets = collections.data ?? []

  const inFilter = (h) => {
    if (!filter) return true
    const set = sets.find((s) => s.id === filter)
    return (set?.collection_items ?? []).some((i) => i.highlight_id === h.id)
  }
  const shown = highlights.filter(inFilter)

  return (
    <Stack spacing={3}>
      <Stack direction="row" alignItems="flex-start" spacing={2}>
        <Box sx={{ flex: 1 }}>
          <JourneyHeading size="1.2rem">Saved passages</JourneyHeading>
          <Typography sx={{ fontSize: '0.85rem', color: C.muted, mt: 0.5, lineHeight: 1.7 }}>
            What you have marked, and the sets you have gathered.
          </Typography>
        </Box>
        <Button variant="outlined" startIcon={<AddRounded />} onClick={() => setNaming(true)}
          sx={{ textTransform: 'none', fontSize: '0.84rem', whiteSpace: 'nowrap' }}>
          New set
        </Button>
      </Stack>

      {/* ── Collection filter ──────────────────────────────────────────── */}
      {sets.length > 0 && (
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          <Chip
            size="small" label="Everything"
            onClick={() => setFilter(null)}
            variant={filter === null ? 'filled' : 'outlined'}
            sx={{
              borderColor: C.border,
              color: filter === null ? C.accent : C.secondary,
              background: filter === null ? alpha(C.accent, 0.12) : 'transparent',
            }}
          />
          {sets.map((s) => (
            <Chip
              key={s.id} size="small"
              label={`${s.icon ?? '✦'} ${s.name}`}
              onClick={() => setFilter(s.id)}
              variant={filter === s.id ? 'filled' : 'outlined'}
              sx={{
                borderColor: C.border,
                color: filter === s.id ? C.accent : C.secondary,
                background: filter === s.id ? alpha(C.accent, 0.12) : 'transparent',
              }}
            />
          ))}
        </Stack>
      )}

      {shown.length === 0 ? (
        <Paper sx={{ p: 3.5, textAlign: 'center', background: 'transparent',
                     border: `1px dashed ${C.border}` }}>
          <Typography sx={{ fontSize: '0.88rem', color: C.muted, lineHeight: 1.7,
                            maxWidth: 420, mx: 'auto' }}>
            {filter
              ? 'Nothing in this set yet.'
              : 'Nothing saved yet. There is a bookmark on every passage in the app — on your daily reading, in search results, inside a path.'}
          </Typography>
        </Paper>
      ) : (
        <Stack spacing={2.5}>
          {shown.map((h) => (
            <Paper key={h.id} sx={{ p: 2.5, background: 'transparent',
                                    border: `1px solid ${C.border}` }}>
              <Scripture
                reference={h.reference}
                text={h.content}
                source={h.source_title}
                size="compact"
              />

              {h.note && (
                <Typography sx={{ fontSize: '0.84rem', color: C.secondary, mt: 1.5,
                                  pl: 2.25, lineHeight: 1.7, fontStyle: 'italic' }}>
                  {h.note}
                </Typography>
              )}

              <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                <Button size="small" startIcon={<PsychologyRounded sx={{ fontSize: 15 }} />}
                  onClick={() => actions.memorise.mutate(h)}
                  sx={{ textTransform: 'none', fontSize: '0.78rem', color: C.secondary }}>
                  Memorise
                </Button>
                <Button size="small" startIcon={<SelfImprovementRounded sx={{ fontSize: 15 }} />}
                  onClick={() => onOpenLectio?.({
                    reference: h.reference, passage: h.content,
                    sourceTitle: h.source_title, chunkId: h.chunk_id,
                  })}
                  sx={{ textTransform: 'none', fontSize: '0.78rem', color: C.secondary }}>
                  Sit with it
                </Button>
                <Box sx={{ flex: 1 }} />
                <IconButton size="small" onClick={(e) => setMenu({ anchor: e.currentTarget, highlight: h })}>
                  <MoreHorizRounded sx={{ fontSize: 18, color: C.muted }} />
                </IconButton>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}

      <Menu
        anchorEl={menu?.anchor}
        open={Boolean(menu)}
        onClose={() => setMenu(null)}
      >
        {sets.map((s) => (
          <MenuItem key={s.id} sx={{ fontSize: '0.86rem' }}
            onClick={() => {
              collections.addItem.mutate({ collectionId: s.id, highlightId: menu.highlight.id })
              setMenu(null)
            }}>
            <FolderOutlined sx={{ fontSize: 16, mr: 1.25, color: C.muted }} />
            Add to {s.name}
          </MenuItem>
        ))}
        <MenuItem sx={{ fontSize: '0.86rem' }}
          onClick={() => {
            setConfirm({ id: menu.highlight.id, reference: menu.highlight.reference })
            setMenu(null)
          }}>
          <DeleteOutlineRounded sx={{ fontSize: 16, mr: 1.25, color: C.muted }} />
          Remove
        </MenuItem>
      </Menu>

      <NewCollectionDialog
        open={naming}
        onClose={() => setNaming(false)}
        onCreate={(v) => collections.create.mutate(v, { onSuccess: () => setNaming(false) })}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm ? `Remove ${confirm.reference ?? 'this passage'}?` : ''}
        body="It comes out of your saved passages and any sets it is in. The text stays in your library."
        confirmLabel="Remove"
        destructive
        onCancel={() => setConfirm(null)}
        onConfirm={() => { actions.remove.mutate(confirm.id); setConfirm(null) }}
      />
    </Stack>
  )
}

function NewCollectionDialog({ open, onClose, onCreate }) {
  const [name, setName] = useState('')
  const [icon, setIcon] = useState('✦')

  const ICONS = ['✦', '☾', '✧', '❖', '✚', '♡', '☘', '⛰']

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontSize: '1.05rem' }}>A new set</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <TextField
            label="Call it" size="small" fullWidth autoFocus
            value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Verses for hard days"
          />
          <Box>
            <Eyebrow>Mark</Eyebrow>
            <Stack direction="row" spacing={0.5} sx={{ mt: 1 }}>
              {ICONS.map((i) => (
                <IconButton key={i} size="small" onClick={() => setIcon(i)}
                  sx={{
                    width: 32, height: 32, fontSize: '1rem',
                    color: icon === i ? C.accent : C.muted,
                    background: icon === i ? alpha(C.accent, 0.12) : 'transparent',
                  }}>
                  {i}
                </IconButton>
              ))}
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disabled={!name.trim()}
          onClick={() => onCreate({ name: name.trim(), icon })}
          sx={{ textTransform: 'none' }}>
          Create
        </Button>
      </DialogActions>
    </Dialog>
  )
}
