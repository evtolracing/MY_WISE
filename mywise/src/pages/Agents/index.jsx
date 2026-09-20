import { useState } from 'react'
import {
  Box, Typography, Button, Grid, Chip, alpha,
  Tab, Tabs, CircularProgress, TextField, InputAdornment,
} from '@mui/material'
import {
  AddRounded, SearchRounded, SmartToyRounded,
  AutoAwesomeRounded,
} from '@mui/icons-material'
import { AnimatePresence } from 'framer-motion'
import { tokens } from '@/theme'
import { useAgents } from '@/hooks/useAgents'
import AgentCard from '@/components/agents/AgentCard'
import AgentForm from '@/components/agents/AgentForm'
import { WiseDrawer } from '@/components/common/WiseDrawer'
import { SpringCounter } from '@/components/common/SpringAnimations'
import { useStaggerAnimation } from '@/lib/entrance'
import { palette } from '@/lib/palette'
import { useConfirm } from '@/hooks/useConfirm'

const CATEGORY_COLORS = palette(() => ({
  productivity: tokens.gold[400],
  health:       tokens.sage[400],
  finance:      tokens.status.warning,
  learning:     tokens.ice[400],
  personal:     '#9B8EFF',
  custom:       tokens.text.muted,
}))

// ─── Template card (from seeded catalog) ─────────────────────────────────────
function TemplateCard({ template, onAdd, alreadyAdded }) {
  const color = template.color ?? tokens.gold[400]
  return (
    <Box sx={{
      p: 2, borderRadius: '12px',
      background: tokens.bg.surface,
      border: `1px solid ${tokens.border.default}`,
      transition: 'all 0.15s',
      '&:hover': { borderColor: alpha(color, 0.35), transform: 'translateY(-2px)' },
      position: 'relative', overflow: 'hidden',
    }}>
      {template.is_featured && (
        <Box sx={{
          position: 'absolute', top: 10, right: 10,
          display: 'flex', alignItems: 'center', gap: 0.4,
        }}>
          <AutoAwesomeRounded sx={{ fontSize: 10, color: tokens.gold[400] }} />
          <Typography sx={{ fontSize: '0.6rem', color: tokens.gold[400], fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Featured
          </Typography>
        </Box>
      )}

      <Box sx={{ display: 'flex', gap: 1.5, mb: 1.25 }}>
        <Box sx={{
          width: 38, height: 38, borderRadius: '10px', flexShrink: 0,
          bgcolor: alpha(color, 0.12),
          border: `1px solid ${alpha(color, 0.2)}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: '1.1rem',
        }}>
          {template.avatar_emoji}
        </Box>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: '0.88rem', fontWeight: 600, color: tokens.text.primary, lineHeight: 1.2 }}>
            {template.name}
          </Typography>
          <Chip label={template.category} size="small"
            sx={{ height: 16, fontSize: '0.6rem', mt: 0.3, textTransform: 'capitalize',
              bgcolor: alpha(CATEGORY_COLORS[template.category] ?? tokens.text.muted, 0.1),
              color: CATEGORY_COLORS[template.category] ?? tokens.text.muted, border: 'none' }} />
        </Box>
      </Box>

      <Typography sx={{ fontSize: '0.78rem', color: tokens.text.secondary, lineHeight: 1.5, mb: 1.5 }}>
        {template.description}
      </Typography>

      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mb: 1.5 }}>
        <Chip
          label={{ manual: 'Manual', schedule: 'Scheduled', condition: 'Condition' }[template.trigger_type] ?? 'Manual'}
          size="small"
          sx={{ height: 17, fontSize: '0.62rem', bgcolor: alpha(color, 0.08), color, border: 'none' }}
        />
        {template.tools_enabled?.slice(0, 3).map((t) => (
          <Chip key={t} label={t.replace(/_/g, ' ')} size="small"
            sx={{ height: 17, fontSize: '0.6rem', bgcolor: tokens.bg.overlay, border: 'none' }} />
        ))}
      </Box>

      <Button
        fullWidth size="small" variant={alreadyAdded ? 'outlined' : 'contained'}
        onClick={() => !alreadyAdded && onAdd(template)}
        disabled={alreadyAdded}
        sx={{
          fontSize: '0.75rem',
          ...(alreadyAdded ? {} : {
            bgcolor: color, color: '#0D0D0D',
            '&:hover': { bgcolor: alpha(color, 0.85) },
          }),
        }}
      >
        {alreadyAdded ? 'Added' : 'Add Agent'}
      </Button>
    </Box>
  )
}

// ─── Main Agents page ─────────────────────────────────────────────────────────
export default function AgentsPage() {
  const containerRef = useStaggerAnimation()
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [tab, setTab]             = useState(0)  // 0=My Agents, 1=Templates
  const [search, setSearch]       = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingAgent, setEditingAgent] = useState(null)
  const [runningId, setRunningId] = useState(null)

  const {
    agents, isLoading, templates,
    createAgent, createFromTemplate,
    updateAgent, toggleAgent, deleteAgent,
    runAgent,
  } = useAgents()

  const activeAgents   = agents.filter((a) => a.active)
  const scheduledCount = agents.filter((a) => a.trigger_type === 'schedule' && a.active).length
  const totalRuns      = agents.reduce((s, a) => s + (a.run_count ?? 0), 0)

  const addedNames = new Set(agents.map((a) => a.name))

  const filteredTemplates = templates.filter((t) =>
    !search || t.name.toLowerCase().includes(search.toLowerCase()) || t.description?.toLowerCase().includes(search.toLowerCase())
  )
  const filteredAgents = agents.filter((a) =>
    !search || a.name.toLowerCase().includes(search.toLowerCase())
  )

  const handleRun = async (agentId) => {
    setRunningId(agentId)
    try {
      await runAgent({ agentId })
    } finally {
      setRunningId(null)
    }
  }

  const handleSave = (data) => {
    if (editingAgent) updateAgent({ id: editingAgent.id, ...data })
    else createAgent(data)
    setDrawerOpen(false)
    setEditingAgent(null)
  }

  const isDesktop = typeof window !== 'undefined' && window.innerWidth > 768

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 1100, mx: 'auto' }}>

      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', mb: 3, flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, lineHeight: 1.1 }}>
            Agents
          </Typography>
          <Typography sx={{ fontSize: '0.83rem', color: tokens.text.muted, mt: 0.5 }}>
            Autonomous AI that works while you focus on what matters.
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<AddRounded />} size="small"
          onClick={() => { setEditingAgent(null); setDrawerOpen(true) }}>
          Custom Agent
        </Button>
      </Box>

      {/* Stats row */}
      {agents.length > 0 && (
        <Grid container spacing={1.5} sx={{ mb: 3 }}>
          {[
            { label: 'Active agents',    value: activeAgents.length,  color: tokens.sage[400]  },
            { label: 'Scheduled',        value: scheduledCount,        color: tokens.ice[400]   },
            { label: 'Total runs',       value: totalRuns,             color: tokens.gold[400]  },
          ].map((stat) => (
            <Grid item xs={4} key={stat.label}>
              <Box sx={{
                p: 2, borderRadius: '12px', textAlign: 'center',
                background: tokens.bg.surface, border: `1px solid ${tokens.border.subtle}`,
              }}>
                <Typography sx={{ fontSize: '1.5rem', fontWeight: 700, color: stat.color, lineHeight: 1 }}>
                  <SpringCounter value={stat.value} />
                </Typography>
                <Typography variant="caption">{stat.label}</Typography>
              </Box>
            </Grid>
          ))}
        </Grid>
      )}

      {/* Tabs + Search */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2.5, flexWrap: 'wrap' }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)}
          sx={{
            minHeight: 36,
            '& .MuiTab-root': { minHeight: 36, fontSize: '0.82rem', py: 0 },
            '& .MuiTabs-indicator': { bgcolor: tokens.gold[400] },
            '& .Mui-selected': { color: `${tokens.gold[400]} !important` },
          }}>
          <Tab label={`My Agents ${agents.length > 0 ? `(${agents.length})` : ''}`} />
          <Tab label={`Templates ${templates.length > 0 ? `(${templates.length})` : ''}`} />
        </Tabs>

        <TextField
          placeholder={tab === 0 ? 'Search agents…' : 'Search templates…'}
          size="small" value={search} onChange={(e) => setSearch(e.target.value)}
          sx={{ ml: 'auto', minWidth: 200 }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded sx={{ fontSize: 15, color: tokens.text.muted }} /></InputAdornment> }}
        />
      </Box>

      {/* My Agents tab */}
      {tab === 0 && (
        <>
          {isLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
              <CircularProgress size={24} sx={{ color: tokens.gold[400] }} />
            </Box>
          ) : filteredAgents.length === 0 ? (
            <Box sx={{ py: 10, textAlign: 'center' }}>
              <Box sx={{
                width: 72, height: 72, borderRadius: '20px', mx: 'auto', mb: 2.5,
                background: alpha(tokens.gold[400], 0.08),
                border: `1px solid ${alpha(tokens.gold[400], 0.15)}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <SmartToyRounded sx={{ fontSize: 32, color: alpha(tokens.gold[400], 0.4) }} />
              </Box>
              <Typography sx={{ color: tokens.text.primary, fontWeight: 600, mb: 0.75 }}>
                {search ? 'No agents match.' : 'No agents yet.'}
              </Typography>
              <Typography sx={{ color: tokens.text.muted, fontSize: '0.85rem', mb: 3, maxWidth: 340, mx: 'auto' }}>
                {search ? 'Try a different search.' : 'Add one from the Templates tab or build a custom agent from scratch.'}
              </Typography>
              {!search && (
                <Box sx={{ display: 'flex', gap: 1.5, justifyContent: 'center' }}>
                  <Button variant="contained" onClick={() => setTab(1)}>Browse Templates</Button>
                  <Button variant="outlined" startIcon={<AddRounded />}
                    onClick={() => { setEditingAgent(null); setDrawerOpen(true) }}>
                    Build Custom
                  </Button>
                </Box>
              )}
            </Box>
          ) : (
            <Grid container spacing={2}>
              <AnimatePresence>
                {filteredAgents.map((agent) => (
                  <Grid item xs={12} sm={6} md={4} key={agent.id}>
                    <AgentCard
                      agent={agent}
                      onRun={handleRun}
                      onEdit={(a) => { setEditingAgent(a); setDrawerOpen(true) }}
                      onDelete={(id) => confirm({
                        title: `Delete "${agent.name}"?`,
                        body: 'Its run history goes with it, and anything it was scheduled to do stops. This cannot be undone.',
                        onConfirm: () => deleteAgent(id),
                      })}
                      onToggle={toggleAgent}
                      isRunning={runningId === agent.id}
                    />
                  </Grid>
                ))}
              </AnimatePresence>
            </Grid>
          )}
        </>
      )}

      {/* Templates tab */}
      {tab === 1 && (
        <>
          {templates.length === 0 ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
              <CircularProgress size={24} sx={{ color: tokens.gold[400] }} />
            </Box>
          ) : (
            <>
              {/* Featured */}
              {!search && (
                <Box sx={{ mb: 3 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <AutoAwesomeRounded sx={{ fontSize: 14, color: tokens.gold[400] }} />
                    <Typography sx={{ fontSize: '0.78rem', fontWeight: 700, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      Featured
                    </Typography>
                  </Box>
                  <Grid container spacing={1.5}>
                    {templates.filter((t) => t.is_featured).map((template) => (
                      <Grid item xs={12} sm={6} md={4} key={template.id}>
                        <TemplateCard
                          template={template}
                          onAdd={createFromTemplate}
                          alreadyAdded={addedNames.has(template.name)}
                        />
                      </Grid>
                    ))}
                  </Grid>
                </Box>
              )}

              {/* All / search results */}
              <Box>
                {!search && (
                  <Typography sx={{ fontSize: '0.78rem', fontWeight: 700, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 1.5 }}>
                    All Templates
                  </Typography>
                )}
                <Grid container spacing={1.5}>
                  {filteredTemplates.map((template) => (
                    <Grid item xs={12} sm={6} md={4} key={template.id}>
                      <TemplateCard
                        template={template}
                        onAdd={createFromTemplate}
                        alreadyAdded={addedNames.has(template.name)}
                      />
                    </Grid>
                  ))}
                </Grid>
              </Box>
            </>
          )}
        </>
      )}

      {/* Create / Edit drawer */}
      <WiseDrawer
        open={drawerOpen}
        onClose={() => { setDrawerOpen(false); setEditingAgent(null) }}
        title={editingAgent ? 'Edit Agent' : 'New Agent'}
        subtitle={editingAgent ? editingAgent.description : 'Build a custom autonomous AI'}
        side={isDesktop ? 'right' : 'bottom'}
      >
        <AgentForm
          agent={editingAgent}
          onSave={handleSave}
          onCancel={() => { setDrawerOpen(false); setEditingAgent(null) }}
        />
      </WiseDrawer>


      {confirmDialog}
    </Box>
  )
}
