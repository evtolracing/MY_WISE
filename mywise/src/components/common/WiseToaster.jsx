import { Toaster } from 'sonner'
import { tokens } from '@/theme'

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
