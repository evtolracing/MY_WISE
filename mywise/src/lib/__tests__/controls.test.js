// Controls that do something when you press them.
//
// Every bug pinned here had the same shape: the control rendered, looked
// right, showed a hover state, and did nothing. React accepts an unknown prop
// on a component without a warning, a `<Box>` with no onClick is valid JSX,
// and a `disabled` expression that can never go false compiles perfectly. None
// of it fails a build. You find out when someone tries to delete something.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

/**
 * Source with its comments removed.
 *
 * Every rule here searches for a forbidden string, and the file it guards
 * explains the bug by quoting that exact string in a comment. Without this the
 * fix fails its own test.
 */
const read = (p) =>
  readFileSync(join(SRC, p), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l))
    .join('\n')

function sourceFiles(dir = SRC, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === '__tests__') continue
      sourceFiles(full, out)
    } else if (/\.jsx$/.test(name)) {
      out.push(relative(SRC, full).split(sep).join('/'))
    }
  }
  return out
}

const FILES = sourceFiles()

/** The JSX element starting at `from`, brace-aware so nested props survive. */
function elementAt(src, from) {
  let depth = 0
  for (let i = from; i < src.length; i++) {
    const c = src[i]
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return src.slice(from, i + 1)
  }
  return src.slice(from)
}

/** Every `<Name …>` opening tag in a file. */
function elements(src, name) {
  const out = []
  const re = new RegExp(`<${name}[\\s/>]`, 'g')
  let m
  while ((m = re.exec(src))) out.push(elementAt(src, m.index))
  return out
}

describe('ConfirmDialog', () => {
  // Six call sites passed `onCancel` to a component declaring `onClose`. React
  // said nothing, so Cancel did nothing, the backdrop did nothing and Escape
  // did nothing — a confirmation whose only exit was to go through with the
  // deletion. A dialog that pressures you into a destructive action is worse
  // than a dead button.
  it('is dismissible from every call site', () => {
    const offenders = []
    for (const f of FILES) {
      for (const el of elements(read(f), 'ConfirmDialog')) {
        if (!/\bonClose=|\bonCancel=/.test(el)) offenders.push(f)
      }
    }
    expect(offenders).toEqual([])
  })

  it('still tolerates the wrong name rather than trapping someone', () => {
    // Belt and braces: the call sites are fixed, and the component accepts
    // either and warns in development.
    const src = read('components/common/ConfirmDialog.jsx')
    expect(src).toMatch(/const dismiss = onClose \?\? onCancel/)
    expect(src).toMatch(/onClick=\{dismiss\}/)
  })

  it('confirms through onConfirm at every call site', () => {
    for (const f of FILES) {
      for (const el of elements(read(f), 'ConfirmDialog')) {
        expect(/\bonConfirm=/.test(el), `${f} renders a confirm with no action`).toBe(true)
      }
    }
  })
})

describe('the knowledge base row', () => {
  const src = read('components/memory/KnowledgeBase.jsx')

  // A link whose import never starts sits at status 'pending' for good. Remove
  // was disabled by that same flag, so the row could not be deleted, retried,
  // or got rid of at all — a permanent entry in a list you own.
  it('never disables Remove', () => {
    const removeButton = src.slice(src.indexOf('aria-label={`Remove '))
    const tag = removeButton.slice(0, removeButton.indexOf('>') + 1)
    expect(tag).not.toMatch(/disabled=/)
  })

  // And the buttons that could unstick it were disabled by the stuck state.
  it('leaves the retry controls usable when a source is stuck', () => {
    expect(src).toMatch(/const stuck = busy && !job/)

    // Scoped to SourceRow, and BOUNDED at the next top-level function —
    // ImportDialog is defined below it and has its own perfectly correct
    // `disabled={!canSubmit || …}`. The search box above the list is likewise
    // disabled when there are no sources, which is right and unrelated.
    const from = src.indexOf('function SourceRow(')
    const rest = src.slice(from + 1)
    const next = rest.indexOf('\nfunction ')
    const row = next === -1 ? rest : rest.slice(0, next)
    const disables = [...row.matchAll(/disabled=\{([^}]*)\}/g)].map((m) => m[1].trim())

    expect(disables.length, 'sanity: the row should still have disabled controls').toBeGreaterThan(0)
    for (const d of disables) {
      expect(d, `"${d}" would stay disabled on a stuck source`).toMatch(/!stuck/)
    }
  })

  it('says a source is stuck instead of animating a bar forever', () => {
    expect(src).toMatch(/\{stuck && \(/)
    expect(src).toMatch(/\{busy && !stuck && \(/)
  })
})

describe('the notifications panel', () => {
  const src = read('components/layout/NotificationsPanel.jsx')
  const header = read('components/layout/Header.jsx')

  // It shipped with three invented rows in front of a real table that
  // reminders and agents have been writing to the whole time.
  it('reads the real table, not a mock array', () => {
    expect(src).not.toMatch(/MOCK_NOTIFICATIONS\s*=/)
    expect(src).toMatch(/useNotifications\(\)/)
  })

  it('has no hardcoded unread count', () => {
    expect(src).not.toMatch(/2 unread/)
    expect(header).not.toMatch(/badgeContent=\{\d+\}/)
  })

  it('wires mark-all-read', () => {
    const el = elements(src, 'IconButton').find((e) => /DoneAll|Mark all/.test(e)
      || /aria-label="Mark all as read"/.test(e))
    expect(el, 'the mark-all button should exist').toBeTruthy()
    expect(el).toMatch(/onClick=/)
  })

  it('makes a row a real button rather than a Box with a pointer cursor', () => {
    expect(src).toMatch(/component="button"/)
    expect(src).toMatch(/onClick=\{\(\) => open\(n\)\}/)
  })
})

describe('nothing pretends to be clickable', () => {
  // `cursor: 'pointer'` with no handler is the tell. It was on the notification
  // rows and on a "View all notifications" link that went nowhere.
  const EXEMPT = new Set([
    // Drag handles and cards whose parent carries the handler.
    'components/tasks/KanbanBoard.jsx',
    'components/common/SpringAnimations.jsx',
  ])

  it('every element with a pointer cursor has something to click', () => {
    const offenders = []
    for (const f of FILES) {
      if (EXEMPT.has(f)) continue
      const src = read(f)
      // Walk each sx/style object that sets a pointer cursor and check the
      // element it belongs to carries a handler or is a link.
      for (const m of src.matchAll(/cursor:\s*'pointer'/g)) {
        // The opening tag this sits inside: scan back to the nearest '<'.
        const open = src.lastIndexOf('<', m.index)
        if (open === -1) continue
        const el = elementAt(src, open)
        const wired = /onClick=|onMouseDown=|component="button"|component=\{?Link|href=|onPointerDown=|\{\.\.\.[a-zA-Z]/.test(el)
        if (!wired) offenders.push(`${f}: ${el.slice(0, 60).replace(/\s+/g, ' ')}…`)
      }
    }
    expect(offenders).toEqual([])
  })
})

describe('nothing is deleted without being asked', () => {
  // Nine destructive actions fired straight from an icon click with no
  // confirmation and no undo: a goal and its milestones, an agent and its run
  // history, a habit and every log behind it, a journal entry, a memory, a
  // webhook, an admin grant, a calendar event, and a whole conversation.
  // Small icons, usually beside Edit, often on a phone.
  //
  // The rule: a delete mutation is either called from inside a confirm()
  // callback, or from a ConfirmDialog's onConfirm. Never from an onClick.

  /** Files that call a delete/revoke mutation at all. */
  const DELETERS = [
    'pages/Goals/index.jsx',
    'pages/Habits/index.jsx',
    'pages/Agents/index.jsx',
    'pages/Journal/index.jsx',
    'pages/Memory/index.jsx',
    'pages/Integrations/index.jsx',
    'pages/Admin/index.jsx',
    'pages/Calendar/index.jsx',
    'components/chat/ConversationSidebar.jsx',
  ]

  it('every page that deletes something asks first', () => {
    for (const f of DELETERS) {
      const src = read(f)
      const guarded = /useConfirm\(\)/.test(src) || /<ConfirmDialog/.test(src)
      expect(guarded, `${f} deletes without a confirmation`).toBe(true)
    }
  })

  it('renders the dialog wherever it asks', () => {
    // A confirm() with no dialog mounted is a button that silently does
    // nothing — the failure mode this whole file exists to catch.
    for (const f of FILES) {
      // The hook's own file declares useConfirm(); it does not call it.
      if (f === 'hooks/useConfirm.jsx') continue
      const src = read(f)
      if (!/=\s*useConfirm\(\)/.test(src)) continue
      expect(/\{confirmDialog\}/.test(src), `${f} calls confirm() but never renders the dialog`).toBe(true)
    }
  })

  it('never wires a delete mutation straight to an onClick', () => {
    const offenders = []
    for (const f of FILES) {
      const src = read(f)
      // `onClick={() => deleteThing(...)}` or `onDelete={deleteThing}` — the
      // shape that skips the question entirely.
      for (const m of src.matchAll(/on(?:Click|Delete)=\{(?:\(\) => )?(delete[A-Z]\w*|revoke)\b/g)) {
        offenders.push(`${f}: ${m[0]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('gives the confirmation something specific to say', () => {
    // "Are you sure?" with no subject is a dialog people click through. Every
    // call names what is going, and says what else goes with it.
    for (const f of FILES) {
      const src = read(f)
      for (const m of src.matchAll(/confirm\(\{([\s\S]{0,600}?)\}\)/g)) {
        const body = m[1]
        if (!/onConfirm:/.test(body)) continue
        expect(/title:/.test(body), `${f}: a confirm with no title`).toBe(true)
        expect(/body:/.test(body), `${f}: a confirm with no explanation`).toBe(true)
      }
    }
  })
})
