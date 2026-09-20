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
      // Clear of the phone's tab bar.
      //
      // sonner goes full width along the bottom below 600px, which put every
      // toast — and its close button — directly over the navigation. The bar
      // is 56px plus the home indicator, so 72px leaves a little breathing
      // room above it.
      //
      // env() rather than var(--safe-bottom): the Toaster renders outside the
      // AppShell, in a portal, so it is not guaranteed to inherit the app's
      // custom properties.
      mobileOffset={{ bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))', left: 16, right: 16 }}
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
