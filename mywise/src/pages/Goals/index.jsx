import { useState } from 'react'
import {
  Box, Typography, Button, Grid, alpha,
  ToggleButton, ToggleButtonGroup, Skeleton, TextField,
  InputAdornment,
} from '@mui/material'
import {
  AddRounded, TrackChangesRounded, SearchRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { useGoals } from '@/hooks/useGoals'
import GoalCard from '@/components/goals/GoalCard'
import GoalForm from '@/components/goals/GoalForm'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import { SpringCounter, SpringProgress } from '@/components/common/SpringAnimations'
import { useStaggerAnimation } from '@/lib/entrance'
import DocumentUploadButton from '@/components/documents/DocumentUploadButton'
import { palette } from '@/lib/palette'
import { useTaskProposals } from '@/hooks/useTaskProposals'
import TaskProposalSheet from '@/components/wise/TaskProposalSheet'
import { useConfirm } from '@/hooks/useConfirm'
import { useOpenOnArrival } from '@/hooks/useOpenOnArrival'

const AREA_COLORS = palette(() => ({
  Work: tokens.gold[400], Health: tokens.sage[400],
  Learning: tokens.ice[400], Finance: tokens.status.warning,
  Family: tokens.status.error, Social: '#9B8EFF',
}))

export default function GoalsPage() {
  const containerRef = useStaggerAnimation()
  const [statusFilter, setStatusFilter] = useState('active')
  const [search, setSearch]             = useState('')
  const [drawerOpen, setDrawerOpen]     = useState(false)
  const [editingGoal, setEditingGoal]   = useState(null)
  const [generatingId, setGeneratingId] = useState(null)

  const {
    goals, isLoading, isError, error,
    createGoal, updateGoal, deleteGoal,
    toggleMilestone, addMilestone, generateMilestones,
  } = useGoals({ status: statusFilter !== 'all' ? statusFilter : undefined })

  const filtered = goals.filter((g) =>
    !search || g.title.toLowerCase().includes(search.toLowerCase())
  )

  const avgProgress = goals.length
    ? Math.round(goals.reduce((sum, g) => sum + (g.progress ?? 0), 0) / goals.length)
    : 0

  const openCreate = () => { setEditingGoal(null); setDrawerOpen(true) }

  // "New …" from the ⌘K box arrives as ?new=1; consumed once, then stripped.
  useOpenOnArrival('new', openCreate)
  const openEdit   = (goal) => { setEditingGoal(goal); setDrawerOpen(true) }

  const handleSave = (data) => {
    if (editingGoal) {
      updateGoal({ id: editingGoal.id, ...data })
    } else {
      createGoal(data)
    }
    setDrawerOpen(false)
    setEditingGoal(null)
  }

  // Breaking a milestone (or a whole goal) into tasks. The proposal is held
  // in the hook and shown in the sheet; nothing is written until Add.
  const { confirm, dialog: confirmDialog } = useConfirm()
  const proposals = useTaskProposals()
  const [applying, setApplying] = useState(false)

  const handleApply = async (args) => {
    setApplying(true)
    try { await proposals.apply(args) } finally { setApplying(false) }
  }

  const handleGenerate = async ({ goalId, goalTitle }) => {
    setGeneratingId(goalId)
    try {
      await generateMilestones({ goalId, goalTitle })
    } finally {
      setGeneratingId(null)
    }
  }

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 1200, mx: 'auto' }}>

      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, lineHeight: 1.1 }}>
            Goals
          </Typography>
          <Box sx={{ display: 'flex', gap: 2, mt: 0.75 }}>
            <Typography sx={{ fontSize: '0.82rem', color: tokens.text.muted }}>{goals.length} active</Typography>
            <Typography sx={{ fontSize: '0.82rem', color: tokens.gold[400], fontWeight: 600 }}>
              <SpringCounter value={avgProgress} suffix="% avg progress" />
            </Typography>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', gap: 1 }}>
          <DocumentUploadButton />
          <Button variant="contained" startIcon={<AddRounded />} size="small" onClick={openCreate}>
            New Goal
          </Button>
        </Box>
      </Box>

      {/* Overall progress */}
      {goals.length > 0 && (
        <Box sx={{
          p: 2.5, mb: 3, borderRadius: '12px',
          background: `linear-gradient(135deg, ${alpha(tokens.gold[400], 0.06)}, ${alpha(tokens.sage[400], 0.04)})`,
          border: `1px solid ${alpha(tokens.gold[400], 0.12)}`,
          display: 'flex', alignItems: 'center', gap: 3,
        }}>
          <Box sx={{
            width: 48, height: 48, borderRadius: '12px', flexShrink: 0,
            background: alpha(tokens.gold[400], 0.12),
            border: `1px solid ${alpha(tokens.gold[400], 0.25)}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <TrackChangesRounded sx={{ color: tokens.gold[400], fontSize: 22 }} />
          </Box>
          <Box sx={{ flex: 1 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.75 }}>
              <Typography sx={{ fontSize: '0.83rem', fontWeight: 600, color: tokens.text.primary }}>
                Overall Goal Progress
              </Typography>
              <Typography sx={{ fontSize: '0.83rem', fontWeight: 700, color: tokens.gold[400] }}>
                <SpringCounter value={avgProgress} suffix="%" />
              </Typography>
            </Box>
            <SpringProgress value={avgProgress} height={6} />
          </Box>
          {/* Area breakdown dots */}
          <Box sx={{ display: { xs: 'none', md: 'flex' }, gap: 1.5, flexShrink: 0 }}>
            {Object.entries(
              goals.reduce((acc, g) => {
                const area = g.life_areas?.name
                if (area) {
                  if (!acc[area]) acc[area] = { count: 0, total: 0 }
                  acc[area].count++
                  acc[area].total += g.progress ?? 0
                }
                return acc
              }, {})
            ).slice(0, 4).map(([area, { count, total }]) => (
              <Box key={area} sx={{ textAlign: 'center' }}>
                <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: AREA_COLORS[area] ?? tokens.text.muted, mx: 'auto', mb: 0.4 }} />
                <Typography sx={{ fontSize: '0.65rem', color: tokens.text.muted }}>{area}</Typography>
                <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: AREA_COLORS[area] ?? tokens.text.muted }}>
                  {Math.round(total / count)}%
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>
      )}

      {/* Filter row */}
      <Box sx={{ display: 'flex', gap: 1.5, mb: 3, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField
          placeholder="Search goals…" size="small" value={search}
          onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 220 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded sx={{ fontSize: 16, color: tokens.text.muted }} /></InputAdornment> }}
        />

        <ToggleButtonGroup value={statusFilter} exclusive onChange={(_, v) => v && setStatusFilter(v)} size="small"
          sx={{ '& .MuiToggleButton-root': { px: 2, fontSize: '0.78rem', border: `1px solid ${tokens.border.default}`, color: tokens.text.muted, '&.Mui-selected': { bgcolor: alpha(tokens.gold[400], 0.1), color: tokens.gold[400] } } }}>
          <ToggleButton value="active">Active</ToggleButton>
          <ToggleButton value="completed">Completed</ToggleButton>
          <ToggleButton value="all">All</ToggleButton>
        </ToggleButtonGroup>
      </Box>

      {/* Goal grid */}
      {isError ? (
        <Box sx={{ py: 10, textAlign: 'center' }}>
          <TrackChangesRounded sx={{ fontSize: 48, color: tokens.status.error, opacity: 0.35, mb: 2 }} />
          <Typography sx={{ color: tokens.status.error, mb: 1, fontWeight: 600 }}>
            Failed to load goals
          </Typography>
          <Typography sx={{ color: tokens.text.muted, fontSize: '0.85rem', mb: 2 }}>
            {error?.message ?? 'Unknown error'}
          </Typography>
          <Button variant="outlined" onClick={() => window.location.reload()}>
            Reload Page
          </Button>
        </Box>
      ) : isLoading ? (
        <Grid container spacing={2}>
          {Array.from({ length: 4 }).map((_, i) => (
            <Grid item xs={12} md={6} key={i}>
              <Skeleton variant="rounded" height={220} sx={{ borderRadius: '14px' }} />
            </Grid>
          ))}
        </Grid>
      ) : filtered.length === 0 ? (
        <Box sx={{ py: 10, textAlign: 'center' }}>
          <TrackChangesRounded sx={{ fontSize: 48, color: tokens.text.muted, opacity: 0.25, mb: 2 }} />
          <Typography sx={{ color: tokens.text.muted, mb: 2 }}>
            {search ? 'No goals match your search.' : 'No goals yet. Set your first one.'}
          </Typography>
          {!search && (
            <Button variant="outlined" startIcon={<AddRounded />} onClick={openCreate}>
              Create a Goal
            </Button>
          )}
        </Box>
      ) : (
        <Grid container spacing={2}>
          {filtered.map((goal) => (
            <Grid item xs={12} md={6} key={goal.id}>
              <GoalCard
                goal={goal}
                onEdit={openEdit}
                onDelete={(id) => confirm({
                  title: `Delete "${goal.title}"?`,
                  body: 'Its milestones go with it, and any tasks linked to them lose that link. This cannot be undone.',
                  onConfirm: () => deleteGoal(id),
                })}
                onToggleMilestone={toggleMilestone}
                onAddMilestone={addMilestone}
                onGenerate={handleGenerate}
                isGenerating={generatingId === goal.id}
                onBreakDown={proposals.breakdown}
                breakingDown={proposals.loading}
              />
            </Grid>
          ))}
        </Grid>
      )}

      {/* Create / Edit drawer */}
      <WiseDrawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false); setEditingGoal(null) }}
        title={editingGoal ? 'Edit Goal' : 'New Goal'}
        subtitle={editingGoal ? editingGoal.title : 'Define what you want to achieve'}
        side={typeof window !== 'undefined' && window.innerWidth > 768 ? 'right' : 'bottom'}
      >
        <GoalForm
          goal={editingGoal}
          onSave={handleSave}
          onCancel={() => { setDrawerOpen(false); setEditingGoal(null) }}
        />
      </WiseDrawer>

      {confirmDialog}

      {/* Review before anything is created. */}
      <TaskProposalSheet
        open={!!proposals.proposal}
        proposal={proposals.proposal}
        onClose={proposals.reset}
        onApply={handleApply}
        applying={applying}
      />

    </Box>
  )
}
