import { Toaster } from 'sonner'
import { tokens } from '@/theme'

// Backward-compat re-export: `toast` lives in @/lib/toast now (fast-refresh
// requires this file to export components only), but older imports of
// `toast` from here keep working instead of silently resolving to undefined.
// eslint-disable-next-line react-refresh/only-export-components
export { toast } from '@/lib/toast'

// ─── Styled Sonner Toaster ─────────────────────────────────────────────────
export function WiseToaster() {
  return (
    <Toaster
      position="bottom-right"
      expand={false}
      richColors
      closeButton
      toastOptions={{
        style: {
          background: tokens.bg.raised,
          border: `1px solid ${tokens.border.default}`,
          color: tokens.text.primary,
          fontFamily: '"Geist", sans-serif',
          fontSize: '0.83rem',
          borderRadius: '10px',
          boxShadow: '0 8px 40px rgba(0,0,0,0.55)',
          backdropFilter: 'blur(12px)',
        },
        className: 'wise-toast',
      }}
      style={{
        '--width': '360px',
      }}
    />
  )
}
