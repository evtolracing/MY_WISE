// src/components/projects/ArchivedFolders.jsx
//
// Where finished folders go.
//
// Archiving is offered instead of deleting because a folder that held six
// months of work is a record of that work, and the app has no undo. This is
// the list you come back to.

import { Box, Typography, Button, alpha } from '@mui/material'
import { UnarchiveRounded, DeleteOutlineRounded } from '@mui/icons-material'
import { tokens } from '@/theme'

export default function ArchivedFolders({
  projects = [], progressById, onRestore, onDelete,
}) {
  if (projects.length === 0) {
    return (
      <Typography sx={{ color: tokens.text.muted, fontSize: '0.88rem', py: 2 }}>
        Nothing archived. When a piece of work is finished, archive its folder — it leaves the
        sidebar and every task inside it stays exactly where it is.
      </Typography>
    )
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
      <Typography variant="caption" sx={{ color: tokens.text.muted, mb: 0.5 }}>
        These are off your sidebar. Their tasks are still in your list.
      </Typography>

      {projects.map((p) => {
        const counts = progressById?.get(p.id)
        return (
          <Box
            key={p.id}
            sx={{
              display: 'flex', alignItems: 'center', gap: 1.25,
              p: 1.5, borderRadius: '10px',
              border: `1px solid ${tokens.border.subtle}`,
              background: alpha(p.color || tokens.text.muted, 0.05),
            }}
          >
            <Box sx={{ fontSize: '1.1rem', flexShrink: 0 }}>{p.icon ?? '📁'}</Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{
                fontSize: '0.88rem', fontWeight: 600, color: tokens.text.primary,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>
                {p.name}
              </Typography>
              <Typography variant="caption" sx={{ color: tokens.text.muted }}>
                {counts
                  ? `${counts.total} task${counts.total === 1 ? '' : 's'}${counts.open > 0 ? `, ${counts.open} still open` : ''}`
                  : 'Archived'}
              </Typography>
            </Box>

            <Button size="small" startIcon={<UnarchiveRounded sx={{ fontSize: 15 }} />}
              onClick={() => onRestore(p.id)}
              sx={{ fontSize: '0.74rem', flexShrink: 0 }}>
              Restore
            </Button>
            <Button size="small" startIcon={<DeleteOutlineRounded sx={{ fontSize: 15 }} />}
              onClick={() => onDelete(p)}
              sx={{ fontSize: '0.74rem', color: tokens.status.error, flexShrink: 0 }}>
              Delete
            </Button>
          </Box>
        )
      })}
    </Box>
  )
}
