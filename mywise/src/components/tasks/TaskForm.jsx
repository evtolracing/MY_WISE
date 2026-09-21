import { useState } from 'react'
import {
  Box, TextField, Button, Typography, Chip,
  ToggleButton, ToggleButtonGroup, alpha,
  CircularProgress,
} from '@mui/material'
import {
  CalendarTodayRounded,
  TimerRounded, ScheduleRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
// The same list the goal form uses — the person's own life areas, with their
// own colours. This form used to carry a hardcoded array of six NAMES, which
// could not be saved: the column is a foreign key to life_areas.
import { useLifeAreas } from '@/hooks/useLifeAreas'
import { useProjects } from '@/hooks/useProjects'
import { useSections } from '@/hooks/useSections'

const PRIORITIES = [
  { value: 'low',    label: 'Low',    color: tokens.text.muted      },
  { value: 'medium', label: 'Medium', color: tokens.status.warning  },
  { value: 'high',   label: 'High',   color: '#FF8C42'              },
  { value: 'urgent', label: 'Urgent', color: tokens.status.error    },
]

const STATUSES = [
  { value: 'todo',        label: 'To Do'       },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'done',        label: 'Done'        },
]


// Convert ISO timestamp to datetime-local value (YYYY-MM-DDTHH:MM)
function toDatetimeLocal(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export default function TaskForm({ task, defaults, onSave, onCancel, loading }) {
  const { lifeAreas } = useLifeAreas()
  const { projects } = useProjects()
  const { byProject: sectionsByProject } = useSections()

  const [form, setForm] = useState({
    title:             task?.title             ?? '',
    description:       task?.description       ?? '',
    status:            task?.status            ?? 'todo',
    priority:          task?.priority          ?? 'medium',
    due_date:          task?.due_date          ?? '',
    scheduled_at:      toDatetimeLocal(task?.scheduled_at) ?? '',
    life_area_id:      task?.life_area_id      ?? '',
    // `defaults` is how "new task while looking at a folder" lands in that
    // folder. It applies to creation only — an existing task's own folder is
    // never overridden by whatever the page happens to be filtered to.
    project_id:        task?.project_id        ?? (task ? '' : defaults?.project_id ?? ''),
    section_id:        task?.section_id        ?? '',
    estimated_minutes: task?.estimated_minutes ?? '',
    tags:              task?.tags              ?? [],
    tagInput:          '',
  })

  const set = (key, val) => setForm((f) => ({ ...f, [key]: val }))

  const addTag = () => {
    const t = form.tagInput.trim().toLowerCase().replace(/\s+/g, '-')
    if (t && !form.tags.includes(t)) set('tags', [...form.tags, t])
    set('tagInput', '')
  }

  const removeTag = (tag) => set('tags', form.tags.filter((t) => t !== tag))

  const handleSubmit = () => {
    if (!form.title.trim()) return
    onSave({
      title:             form.title.trim(),
      description:       form.description.trim() || null,
      status:            form.status,
      priority:          form.priority,
      due_date:          form.due_date || null,
      scheduled_at:      form.scheduled_at ? new Date(form.scheduled_at).toISOString() : null,
      tags:              form.tags,
      estimated_minutes: form.estimated_minutes ? Number(form.estimated_minutes) : null,
      // This was missing, so the Life Area chips highlighted when you clicked
      // them and were then dropped on save. Nothing errored; the task simply
      // arrived with no life area, every time.
      life_area_id:      form.life_area_id || null,
      project_id:        form.project_id || null,
      // Never sent without its folder. The database refuses a section that
      // belongs to a different folder outright, and the chips below are
      // cleared whenever the folder changes — this is the belt to that
      // braces, for a form state that somehow got out of step.
      section_id:        (form.project_id && form.section_id) || null,
    })
  }

  // Changing the folder clears the section: the old one belongs to the old
  // folder and cannot follow. Done on the way in rather than on save, so the
  // chips below visibly change at the moment you change folder.
  const setProject = (id) => setForm((f) => ({ ...f, project_id: id, section_id: '' }))

  const sections = form.project_id ? (sectionsByProject.get(form.project_id) ?? []) : []

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>

      {/* Title */}
      <TextField
        label="Task title"
        value={form.title}
        onChange={(e) => set('title', e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
        fullWidth
        autoFocus
        placeholder="What needs to be done?"
        inputProps={{ style: { fontSize: '1rem', fontWeight: 500 } }}
      />

      {/* Description */}
      <TextField
        label="Notes"
        value={form.description}
        onChange={(e) => set('description', e.target.value)}
        multiline
        minRows={2}
        maxRows={5}
        fullWidth
        placeholder="Add context, links, or details…"
      />

      {/* Priority */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Priority
        </Typography>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {PRIORITIES.map((p) => (
            <Box
              key={p.value}
              onClick={() => set('priority', p.value)}
              sx={{
                px: 1.5, py: 0.6, borderRadius: '20px', cursor: 'pointer',
                border: `1px solid ${form.priority === p.value ? alpha(p.color, 0.6) : tokens.border.subtle}`,
                bgcolor: form.priority === p.value ? alpha(p.color, 0.12) : 'transparent',
                display: 'flex', alignItems: 'center', gap: 0.75,
                transition: 'all 0.12s',
              }}
            >
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: p.color }} />
              <Typography sx={{ fontSize: '0.78rem', color: form.priority === p.value ? p.color : tokens.text.secondary, fontWeight: form.priority === p.value ? 600 : 400 }}>
                {p.label}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>

      {/* Status */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Status
        </Typography>
        <ToggleButtonGroup
          value={form.status} exclusive
          onChange={(_, v) => v && set('status', v)}
          size="small"
          sx={{ '& .MuiToggleButton-root': { fontSize: '0.78rem', px: 2, '&.Mui-selected': { bgcolor: alpha(tokens.gold[400], 0.12), color: tokens.gold[400] } } }}
        >
          {STATUSES.map((s) => (
            <ToggleButton key={s.value} value={s.value}>{s.label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Box>

      {/* Due date + Scheduled time */}
      <Box sx={{ display: 'flex', gap: 2 }}>
        <TextField
          label="Due date"
          type="date"
          value={form.due_date}
          onChange={(e) => set('due_date', e.target.value)}
          InputLabelProps={{ shrink: true }}
          InputProps={{ startAdornment: <CalendarTodayRounded sx={{ fontSize: 15, color: tokens.text.muted, mr: 1 }} /> }}
          sx={{ flex: 1 }}
        />
        <TextField
          label="Scheduled time"
          type="datetime-local"
          value={form.scheduled_at}
          onChange={(e) => set('scheduled_at', e.target.value)}
          InputLabelProps={{ shrink: true }}
          InputProps={{ startAdornment: <ScheduleRounded sx={{ fontSize: 15, color: tokens.gold[400], mr: 1 }} /> }}
          sx={{ flex: 1 }}
        />
      </Box>

      {/* Time estimate */}
      <TextField
        label="Est. minutes"
        type="number"
        value={form.estimated_minutes}
        onChange={(e) => set('estimated_minutes', e.target.value)}
        InputProps={{ startAdornment: <TimerRounded sx={{ fontSize: 15, color: tokens.text.muted, mr: 1 }} /> }}
        inputProps={{ min: 0, step: 15 }}
        sx={{ maxWidth: 180 }}
      />

      {/* Folder — only shown once there is one to file into. An empty
          section here would just be a question with no answers. */}
      {projects.length > 0 && (
        <Box>
          <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Folder
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {projects.map((p) => {
              const on = form.project_id === p.id
              return (
                <Chip
                  key={p.id}
                  label={`${p.icon ?? '📁'} ${p.name}`}
                  size="small"
                  onClick={() => setProject(on ? '' : p.id)}
                  sx={{
                    cursor: 'pointer',
                    bgcolor: on ? alpha(p.color || tokens.gold[400], 0.15) : tokens.bg.overlay,
                    border: `1px solid ${on ? alpha(p.color || tokens.gold[400], 0.4) : tokens.border.default}`,
                    color: on ? (p.color || tokens.gold[400]) : tokens.text.secondary,
                    fontWeight: on ? 600 : 400,
                  }}
                />
              )
            })}
          </Box>
        </Box>
      )}

      {/* Section — only once a folder is chosen AND that folder has parts.
          Most folders are one plain list and should stay that way. */}
      {sections.length > 0 && (
        <Box>
          <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Section
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            {sections.map((sec) => {
              const on = form.section_id === sec.id
              return (
                <Chip
                  key={sec.id}
                  label={sec.name}
                  size="small"
                  onClick={() => set('section_id', on ? '' : sec.id)}
                  sx={{
                    cursor: 'pointer',
                    bgcolor: on ? alpha(tokens.gold[400], 0.15) : tokens.bg.overlay,
                    border: `1px solid ${on ? alpha(tokens.gold[400], 0.4) : tokens.border.default}`,
                    color: on ? tokens.gold[400] : tokens.text.secondary,
                    fontWeight: on ? 600 : 400,
                  }}
                />
              )
            })}
          </Box>
        </Box>
      )}

      {/* Life area */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Life Area
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {lifeAreas.map((a) => (
            <Chip
              key={a.id}
              label={a.name}
              size="small"
              onClick={() => set('life_area_id', form.life_area_id === a.id ? '' : a.id)}
              sx={{
                cursor: 'pointer',
                bgcolor: form.life_area_id === a.id ? alpha(a.color || tokens.gold[400], 0.15) : tokens.bg.overlay,
                border: `1px solid ${form.life_area_id === a.id ? alpha(a.color || tokens.gold[400], 0.4) : tokens.border.default}`,
                color: form.life_area_id === a.id ? (a.color || tokens.gold[400]) : tokens.text.secondary,
                fontWeight: form.life_area_id === a.id ? 600 : 400,
              }}
            />
          ))}
        </Box>
      </Box>

      {/* Tags */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Tags
        </Typography>
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 1 }}>
          {form.tags.map((tag) => (
            <Chip
              key={tag}
              label={`#${tag}`}
              size="small"
              onDelete={() => removeTag(tag)}
              sx={{ bgcolor: tokens.bg.overlay }}
            />
          ))}
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <TextField
            size="small"
            placeholder="Add tag…"
            value={form.tagInput}
            onChange={(e) => set('tagInput', e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag() } }}
            sx={{ flex: 1 }}
          />
          <Button size="small" variant="outlined" onClick={addTag} disabled={!form.tagInput.trim()}>
            Add
          </Button>
        </Box>
      </Box>

      {/* Actions */}
      {/* The actions stay put at the bottom of the sheet rather than sitting
          at the end of a scroll. On a phone the form is taller than the
          screen, so a Save button that has to be scrolled to is a Save button
          people do not find — and with the keyboard open there may be nowhere
          left to scroll it into. Sticky means it is simply always there. */}
      <Box sx={{
        display: 'flex', gap: 1.5,
        position: 'sticky', bottom: 0, zIndex: 1,
        pt: 1.5,
        pb: 'calc(4px + var(--safe-bottom))',
        mt: 1,
        // The sheet's own background, so content scrolling underneath does not
        // show through the buttons.
        background: `linear-gradient(to bottom, ${alpha(tokens.bg.raised, 0)} 0%, ${tokens.bg.raised} 14px)`,
        borderTop: `1px solid ${tokens.border.subtle}`,
      }}>
        <Button
          variant="contained"
          onClick={handleSubmit}
          disabled={!form.title.trim() || loading}
          sx={{ flex: 1 }}
          startIcon={loading ? <CircularProgress size={14} color="inherit" /> : null}
        >
          {loading ? 'Saving…' : task ? 'Save Changes' : 'Create Task'}
        </Button>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Box>
    </Box>
  )
}
