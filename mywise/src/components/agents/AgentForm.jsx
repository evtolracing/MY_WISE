import { useState } from 'react'
import {
  Box, TextField, Button, Typography, Chip, alpha,
  FormControl, InputLabel, Select, MenuItem,
  CircularProgress,
} from '@mui/material'
import { tokens } from '@/theme'

const TRIGGER_TYPES = [
  { value: 'manual',    label: 'Manual only',   desc: 'Run on demand by clicking Run Now'            },
  { value: 'schedule',  label: 'Scheduled',     desc: 'Run automatically on a cron schedule'         },
  { value: 'condition', label: 'Condition',      desc: 'Trigger when a rule is met (coming soon)'     },
]

const SCHEDULE_PRESETS = [
  { label: 'Every morning 7am',  cron: '0 7 * * *'   },
  { label: 'Every morning 8am',  cron: '0 8 * * *'   },
  { label: 'Every evening 8pm',  cron: '0 20 * * *'  },
  { label: 'Every Sunday 6pm',   cron: '0 18 * * 0'  },
  { label: 'Every Monday 9am',   cron: '0 9 * * 1'   },
  // "Every 2 weeks Mon" used to sit here as `0 9 * * 1/2`, which is not
  // fortnightly and cannot be: cron has no concept of alternating weeks.
  // `1/2` means "from Monday, every second weekday" — Mon, Wed, Fri, Sun.
  // A menu entry that does something other than what it says is worse than
  // not offering it, so it is replaced by one cron can actually express.
  { label: 'Weekdays 8am',       cron: '0 8 * * 1-5' },
  { label: 'Custom…',            cron: 'custom'       },
]

const AVAILABLE_TOOLS = [
  { value: 'get_tasks',        label: 'Read tasks',        color: tokens.gold[400]      },
  { value: 'get_events',       label: 'Read calendar',     color: tokens.ice[400]       },
  { value: 'create_task',      label: 'Create tasks',      color: tokens.gold[400]      },
  { value: 'create_event',     label: 'Create events',     color: tokens.ice[400]       },
  { value: 'search_web',       label: 'Search web',        color: tokens.sage[400]      },
  { value: 'send_notification',label: 'Send notifications',color: tokens.status.warning },
]

const CATEGORIES = ['productivity','health','finance','learning','personal','custom']
const EMOJI_OPTIONS = ['🤖','☀️','📊','🚨','💪','🎯','🧠','📝','🔔','💡','⚡','🌙','📅','🏆','🎨']
const COLORS = [tokens.gold[400], tokens.sage[400], tokens.ice[400], '#E57373', '#9B8EFF', '#FF8C42', tokens.status.warning]
const OUTPUT_CHANNELS = [
  { value: 'notification', label: 'In-app notification' },
  { value: 'email',        label: 'Email'               },
]

export default function AgentForm({ agent, onSave, onCancel, loading }) {
  const [form, setForm] = useState({
    name:           agent?.name           ?? '',
    description:    agent?.description    ?? '',
    trigger_type:   agent?.trigger_type   ?? 'manual',
    schedule_cron:  agent?.schedule_cron  ?? '',
    system_prompt:  agent?.system_prompt  ?? '',
    tools_enabled:  agent?.tools_enabled  ?? ['get_tasks','get_events','send_notification'],
    output_channel: agent?.output_channel ?? 'notification',
    avatar_emoji:   agent?.avatar_emoji   ?? '🤖',
    color:          agent?.color          ?? tokens.gold[400],
    category:       agent?.category       ?? 'productivity',
    customCron:     false,
  })

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const toggleTool = (tool) => {
    set('tools_enabled',
      form.tools_enabled.includes(tool)
        ? form.tools_enabled.filter((t) => t !== tool)
        : [...form.tools_enabled, tool]
    )
  }

  const handleSchedulePreset = (preset) => {
    if (preset.cron === 'custom') {
      set('customCron', true)
    } else {
      set('schedule_cron', preset.cron)
      set('customCron', false)
    }
  }

  const handleSubmit = () => {
    if (!form.name.trim()) return
    onSave({
      name:           form.name.trim(),
      description:    form.description.trim() || null,
      trigger_type:   form.trigger_type,
      schedule_cron:  form.trigger_type === 'schedule' ? (form.schedule_cron || null) : null,
      system_prompt:  form.system_prompt.trim() || null,
      tools_enabled:  form.tools_enabled,
      output_channel: form.output_channel,
      avatar_emoji:   form.avatar_emoji,
      color:          form.color,
      category:       form.category,
    })
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>

      {/* Emoji + Name */}
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-end' }}>
        <Box>
          <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, mb: 0.75, fontWeight: 600 }}>
            Avatar
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.4, maxWidth: 160 }}>
            {EMOJI_OPTIONS.map((e) => (
              <Box key={e} onClick={() => set('avatar_emoji', e)}
                sx={{ width: 30, height: 30, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', fontSize: '1rem',
                  border: `2px solid ${form.avatar_emoji === e ? form.color : tokens.border.subtle}`,
                  bgcolor: form.avatar_emoji === e ? alpha(form.color, 0.1) : 'transparent' }}>
                {e}
              </Box>
            ))}
          </Box>
        </Box>
        <TextField label="Agent name" value={form.name} onChange={(e) => set('name', e.target.value)}
          fullWidth autoFocus inputProps={{ style: { fontSize: '1rem', fontWeight: 500 } }}
          placeholder="Morning Briefing" />
      </Box>

      <TextField label="What does this agent do?" value={form.description}
        onChange={(e) => set('description', e.target.value)}
        fullWidth multiline minRows={2} size="small"
        placeholder="Describe what this agent does and when you want it to run…" />

      {/* Color + Category row */}
      <Box sx={{ display: 'flex', gap: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, mb: 0.75, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Color</Typography>
          <Box sx={{ display: 'flex', gap: 0.75 }}>
            {COLORS.map((c) => (
              <Box key={c} onClick={() => set('color', c)}
                sx={{ width: 24, height: 24, borderRadius: '50%', bgcolor: c, cursor: 'pointer',
                  border: `2px solid ${form.color === c ? tokens.bg.surface : 'transparent'}`,
                  boxShadow: form.color === c ? `0 0 0 2px ${c}` : 'none' }} />
            ))}
          </Box>
        </Box>
        <FormControl size="small" sx={{ minWidth: 140 }}>
          <InputLabel>Category</InputLabel>
          <Select value={form.category} label="Category" onChange={(e) => set('category', e.target.value)}>
            {CATEGORIES.map((c) => <MenuItem key={c} value={c} sx={{ textTransform: 'capitalize' }}>{c}</MenuItem>)}
          </Select>
        </FormControl>
      </Box>

      {/* Trigger type */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Trigger
        </Typography>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          {TRIGGER_TYPES.map((t) => {
            const selected = form.trigger_type === t.value
            return (
              <Box key={t.value} onClick={() => set('trigger_type', t.value)}
                sx={{
                  p: 1.25, borderRadius: '8px', cursor: 'pointer',
                  border: `1px solid ${selected ? alpha(form.color, 0.4) : tokens.border.subtle}`,
                  bgcolor: selected ? alpha(form.color, 0.05) : 'transparent',
                  display: 'flex', alignItems: 'center', gap: 1.5, transition: 'all 0.12s',
                }}>
                <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: selected ? form.color : tokens.border.strong }} />
                <Box>
                  <Typography sx={{ fontSize: '0.83rem', fontWeight: selected ? 600 : 400, color: selected ? tokens.text.primary : tokens.text.secondary }}>{t.label}</Typography>
                  <Typography variant="caption">{t.desc}</Typography>
                </Box>
              </Box>
            )
          })}
        </Box>

        {/* Schedule presets */}
        {form.trigger_type === 'schedule' && (
          <Box sx={{ mt: 1.5 }}>
            <Typography sx={{ fontSize: '0.72rem', color: tokens.text.muted, mb: 0.75 }}>Schedule</Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1 }}>
              {SCHEDULE_PRESETS.map((p) => {
                const active = (!form.customCron && form.schedule_cron === p.cron) || (form.customCron && p.cron === 'custom')
                return (
                  <Chip key={p.cron} label={p.label} size="small"
                    onClick={() => handleSchedulePreset(p)}
                    sx={{ cursor: 'pointer',
                      bgcolor: active ? alpha(form.color, 0.15) : tokens.bg.overlay,
                      border: `1px solid ${active ? alpha(form.color, 0.4) : tokens.border.default}`,
                      color: active ? form.color : tokens.text.secondary, fontWeight: active ? 600 : 400 }} />
                )
              })}
            </Box>
            {form.customCron && (
              <TextField size="small" placeholder="0 8 * * *" value={form.schedule_cron}
                onChange={(e) => set('schedule_cron', e.target.value)}
                label="Cron expression" fullWidth
                helperText="min hour day month weekday — e.g. '0 8 * * *' = 8am daily" />
            )}
          </Box>
        )}
      </Box>

      {/* Tools */}
      <Box>
        <Typography sx={{ fontSize: '0.78rem', color: tokens.text.muted, mb: 1, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Tools
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {AVAILABLE_TOOLS.map((t) => {
            const enabled = form.tools_enabled.includes(t.value)
            return (
              <Chip key={t.value} label={t.label} size="small"
                onClick={() => toggleTool(t.value)}
                sx={{ cursor: 'pointer',
                  bgcolor: enabled ? alpha(t.color, 0.12) : tokens.bg.overlay,
                  border: `1px solid ${enabled ? alpha(t.color, 0.4) : tokens.border.default}`,
                  color: enabled ? t.color : tokens.text.secondary, fontWeight: enabled ? 600 : 400 }} />
            )
          })}
        </Box>
      </Box>

      {/* System prompt */}
      <TextField
        label="Agent instructions"
        value={form.system_prompt}
        onChange={(e) => set('system_prompt', e.target.value)}
        multiline minRows={4} fullWidth
        placeholder="You are a morning briefing agent. Review the user's tasks and calendar, then deliver a concise, energizing summary of their day…"
        helperText="Tell the agent exactly how to behave, what to focus on, and how to communicate."
      />

      {/* Output channel */}
      <FormControl size="small" fullWidth>
        <InputLabel>Output channel</InputLabel>
        <Select value={form.output_channel} label="Output channel" onChange={(e) => set('output_channel', e.target.value)}>
          {OUTPUT_CHANNELS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
        </Select>
      </FormControl>

      <Box sx={{ display: 'flex', gap: 1.5, pt: 1 }}>
        <Button variant="contained" onClick={handleSubmit} disabled={!form.name.trim() || loading} sx={{ flex: 1 }}
          startIcon={loading ? <CircularProgress size={14} color="inherit" /> : null}>
          {loading ? 'Saving…' : agent ? 'Save Changes' : 'Create Agent'}
        </Button>
        <Button variant="outlined" onClick={onCancel}>Cancel</Button>
      </Box>
    </Box>
  )
}
