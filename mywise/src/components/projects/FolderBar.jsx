// src/components/projects/FolderBar.jsx
//
// The row of folders above the task list.
//
// Three jobs at once, and they belong together: it is the filter, it is where
// folders are made, and it is what you drag tasks onto. The moment somebody
// wants a folder is the moment they are looking at tasks that ought to be in
// one — not later, in a settings screen they have to go and find.

import {
  Box, Chip, Typography, alpha, IconButton, Tooltip, Skeleton,
} from '@mui/material'
import {
  AddRounded, EditRounded, InventoryRounded, FolderOpenRounded,
  FolderOffRounded, ErrorOutlineRounded, SegmentRounded, CloseRounded,
} from '@mui/icons-material'
import { useDroppable } from '@dnd-kit/core'
import { tokens } from '@/theme'

/**
 * How much is still open, or null for nothing to show.
 *
 * Zero shows nothing rather than a `0`. A finished folder does not need a
 * nought beside it, a row of them is just noise, and the sidebar already
 * behaves this way — two different answers to the same question across two
 * views of the same list is how people stop trusting the number.
 */
function count(progress) {
  const open = progress?.open ?? 0
  return open > 0 ? open : null
}

/** The id a folder is known by while something is being dragged over it. */
const folderDropId = (id) => `folder:${id}`
const UNFILE_DROP_ID = 'folder:none'

function FolderChip({ project: p, on, open, onSelect }) {
  // `disabled` is not passed: a chip is always a drop target. dnd-kit simply
  // never reports it as `over` unless a drag is actually happening.
  const { setNodeRef, isOver } = useDroppable({
    id: folderDropId(p.id),
    data: { projectId: p.id },
  })

  const accent = p.color || tokens.gold[400]

  return (
    <Chip
      ref={setNodeRef}
      size="small"
      // Clicking the folder you are already in takes you back out, which
      // matches every other filter chip on this page.
      onClick={() => onSelect(on ? null : p.id)}
      // Before `label`, deliberately: the style audit finds the element a
      // `cursor: 'pointer'` belongs to by scanning back to the nearest '<',
      // and a label full of JSX would put a nested tag in the way and make
      // this read as a decorative div.
      sx={{
        cursor: 'pointer',
        transition: 'transform 0.12s, background 0.12s, border-color 0.12s',
        // While a task is over it, the chip grows and lights up in its own
        // colour. Without a target that answers back, dropping is a guess.
        transform: isOver ? 'scale(1.09)' : 'none',
        bgcolor: isOver
          ? alpha(accent, 0.3)
          : on ? alpha(accent, 0.16) : tokens.bg.overlay,
        border: `1px solid ${isOver ? accent : on ? alpha(accent, 0.5) : tokens.border.default}`,
        boxShadow: isOver ? `0 0 0 3px ${alpha(accent, 0.22)}` : 'none',
        color: isOver || on ? accent : tokens.text.secondary,
        fontWeight: isOver || on ? 600 : 400,
        '&:hover': { borderColor: alpha(accent, 0.45) },
      }}
      label={
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6 }}>
          <span>{p.icon ?? '📁'}</span>
          <span>{p.name}</span>
          {open != null && (
            <Box component="span" sx={{
              fontSize: '0.66rem',
              color: isOver || on ? accent : tokens.text.muted,
              fontVariantNumeric: 'tabular-nums',
            }}>
              {open}
            </Box>
          )}
        </Box>
      }
    />
  )
}

/**
 * Where you drop something to take it OUT of its folder.
 *
 * Only while a drag is in flight, and only when what is being dragged is
 * actually in a folder — a permanent "unfile" target sitting in the bar would
 * be a control that does nothing almost all of the time.
 */
function UnfileZone() {
  const { setNodeRef, isOver } = useDroppable({ id: UNFILE_DROP_ID, data: { projectId: null } })
  return (
    <Chip
      ref={setNodeRef}
      size="small"
      icon={<FolderOffRounded sx={{ fontSize: 15 }} />}
      label="Out of any folder"
      sx={{
        transition: 'transform 0.12s, background 0.12s',
        transform: isOver ? 'scale(1.09)' : 'none',
        bgcolor: isOver ? alpha(tokens.text.muted, 0.25) : 'transparent',
        border: `1px dashed ${isOver ? tokens.text.secondary : tokens.border.default}`,
        color: isOver ? tokens.text.primary : tokens.text.muted,
        fontSize: '0.72rem',
      }}
    />
  )
}

export default function FolderBar({
  projects = [],
  progressById,
  activeId = null,
  loading = false,
  needsMigration = false,
  dragging = false,
  draggingFiled = false,
  sectionCount = 0,
  openSection = null,
  onSelect,
  onClearSection,
  onCreate,
  onEdit,
  onSections,
  onShowArchived,
  hasArchived = false,
}) {
  const active = projects.find((p) => p.id === activeId) ?? null

  if (loading) {
    return (
      <Box sx={{ display: 'flex', gap: 0.75, mb: 2 }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" width={110} height={26} />)}
      </Box>
    )
  }

  // Said out loud rather than left to look like "you have not made one yet".
  // Those two states are identical on screen and completely different to fix,
  // and guessing wrong costs somebody an afternoon.
  if (needsMigration) {
    return (
      <Box sx={{
        display: 'flex', alignItems: 'center', gap: 1, mb: 2.5,
        px: 1.75, py: 1.25, borderRadius: '10px',
        border: `1px solid ${alpha(tokens.status.warning, 0.35)}`,
        background: alpha(tokens.status.warning, 0.07),
      }}>
        <ErrorOutlineRounded sx={{ fontSize: 17, color: tokens.status.warning, flexShrink: 0 }} />
        <Typography sx={{ fontSize: '0.82rem', color: tokens.text.secondary }}>
          Folders need one more database migration before they work —{' '}
          <Box component="code" sx={{
            fontFamily: 'ui-monospace, monospace', fontSize: '0.78rem',
            px: 0.5, borderRadius: '4px', background: tokens.bg.overlay,
          }}>
            20260920030000_projects.sql
          </Box>
          . Everything else on this page is unaffected.
        </Typography>
      </Box>
    )
  }

  return (
    <Box sx={{ mb: 2.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
        <Typography sx={{
          fontSize: '0.7rem', fontWeight: 700, letterSpacing: '0.09em',
          textTransform: 'uppercase', color: tokens.text.muted, mr: 0.5,
        }}>
          Folders
        </Typography>

        {projects.length === 0 && (
          <Typography variant="caption" sx={{ color: tokens.text.muted, mr: 0.5 }}>
            None yet — a folder is one finite piece of work, like a trip or a remodel.
          </Typography>
        )}

        {projects.map((p) => (
          <FolderChip
            key={p.id}
            project={p}
            on={p.id === activeId}
            open={count(progressById?.get(p.id))}
            onSelect={onSelect}
          />
        ))}

        {dragging && draggingFiled && <UnfileZone />}

        <Tooltip title="New folder">
          <IconButton size="small" onClick={onCreate} aria-label="New folder"
            sx={{ color: tokens.text.muted, '&:hover': { color: tokens.gold[400] } }}>
            <AddRounded sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>

        {/* Only offered once something has actually been archived, so it is
            not a button that opens an empty list. */}
        {hasArchived && (
          <Tooltip title="Archived folders">
            <IconButton size="small" onClick={onShowArchived} aria-label="Archived folders"
              sx={{ color: tokens.text.muted, '&:hover': { color: tokens.text.secondary } }}>
              <InventoryRounded sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        )}
      </Box>

      {/* Said once, while a drag is actually happening. A permanent
          "you can drag things here" line is an instruction nobody reads. */}
      {dragging && projects.length > 0 && (
        <Typography variant="caption" sx={{ display: 'block', mt: 1, color: tokens.gold[400] }}>
          Drop on a folder to file it there.
        </Typography>
      )}

      {/* The open folder's own line: where you are, what it is for, and how
          to edit it. */}
      {active && !dragging && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1,
          mt: 1.25, pl: 0.25,
        }}>
          <FolderOpenRounded sx={{ fontSize: 15, color: active.color, flexShrink: 0 }} />

          {openSection ? (
            // Inside one part of the folder. The folder name is the way back
            // up — without it the only route out of a section is the browser
            // back button, and the page gives no sign you are in one.
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flex: 1, minWidth: 0 }}>
              <Box
                component="button"
                type="button"
                onClick={onClearSection}
                sx={{
                  background: 'none', border: 0, font: 'inherit', cursor: 'pointer',
                  fontSize: '0.8rem', color: tokens.text.muted, px: 0.25,
                  borderRadius: '5px',
                  '&:hover': { color: active.color, background: alpha(active.color, 0.1) },
                }}
              >
                {active.name}
              </Box>
              <Typography sx={{ fontSize: '0.8rem', color: tokens.text.muted }}>›</Typography>
              <Typography sx={{
                fontSize: '0.8rem', fontWeight: 600, color: active.color,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {openSection.name}
              </Typography>
              <Tooltip title="Back to the whole folder">
                <IconButton size="small" onClick={onClearSection}
                  aria-label="Back to the whole folder"
                  sx={{ color: tokens.text.muted, p: 0.3, '&:hover': { color: active.color } }}>
                  <CloseRounded sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>
            </Box>
          ) : (
            <Typography sx={{ fontSize: '0.8rem', color: tokens.text.secondary, flex: 1, minWidth: 0 }}>
              {active.description || `Everything filed under ${active.name}.`}
              {active.life_areas?.name && (
                <Box component="span" sx={{ color: tokens.text.muted }}>
                  {' · '}{active.life_areas.name}
                </Box>
              )}
            </Typography>
          )}
          {/* The way into naming the parts of this folder. Here rather than
              on the folder form, because you decide a folder needs sections
              while looking at the tasks that want them, not while typing its
              name. */}
          {onSections && (
            <Tooltip title={sectionCount > 0 ? 'Sections in this folder' : 'Break this folder into sections'}>
              <IconButton size="small" onClick={() => onSections(active)}
                aria-label="Sections in this folder"
                sx={{
                  color: sectionCount > 0 ? active.color : tokens.text.muted,
                  '&:hover': { color: active.color },
                }}>
                <SegmentRounded sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title="Edit this folder">
            <IconButton size="small" onClick={() => onEdit(active)} aria-label="Edit this folder"
              sx={{ color: tokens.text.muted, '&:hover': { color: tokens.gold[400] } }}>
              <EditRounded sx={{ fontSize: 15 }} />
            </IconButton>
          </Tooltip>
        </Box>
      )}
    </Box>
  )
}
