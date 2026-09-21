import { useState, useRef } from 'react'
import {
  Box, Typography, TextField, Button, Avatar, alpha,
  Switch, Select, MenuItem, FormControl,
  InputLabel, Divider, Chip, CircularProgress,
  Grid,
} from '@mui/material'
import {
  PersonRounded, NotificationsRounded, PaletteRounded,
  SecurityRounded, AutoAwesomeRounded, LogoutRounded,
  CameraAltRounded, DeleteForeverRounded, CreditCardRounded,
  CategoryRounded,
} from '@mui/icons-material'
import { tokens } from '@/theme'
import { useProfile, useNotificationPrefs } from '@/hooks/useProfile'
import { useAuthStore } from '@/store/auth'
import { auth } from '@/lib/supabase'
import { toast } from '@/components/common/WiseToaster'
import { useStaggerAnimation } from '@/lib/entrance'
import BillingPanel from '@/components/billing/BillingPanel'
import { ThemeModeSelect } from '@/components/common/ThemeToggle'
import ConfirmDialog from '@/components/common/ConfirmDialog'
import LifeAreaManager from '@/components/settings/LifeAreaManager'

const TIMEZONES = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Toronto', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
  'Asia/Tokyo', 'Asia/Singapore', 'Asia/Dubai', 'Australia/Sydney',
]

const PERSONALITIES = [
  { value: 'balanced',  label: 'Balanced',  desc: 'Warm, thoughtful, professional' },
  { value: 'concise',   label: 'Concise',   desc: 'Short, direct, no fluff'         },
  { value: 'detailed',  label: 'Detailed',  desc: 'Thorough analysis, full context' },
  { value: 'coach',     label: 'Coach',     desc: 'Motivational, accountability-focused' },
  { value: 'friend',    label: 'Friend',    desc: 'Casual, encouraging, relaxed'    },
]

const WISE_NAMES = ['WISE', 'Aria', 'Atlas', 'Sage', 'Nova', 'Orion']

// ─── Section wrapper ─────────────────────────────────────────────────────
function SettingsSection({ icon: Icon, title, children }) {
  return (
    <Box sx={{ mb: 4 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 2.5 }}>
        <Box sx={{
          width: 30, height: 30, borderRadius: '8px',
          bgcolor: alpha(tokens.gold[400], 0.1),
          border: `1px solid ${alpha(tokens.gold[400], 0.2)}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Icon sx={{ fontSize: 16, color: tokens.gold[400] }} />
        </Box>
        <Typography sx={{ fontSize: '0.95rem', fontWeight: 700, color: tokens.text.primary }}>
          {title}
        </Typography>
      </Box>
      <Box sx={{
        p: 3, borderRadius: '14px',
        background: tokens.bg.surface,
        border: `1px solid ${tokens.border.default}`,
      }}>
        {children}
      </Box>
    </Box>
  )
}

// ─── Toggle row ────────────────────────────────────────────────────────────────
function ToggleRow({ label, desc, checked, onChange }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', py: 1.25, borderBottom: `1px solid ${tokens.border.subtle}`, '&:last-child': { borderBottom: 'none' } }}>
      <Box>
        <Typography sx={{ fontSize: '0.875rem', fontWeight: 500, color: tokens.text.primary }}>{label}</Typography>
        {desc && <Typography variant="caption">{desc}</Typography>}
      </Box>
      <Switch
        checked={!!checked}
        onChange={(e) => onChange(e.target.checked)}
        size="small"
        sx={{ '& .MuiSwitch-thumb': { bgcolor: checked ? tokens.gold[400] : undefined } }}
      />
    </Box>
  )
}

// ─── Main Settings page ────────────────────────────────────────────────────
export default function SettingsPage() {
  const containerRef = useStaggerAnimation()
  const { user }     = useAuthStore()
  const fileRef      = useRef(null)

  const { profile, isLoading: loadingProfile, updateProfile, uploadAvatar, isUploading } = useProfile()
  const { prefs, updatePrefs } = useNotificationPrefs()

  const [profileForm, setProfileForm] = useState(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const form = profileForm ?? profile
  const setForm = (k, v) => setProfileForm((f) => ({ ...(f ?? profile), [k]: v }))

  const handleSaveProfile = () => {
    updateProfile(profileForm ?? {})
    setProfileForm(null)
  }

  const handleSignOut = async () => {
    await auth.signOut()
    window.location.href = '/login'
  }

  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) { toast.error('Image must be under 5MB'); return }
    await uploadAvatar(file)
  }

  if (loadingProfile) return (
    <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
      <CircularProgress size={24} sx={{ color: tokens.gold[400] }} />
    </Box>
  )

  return (
    <Box ref={containerRef} sx={{ p: 3, maxWidth: 760, mx: 'auto', pb: 8 }}>
      <Typography sx={{ fontFamily: '"Instrument Serif", serif', fontSize: '2rem', color: tokens.text.primary, mb: 3.5 }}>
        Settings
      </Typography>

      {/* ── Plan & billing ─────────────────────────────────────────────────── */}
      <SettingsSection icon={CreditCardRounded} title="Plan & billing">
        <BillingPanel />
      </SettingsSection>

      {/* ── Appearance ─────────────────────────────────────────────────────── */}
      <SettingsSection icon={PaletteRounded} title="Appearance">
        <ThemeModeSelect />
      </SettingsSection>

      {/* ── Life areas ─────────────────────────────────────────────────────── */}
      <SettingsSection icon={CategoryRounded} title="Life areas">
        <LifeAreaManager />
      </SettingsSection>

      {/* ── Profile ────────────────────────────────────────────────────────── */}
      <SettingsSection icon={PersonRounded} title="Profile">
        <Box sx={{ display: 'flex', gap: 3, alignItems: 'flex-start', mb: 3, flexWrap: 'wrap' }}>
          {/* Avatar */}
          <Box sx={{ position: 'relative', flexShrink: 0 }}>
            <Avatar
              src={profile.avatar_url}
              sx={{ width: 72, height: 72, fontSize: '1.8rem', bgcolor: alpha(tokens.gold[400], 0.2), color: tokens.gold[400] }}
            >
              {profile.full_name?.[0] ?? user?.email?.[0]?.toUpperCase() ?? '?'}
            </Avatar>
            <Box
              onClick={() => fileRef.current?.click()}
              sx={{
                position: 'absolute', inset: 0, borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: 'rgba(0,0,0,0.5)', opacity: 0, cursor: 'pointer',
                transition: 'opacity 0.15s',
                '&:hover': { opacity: 1 },
                // On touch there is no hover, so this was a fully transparent
                // overlay: tappable, but with nothing to say the avatar could
                // be changed at all. A permanent half-strength scrim with the
                // camera icon is the affordance.
                '@media (hover: none)': { opacity: 0.85 },
              }}
            >
              {isUploading
                ? <CircularProgress size={18} sx={{ color: '#fff' }} />
                : <CameraAltRounded sx={{ fontSize: 20, color: '#fff' }} />
              }
            </Box>
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAvatarChange} />
          </Box>

          <Box sx={{ flex: 1, minWidth: 200 }}>
            <Typography sx={{ fontSize: '0.75rem', color: tokens.text.muted, mb: 0.5 }}>Signed in as</Typography>
            <Typography sx={{ fontSize: '0.9rem', fontWeight: 600, color: tokens.text.primary }}>{user?.email}</Typography>
            <Typography variant="caption" sx={{ mt: 0.25, display: 'block' }}>
              Member since {user?.created_at ? new Date(user.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '—'}
            </Typography>
          </Box>
        </Box>

        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField label="Full name" value={form.full_name ?? ''} onChange={(e) => setForm('full_name', e.target.value)} fullWidth size="small" />
          </Grid>
          <Grid item xs={12} sm={6}>
            <FormControl fullWidth size="small">
              <InputLabel>Timezone</InputLabel>
              <Select value={form.timezone ?? 'America/New_York'} label="Timezone" onChange={(e) => setForm('timezone', e.target.value)}>
                {TIMEZONES.map((tz) => <MenuItem key={tz} value={tz}>{tz.replace('_', ' ')}</MenuItem>)}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12}>
            <TextField label="Bio (optional)" value={form.bio ?? ''} onChange={(e) => setForm('bio', e.target.value)} fullWidth multiline minRows={2} size="small" placeholder="Tell WISE a bit about yourself…" />
          </Grid>
          <Grid item xs={12} sm={6}>
            <FormControl fullWidth size="small">
              <InputLabel>Week starts on</InputLabel>
              <Select value={form.week_start ?? 'monday'} label="Week starts on" onChange={(e) => setForm('week_start', e.target.value)}>
                <MenuItem value="monday">Monday</MenuItem>
                <MenuItem value="sunday">Sunday</MenuItem>
              </Select>
            </FormControl>
          </Grid>
        </Grid>

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2.5 }}>
          <Button variant="contained" size="small" onClick={handleSaveProfile} disabled={!profileForm}>
            Save Profile
          </Button>
        </Box>
      </SettingsSection>

      {/* ── WISE Personality ─────────────────────────────────────────────────── */}
      <SettingsSection icon={AutoAwesomeRounded} title="Your AI Assistant">
        <Box sx={{ mb: 2.5 }}>
          <Typography sx={{ fontSize: '0.83rem', color: tokens.text.secondary, mb: 2, lineHeight: 1.6 }}>
            Customize how WISE communicates with you. These settings shape every conversation.
          </Typography>

          {/* Name */}
          <Box sx={{ mb: 2.5 }}>
            <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 1 }}>
              Assistant Name
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
              {WISE_NAMES.map((n) => (
                <Chip key={n} label={n} size="small"
                  onClick={() => { setForm('wise_name', n); updateProfile({ wise_name: n }) }}
                  sx={{
                    cursor: 'pointer',
                    bgcolor: (form.wise_name ?? 'WISE') === n ? alpha(tokens.gold[400], 0.15) : tokens.bg.overlay,
                    border: `1px solid ${(form.wise_name ?? 'WISE') === n ? alpha(tokens.gold[400], 0.4) : tokens.border.default}`,
                    color: (form.wise_name ?? 'WISE') === n ? tokens.gold[400] : tokens.text.secondary,
                    fontWeight: (form.wise_name ?? 'WISE') === n ? 600 : 400,
                  }}
                />
              ))}
              <TextField
                size="small" placeholder="Custom…"
                value={WISE_NAMES.includes(form.wise_name ?? 'WISE') ? '' : (form.wise_name ?? '')}
                onChange={(e) => setForm('wise_name', e.target.value)}
                onBlur={() => updateProfile({ wise_name: form.wise_name })}
                sx={{ width: 100, '& .MuiOutlinedInput-root': { fontSize: '0.78rem', height: 28 } }}
              />
            </Box>
          </Box>

          {/* Personality */}
          <Box>
            <Typography sx={{ fontSize: '0.78rem', fontWeight: 600, color: tokens.text.muted, textTransform: 'uppercase', letterSpacing: '0.06em', mb: 1.25 }}>
              Personality
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              {PERSONALITIES.map((p) => {
                const selected = (form.wise_personality ?? 'balanced') === p.value
                return (
                  <Box key={p.value}
                    onClick={() => { setForm('wise_personality', p.value); updateProfile({ wise_personality: p.value }) }}
                    sx={{
                      p: 1.5, borderRadius: '10px', cursor: 'pointer',
                      border: `1px solid ${selected ? alpha(tokens.gold[400], 0.4) : tokens.border.subtle}`,
                      bgcolor: selected ? alpha(tokens.gold[400], 0.05) : 'transparent',
                      display: 'flex', alignItems: 'center', gap: 2,
                      transition: 'all 0.12s',
                      '&:hover': { borderColor: alpha(tokens.gold[400], 0.25) },
                    }}
                  >
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: selected ? tokens.gold[400] : tokens.border.strong, flexShrink: 0 }} />
                    <Box>
                      <Typography sx={{ fontSize: '0.875rem', fontWeight: selected ? 600 : 400, color: selected ? tokens.text.primary : tokens.text.secondary }}>
                        {p.label}
                      </Typography>
                      <Typography variant="caption">{p.desc}</Typography>
                    </Box>
                  </Box>
                )
              })}
            </Box>
          </Box>
        </Box>
      </SettingsSection>

      {/* ── Notifications ──────────────────────────────────────────────────── */}
      <SettingsSection icon={NotificationsRounded} title="Notifications">
        <ToggleRow label="Daily briefing" desc="Morning summary of your day from WISE" checked={prefs.daily_briefing} onChange={(v) => updatePrefs({ daily_briefing: v })} />
        <ToggleRow label="Task reminders" desc="Alerts for upcoming due dates" checked={prefs.task_reminders} onChange={(v) => updatePrefs({ task_reminders: v })} />
        <ToggleRow label="Habit reminders" desc="Evening nudge to log your habits" checked={prefs.habit_reminders} onChange={(v) => updatePrefs({ habit_reminders: v })} />
        <ToggleRow label="Weekly review" desc="Sunday summary of progress and wins" checked={prefs.weekly_review} onChange={(v) => updatePrefs({ weekly_review: v })} />
        <ToggleRow label="Goal nudges" desc="Proactive check-ins on goal milestones" checked={prefs.goal_nudges} onChange={(v) => updatePrefs({ goal_nudges: v })} />
        <ToggleRow label="Email notifications" desc="Receive summaries via email" checked={prefs.email_enabled} onChange={(v) => updatePrefs({ email_enabled: v })} />

        {prefs.daily_briefing && (
          <Box sx={{ display: 'flex', gap: 2, pt: 2, mt: 1, borderTop: `1px solid ${tokens.border.subtle}` }}>
            <TextField label="Briefing time" type="time" size="small"
              value={prefs.briefing_time ?? '08:00'}
              onChange={(e) => updatePrefs({ briefing_time: e.target.value })}
              InputLabelProps={{ shrink: true }}
              sx={{ width: 160 }}
            />
            {prefs.habit_reminders && (
              <TextField label="Habit reminder time" type="time" size="small"
                value={prefs.habit_reminder_time ?? '20:00'}
                onChange={(e) => updatePrefs({ habit_reminder_time: e.target.value })}
                InputLabelProps={{ shrink: true }}
                sx={{ width: 180 }}
              />
            )}
          </Box>
        )}
      </SettingsSection>

      {/* ── Account & Security ────────────────────────────────────────────────── */}
      <SettingsSection icon={SecurityRounded} title="Account">
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Box>
              <Typography sx={{ fontSize: '0.875rem', fontWeight: 500, color: tokens.text.primary }}>Sign out</Typography>
              <Typography variant="caption">Sign out of MY WISE on this device</Typography>
            </Box>
            <Button variant="outlined" size="small" startIcon={<LogoutRounded sx={{ fontSize: 15 }} />} onClick={handleSignOut}>
              Sign Out
            </Button>
          </Box>

          <Divider />

          {/* This button said "Delete" and did nothing but show a red toast
              reading "Contact support to delete your account" — a control
              that looks like it performs an irreversible action and instead
              tells you off. Account deletion is a real piece of work (it has
              to cascade every table and remove the auth user), so rather
              than half-build it, the button now says what it actually does
              and the dialog explains the rest. */}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
            <Box>
              <Typography sx={{ fontSize: '0.875rem', fontWeight: 500, color: tokens.status.error }}>Delete account</Typography>
              <Typography variant="caption">Remove your account and everything in it</Typography>
            </Box>
            <Button
              variant="outlined" color="error" size="small"
              startIcon={<DeleteForeverRounded sx={{ fontSize: 15 }} />}
              onClick={() => setDeleteOpen(true)}
              sx={{ flexShrink: 0 }}
            >
              How to delete
            </Button>
          </Box>
        </Box>
      </SettingsSection>
      <ConfirmDialog
        open={deleteOpen}
        title="Deleting your account"
        body={
          'Account deletion is handled by hand, so that nothing is removed by accident. '
          + 'Email us from the address you signed up with and say you want your account deleted.\n\n'
          + 'Everything goes: your tasks, goals, journal, habits, memories and imported texts. '
          + 'There is no copy kept and nothing to restore afterwards. '
          + 'If you are on a paid plan, cancel it first in Manage billing.'
        }
        confirmLabel="Got it"
        cancelLabel="Close"
        destructive={false}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => setDeleteOpen(false)}
      />
    </Box>
  )
}
