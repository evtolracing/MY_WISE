// src/hooks/useConfirm.jsx
//
// "Are you sure?" without eight copies of the same state.
//
// Nine destructive actions in this app fired straight from an icon click with
// no confirmation and no undo — a goal and its milestones, an agent and its
// run history, a habit and every log behind it, a journal entry, a memory, a
// webhook, an admin grant, a calendar event, and a whole conversation. Small
// icons, often next to Edit, frequently on a phone. One mis-tap destroyed
// something written by hand.
//
// ConfirmDialog already existed and was used in six places. The reason it was
// not used in the other nine is almost certainly friction: each one needs a
// piece of state, a handler, and a block of JSX, and that is enough work to
// skip when you are busy. So the friction is what this removes.
//
//     const { confirm, dialog } = useConfirm()
//
//     <IconButton onClick={() => confirm({
//       title: `Delete "${goal.title}"?`,
//       body: 'Its milestones go too. This cannot be undone.',
//       onConfirm: () => deleteGoal(goal.id),
//     })} />
//
//     {dialog}
//
// Three lines. Fewer than it takes to not bother.

import { useCallback, useState } from 'react'
import ConfirmDialog from '@/components/common/ConfirmDialog'

export function useConfirm() {
  // The whole request, or null. Holding the callback in state rather than in a
  // ref is deliberate: the dialog must re-render when it changes, and a stale
  // closure here would delete the wrong thing — which is the one bug this
  // helper must not have.
  const [request, setRequest] = useState(null)

  const confirm = useCallback((options) => {
    if (!options?.onConfirm) {
      // A confirmation with nothing behind it is a dialog that quietly does
      // nothing when you press Delete, which is worse than no dialog.
      console.error('[useConfirm] confirm() needs an onConfirm')
      return
    }
    setRequest(options)
  }, [])

  const close = useCallback(() => setRequest(null), [])

  const dialog = (
    <ConfirmDialog
      open={Boolean(request)}
      title={request?.title ?? ''}
      body={request?.body ?? 'This cannot be undone.'}
      confirmLabel={request?.confirmLabel ?? 'Delete'}
      cancelLabel={request?.cancelLabel ?? 'Cancel'}
      destructive={request?.destructive ?? true}
      onClose={close}
      onConfirm={() => {
        // Closed first, then run. If the action throws, the dialog is already
        // gone and the error surfaces as a toast — rather than leaving a
        // half-dead dialog on screen with a spinner that never stops.
        const run = request?.onConfirm
        close()
        run?.()
      }}
    />
  )

  return { confirm, dialog, isOpen: Boolean(request) }
}
