// The tool table has to match the tools that actually exist.
//
// Two lists used to describe WISE's tools on the client — what to show while
// each one runs, and what goes stale when it finishes — and both had drifted
// from the edge function without anything failing:
//
//   * the display table named 8 of 22, so two thirds of the tools showed a
//     grey chip with a raw `snake_case` name in it;
//   * the invalidation chain was missing save_memory, so a memory saved from
//     chat did not appear on the Memory page until a reload. That is the
//     exact "memory does nothing" symptom that sent us looking.
//
// Neither is the kind of thing anyone remembers to update when adding a tool,
// and neither breaks loudly. So this file reads the edge function's own tool
// list and compares, in both directions, by name.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOL_META, toolDisplay, invalidationsFor, toolWrites, toolConfirms } from '../toolMeta'

const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')
const REPO = join(SRC, '..', '..')
const chatFn = readFileSync(join(REPO, 'supabase', 'functions', 'chat', 'index.ts'), 'utf8')

/**
 * The names in the WISE_TOOLS array, and only those.
 *
 * Sliced to the array first rather than grepping the whole file, so a `name:`
 * inside a tool's input schema — or anywhere else in 1,700 lines — cannot
 * smuggle a phantom tool into the expected set.
 */
function declaredTools(source) {
  const start = source.indexOf('const WISE_TOOLS = [')
  if (start === -1) throw new Error('WISE_TOOLS array not found — this test is asserting nothing')

  // Walk brackets from the opening one so nested arrays in the schemas (enum
  // lists, required lists) do not end the slice early.
  const open = source.indexOf('[', start)
  let depth = 0
  let end = -1
  for (let i = open; i < source.length; i++) {
    if (source[i] === '[') depth++
    else if (source[i] === ']') {
      depth--
      if (depth === 0) { end = i; break }
    }
  }
  if (end === -1) throw new Error('WISE_TOOLS array never closes')

  const block = source.slice(open, end)
  // Top-level tool names sit at a known indent directly under the array;
  // schema properties are deeper and quoted differently.
  return [...block.matchAll(/^\s{4}name:\s*'([a-z_]+)',$/gm)].map((m) => m[1])
}

/** The tool names executeTool actually handles. */
function implementedTools(source) {
  const start = source.indexOf('async function executeTool')
  if (start === -1) throw new Error('executeTool not found')
  return [...source.slice(start).matchAll(/^\s{4}case '([a-z_]+)':/gm)].map((m) => m[1])
}

const declared = declaredTools(chatFn)
const implemented = implementedTools(chatFn)

describe('the edge function parses at all', () => {
  it('finds a believable number of tools', () => {
    // If the parser breaks, every comparison below passes vacuously.
    expect(declared.length).toBeGreaterThan(15)
  })

  it('declares no tool twice', () => {
    expect(new Set(declared).size).toBe(declared.length)
  })
})

describe('every declared tool is implemented', () => {
  for (const name of declared) {
    it(`${name} has a case in executeTool`, () => {
      expect(implemented).toContain(name)
    })
  }
})

describe('TOOL_META matches the edge function', () => {
  for (const name of declared) {
    it(`${name} has an entry`, () => {
      expect(TOOL_META[name], `add ${name} to lib/toolMeta.js`).toBeDefined()
    })
  }

  it('describes no tool that does not exist', () => {
    // The other direction. An entry for a tool that was renamed or removed is
    // dead weight that looks maintained.
    const phantom = Object.keys(TOOL_META).filter((n) => !declared.includes(n))
    expect(phantom, 'these are in TOOL_META but not in the edge function').toEqual([])
  })
})

describe('each entry is usable', () => {
  for (const [name, meta] of Object.entries(TOOL_META)) {
    it(`${name} is described in present tense, not snake_case`, () => {
      expect(meta.label).toBeTruthy()
      expect(meta.label, 'the label is shown to the user').not.toMatch(/_/)
      // "Creating task", not "creating task" — it starts a chip.
      expect(meta.label[0]).toBe(meta.label[0].toUpperCase())
    })

    it(`${name} has an icon and a tone`, () => {
      expect(meta.icon).toBeTruthy()
      expect(typeof meta.tone).toBe('string')
    })

    it(`${name} says whether it writes`, () => {
      expect(typeof meta.writes).toBe('boolean')
    })

    it(`${name} lists invalidations as an array`, () => {
      expect(Array.isArray(meta.invalidates)).toBe(true)
    })
  }
})

describe('invalidation keys are real', () => {
  // A typo here is silent: invalidateQueries against a key nothing uses just
  // does nothing, and the page stays stale exactly as if the line were
  // missing. So check every key root against the key factories the hooks
  // actually query with.
  const roots = new Set()
  for (const file of readdirSync(join(SRC, 'hooks'))) {
    if (!file.endsWith('.js')) continue
    const src = readFileSync(join(SRC, 'hooks', file), 'utf8')
    // `[a-z_-]`, with the underscore. Without it this parser could not see
    // ['life_areas'] or ['task_sections'] — so a tool invalidating either
    // would be reported as a typo, and the fix would look like renaming a
    // perfectly good key to get past the test.
    for (const m of src.matchAll(/all:\s*\['([a-z_-]+)'\]/g)) roots.add(m[1])
    for (const m of src.matchAll(/queryKey:\s*\['([a-z_-]+)'/g)) roots.add(m[1])
  }

  it('found the query keys to check against', () => {
    expect(roots.size).toBeGreaterThan(8)
    // Spot-check the parser against keys we know exist, including the two
    // with an underscore in them.
    expect(roots.has('tasks')).toBe(true)
    expect(roots.has('memories')).toBe(true)
    expect(roots.has('life_areas')).toBe(true)
    expect(roots.has('task_sections')).toBe(true)
  })

  for (const [name, meta] of Object.entries(TOOL_META)) {
    for (const key of meta.invalidates) {
      it(`${name} invalidates '${key}', which something queries`, () => {
        expect(roots.has(key), `no hook queries ['${key}'] — typo?`).toBe(true)
      })
    }
  }
})

describe('the tools that change data are marked as such', () => {
  // Stage 4 hangs confirmation off `writes`, so a destructive tool marked
  // read-only would skip its "are you sure".
  const shouldWrite = declared.filter((n) => /^(create|update|delete|save|set|log|bulk|reschedule)_/.test(n))

  for (const name of shouldWrite) {
    it(`${name} is marked as a write`, () => {
      expect(toolWrites(name)).toBe(true)
    })
  }

  for (const name of declared.filter((n) => n.startsWith('search_'))) {
    it(`${name} is not marked as a write`, () => {
      expect(toolWrites(name)).toBe(false)
    })
  }
})

describe('the tools that ask before acting', () => {
  // A destructive tool refuses its first call and hands back a scope for the
  // assistant to put to the person. Two halves that must agree:
  //
  //   * the SCHEMA carries a `confirmed` property, or the model has no way to
  //     answer the question and the operation can never happen at all;
  //   * the case calls requireConfirmation, or the property is decoration and
  //     the delete goes through unannounced.
  //
  // Either half alone is worse than neither. The first without the second is
  // a promise the code does not keep.
  const withConfirmedProperty = declared.filter((name) => {
    const def = chatFn.slice(chatFn.indexOf(`name: '${name}',`))
    const schema = def.slice(0, def.indexOf('\n  },'))
    return schema.includes('CONFIRMED_PROPERTY')
  })

  const gatedInCode = new Set(
    [...chatFn.matchAll(/case '([a-z_]+)': \{[\s\S]*?(?=\n {4}case '|\n {4}default:)/g)]
      .filter((m) => m[0].includes('requireConfirmation('))
      .map((m) => m[1])
  )

  it('found some', () => {
    expect(withConfirmedProperty.length).toBeGreaterThan(3)
    expect(gatedInCode.size).toBeGreaterThan(3)
  })

  it('every tool that accepts `confirmed` actually checks it', () => {
    const decorative = withConfirmedProperty.filter((n) => !gatedInCode.has(n))
    expect(decorative, 'these advertise a confirmation they never ask for').toEqual([])
  })

  it('every tool that checks it accepts it', () => {
    // Without the schema property the model cannot say yes, so the tool would
    // refuse forever.
    const unanswerable = [...gatedInCode].filter((n) => !withConfirmedProperty.includes(n))
    expect(unanswerable, 'these gate on a flag their schema does not accept').toEqual([])
  })

  it('every destructive tool is one of them', () => {
    // Deleting is the whole reason this exists. A new delete_* tool that
    // forgets to gate fails here rather than in someone's account.
    const deletions = declared.filter((n) => n.startsWith('delete_'))
    expect(deletions.length).toBeGreaterThan(2)
    for (const name of deletions) {
      expect(gatedInCode.has(name), `${name} deletes without asking`).toBe(true)
    }
  })

  it('the client table agrees with the edge function', () => {
    // A tool that gates server-side but is not marked here means its
    // confirmation turn looks, on screen, like the assistant failing to do
    // what it was asked.
    for (const name of declared) {
      expect(toolConfirms(name), `${name}: TOOL_META says ${toolConfirms(name)}, the function says ${gatedInCode.has(name)}`)
        .toBe(gatedInCode.has(name))
    }
  })

  it('nothing that only creates or reads asks first', () => {
    // Confirming a create is what makes an assistant tiring.
    for (const name of declared.filter((n) => /^(create|get|search)_/.test(n))) {
      expect(toolConfirms(name), `${name} should just do it`).toBe(false)
    }
  })
})

describe('unknown tools degrade rather than break', () => {
  // A tool shipped to the edge function ahead of the client must not take the
  // stream down mid-answer.
  it('gets a readable label', () => {
    expect(toolDisplay('summon_kraken').label).toBe('Summon kraken')
  })

  it('gets an icon and a colour', () => {
    const d = toolDisplay('summon_kraken')
    expect(d.icon).toBeTruthy()
    expect(typeof d.color).toBe('string')
  })

  it('invalidates nothing', () => {
    expect(invalidationsFor('summon_kraken')).toEqual([])
  })
})

describe('colours follow the theme', () => {
  // buildTheme() rewrites the shared tokens object in place, so a colour read
  // at module scope freezes at whichever palette loaded first. toolMeta must
  // read through palette() — see lib/palette.js.
  const src = readFileSync(join(SRC, 'lib', 'toolMeta.js'), 'utf8')

  it('resolves tones through palette()', () => {
    expect(src).toMatch(/palette\(\(\)\s*=>/)
  })

  it('does not bake colours into the entries', () => {
    const table = src.slice(src.indexOf('export const TOOL_META'))
    expect(table, 'entries must name a tone, not read tokens directly').not.toMatch(/tokens\./)
  })
})
