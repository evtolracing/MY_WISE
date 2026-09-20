import { useState } from 'react'
import {
  Box, Typography, IconButton, TextField, InputAdornment,
  alpha, Tooltip,
} from '@mui/material'
import {
  AddRounded, SearchRounded, ChatRounded, DeleteRounded,
} from '@mui/icons-material'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { db } from '@/lib/supabase'
import { toast } from '@/lib/toast'
import { useAuthStore } from '@/store/auth'
import { tokens } from '@/theme'
import { formatDistanceToNow } from 'date-fns'
import AnimatedList from '@/components/common/AnimatedList'
import * as ScrollArea from '@radix-ui/react-scroll-area'
import { useConfirm } from '@/hooks/useConfirm'

export default function ConversationSidebar({ activeId, onSelect, onNew }) {
  const [search, setSearch] = useState('')
  const qc = useQueryClient()

  const { user } = useAuthStore()
  const { confirm, dialog: confirmDialog } = useConfirm()

  const { data: conversations = [], isLoading } = useQuery({
    queryKey: ['conversations'],
    queryFn: async () => {
      const { data } = await db.conversations.list()
      return data ?? []
    },
    // Every other query in the app carries this gate; this one was missing it,
    // so on a cold load it fired before the session existed, came back empty
    // (row-level security has nothing to show an anonymous request) and had to
    // be fetched a second time once auth settled.
    enabled: !!user,
  })

  const handleDelete = (e, conversation) => {
    // stopPropagation because the row itself selects the conversation —
    // without it, asking to delete one also opens it.
    e.stopPropagation()
    confirm({
      title: conversation.title ? `Delete "${conversation.title}"?` : 'Delete this conversation?',
      body: 'Every message in it goes too. This cannot be undone.',
      onConfirm: async () => {
        const { error } = await db.conversations.delete(conversation.id)
        if (error) { toast.error(`Could not delete it: ${error.message}`); return }
        qc.invalidateQueries({ queryKey: ['conversations'] })
        if (conversation.id === activeId) onNew()
      },
    })
  }

  const filtered = conversations.filter((c) =>
    c.title?.toLowerCase().includes(search.toLowerCase())
  )

  return (
    <Box sx={{
      width: 260, flexShrink: 0, height: '100%',
      display: 'flex', flexDirection: 'column',
      borderRight: `1px solid ${tokens.border.subtle}`,
      background: tokens.bg.surface,
    }}>
      {/* Header */}
      <Box sx={{
        px: 2, py: 1.75,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        borderBottom: `1px solid ${tokens.border.subtle}`,
        flexShrink: 0,
      }}>
        <Typography variant="h4">Conversations</Typography>
        <Tooltip title="New conversation">
          <IconButton size="small" onClick={onNew} sx={{
            bgcolor: alpha(tokens.gold[400], 0.1),
            color: tokens.gold[400],
            '&:hover': { bgcolor: alpha(tokens.gold[400], 0.2) },
            borderRadius: '8px',
          }}>
            <AddRounded sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      </Box>

      {/* Search */}
      <Box sx={{ px: 1.5, py: 1, flexShrink: 0 }}>
        <TextField
          placeholder="Search…"
          size="small"
          fullWidth
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchRounded sx={{ fontSize: 14, color: tokens.text.muted }} />
              </InputAdornment>
            ),
          }}
          sx={{ '& .MuiOutlinedInput-root': { fontSize: '0.8rem' } }}
        />
      </Box>

      {/* Conversation list */}
      <ScrollArea.Root style={{ flex: 1, overflow: 'hidden' }}>
        <ScrollArea.Viewport style={{ height: '100%', padding: '4px 8px' }}>
          <AnimatedList>
            {isLoading ? (
              <Box sx={{ p: 2, textAlign: 'center' }}>
                <Typography variant="caption">Loading…</Typography>
              </Box>
            ) : filtered.length === 0 ? (
              <Box sx={{ p: 2, textAlign: 'center' }}>
                <ChatRounded sx={{ fontSize: 28, color: tokens.text.muted, mb: 1, opacity: 0.4 }} />
                <Typography variant="caption" sx={{ display: 'block' }}>
                  {search ? 'No results' : 'No conversations yet'}
                </Typography>
              </Box>
            ) : (
              filtered.map((conv) => (
                <ConvItem
                  key={conv.id}
                  conv={conv}
                  active={conv.id === activeId}
                  onSelect={() => onSelect(conv.id)}
                  onDelete={(e) => handleDelete(e, conv)}
                />
              ))
            )}
          </AnimatedList>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar orientation="vertical" style={{ width: 4 }}>
          <ScrollArea.Thumb style={{ background: tokens.border.strong, borderRadius: 2 }} />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>

      {confirmDialog}
    </Box>
  )
}

function ConvItem({ conv, active, onSelect, onDelete }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Box
      onClick={onSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      sx={{
        px: 1.5, py: 1.25, mb: 0.25, borderRadius: '8px',
        cursor: 'pointer', transition: 'background 0.12s',
        position: 'relative',
        background: active ? alpha(tokens.gold[400], 0.1) : 'transparent',
        border: `1px solid ${active ? alpha(tokens.gold[400], 0.2) : 'transparent'}`,
        '&:hover': { background: active ? alpha(tokens.gold[400], 0.1) : tokens.border.subtle },
      }}
    >
      <Typography sx={{
        fontSize: '0.82rem',
        fontWeight: active ? 600 : 400,
        color: active ? tokens.text.primary : tokens.text.secondary,
        overflow: 'hidden', textOverflow: 'ellipsis',
        display: '-webkit-box', WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
        lineHeight: 1.35,
        mb: 0.4,
        pr: hovered ? 2.5 : 0,
      }}>
        {conv.title || 'New Conversation'}
      </Typography>
      <Typography variant="caption">
        {formatDistanceToNow(new Date(conv.updated_at || conv.created_at), { addSuffix: true })}
      </Typography>
      {hovered && (
        <Tooltip title="Delete conversation">
          <IconButton
            size="small"
            onClick={onDelete}
            sx={{
              position: 'absolute', top: 6, right: 4,
              color: tokens.text.muted, p: 0.25,
              '&:hover': { color: tokens.status.error },
            }}
          >
            <DeleteRounded sx={{ fontSize: 13 }} />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  )
}
