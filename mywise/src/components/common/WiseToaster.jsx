import { Toaster, toast as sonnerToast } from 'sonner'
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

// ─── Typed toast helpers ───────────────────────────────────────────────────
export const toast = {
  success: (msg, opts) => sonnerToast.success(msg, {
    style: { borderLeft: `3px solid ${tokens.status.success}` },
    ...opts,
  }),
  error: (msg, opts) => sonnerToast.error(msg, {
    style: { borderLeft: `3px solid ${tokens.status.error}` },
    ...opts,
  }),
  info: (msg, opts) => sonnerToast.info(msg, {
    style: { borderLeft: `3px solid ${tokens.ice[400]}` },
    ...opts,
  }),
  warning: (msg, opts) => sonnerToast.warning(msg, {
    style: { borderLeft: `3px solid ${tokens.status.warning}` },
    ...opts,
  }),
  wise: (msg, opts) => sonnerToast(msg, {
    icon: '✦',
    style: {
      borderLeft: `3px solid ${tokens.gold[400]}`,
      background: `linear-gradient(135deg, ${tokens.bg.raised} 0%, rgba(212,175,82,0.05) 100%)`,
    },
    ...opts,
  }),
  loading: (msg, opts) => sonnerToast.loading(msg, {
    style: { borderLeft: `3px solid ${tokens.ice[400]}` },
    ...opts,
  }),
  promise: (promise, msgs) => sonnerToast.promise(promise, msgs),
  dismiss: (id) => sonnerToast.dismiss(id),
}

export default toast
