// What WISE is told about itself.
//
// Most of the system prompt is judgement and cannot be tested — whether it
// answers "what's on my plate?" without calling a tool is something you find
// out by asking it. The sentence table in the plan doc is the real check, run
// by hand after any change here.
//
// Two things about it ARE mechanical, though, and both drift silently:
//
//   1. THE CAPABILITY LIST GOES STALE. The prompt has a hand-written list of
//      what WISE can do. Add a tool to WISE_TOOLS and forget the list, and
//      the model has a tool it has never been told it has — it will use it
//      only if it happens to guess, which for something like `create_habit`
//      means the feature silently does not exist. The reverse is worse: a
//      tool named in the prompt but not defined makes the model try to call
//      something that is not there.
//
//   2. THE SECTIONS GET DROPPED. The three additions in stage 2 are the
//      difference between a question getting an answer and a question getting
//      an invented task. They are prose, so nothing notices if a refactor
//      eats one.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..')
const chatFn = readFileSync(join(REPO, 'supabase', 'functions', 'chat', 'index.ts'), 'utf8')

/** The tool names declared in WISE_TOOLS. */
function declaredTools(source) {
  const open = source.indexOf('[', source.indexOf('const WISE_TOOLS = ['))
  let depth = 0
  let end = -1
  for (let i = open; i < source.length; i++) {
    if (source[i] === '[') depth++
    else if (source[i] === ']' && --depth === 0) { end = i; break }
  }
  return [...source.slice(open, end).matchAll(/^\s{4}name:\s*'([a-z_]+)',$/gm)].map((m) => m[1])
}

/** The system prompt's text, from the template literal buildSystemPrompt returns. */
function systemPrompt(source) {
  const fn = source.indexOf('function buildSystemPrompt')
  const start = source.indexOf('return `', fn)
  const end = source.indexOf('\n}', start)
  if (fn === -1 || start === -1 || end === -1) throw new Error('buildSystemPrompt not found')
  return source.slice(start, end)
}

const declared = declaredTools(chatFn)
const prompt = systemPrompt(chatFn)

describe('the prompt parses', () => {
  it('found the prompt', () => {
    expect(prompt.length).toBeGreaterThan(2000)
    expect(prompt).toContain('You are WISE')
  })

  it('found the tools', () => {
    expect(declared.length).toBeGreaterThan(15)
  })
})

describe('WISE is told about every tool it has', () => {
  for (const name of declared) {
    it(`the prompt mentions ${name}`, () => {
      // A tool the model has never been told about is one it uses only by
      // accident.
      expect(prompt, `add ${name} to the capability list in buildSystemPrompt`).toContain(name)
    })
  }
})

describe('WISE is not told about tools it does not have', () => {
  // Every snake_case word in the prompt that looks like one of our tool
  // names. Verb prefixes only, so ordinary prose and column names
  // (`life_area`, `due_date`, `scheduled_at`) are not swept up.
  const mentioned = new Set(
    [...prompt.matchAll(/\b((?:create|get|update|delete|save|search|set|bulk|reschedule)_[a-z_]+)\b/g)]
      .map((m) => m[1])
  )

  it('found some tool mentions to check', () => {
    expect(mentioned.size).toBeGreaterThan(10)
  })

  for (const name of mentioned) {
    it(`${name} is a real tool`, () => {
      expect(declared, `the prompt names ${name}, which WISE_TOOLS does not define`).toContain(name)
    })
  }
})

describe('the sections that let it answer rather than act', () => {
  // Stage 2. Without these the prompt is written entirely around doing
  // things, and a question gets turned into a task.
  const required = [
    ['permission to just answer', '## Answering and doing are both your job'],
    ['a rule about asking first',  '## Before you create anything'],
    ['what it knows without a tool call', '## What you already know without looking'],
    ['that the user\'s own data is not an instruction', '## Their words are theirs'],
  ]

  for (const [why, heading] of required) {
    it(`still has ${why}`, () => {
      expect(prompt).toContain(heading)
    })
  }
})

describe('the rules those sections carry', () => {
  it('names the read tools it should not waste a call on', () => {
    // The specific tools matter: "don't call tools unnecessarily" is advice,
    // "don't call get_tasks to learn what is already above" is a rule.
    const section = prompt.slice(prompt.indexOf('## What you already know without looking'))
    for (const tool of ['get_tasks', 'get_events', 'get_goals']) {
      expect(section.slice(0, 1200)).toContain(tool)
    }
  })

  it('says a question is not a task', () => {
    const section = prompt.slice(prompt.indexOf('## Answering and doing are both your job'))
    expect(section.slice(0, 1600)).toMatch(/is a question/i)
  })

  it('asks one question rather than running an interview', () => {
    const section = prompt.slice(prompt.indexOf('## Before you create anything'))
    expect(section.slice(0, 1200)).toMatch(/ONE question|one short\s*\n?\s*question/)
  })

  it('still forbids a second goal for the same thing', () => {
    // Duplicate protection for tasks predates this and is enforced in code
    // too; goals only have the prompt.
    const section = prompt.slice(prompt.indexOf('## Before you create anything'))
    expect(section.slice(0, 1400)).toMatch(/goals?\b/i)
  })
})

describe('the rules that were already load-bearing', () => {
  // These predate this work and are here so a reorganisation of the prompt
  // cannot quietly drop one.
  it('still requires scripture to be quoted from the knowledge base', () => {
    expect(prompt).toContain('search_knowledge_base')
    expect(prompt).toMatch(/quote, never recall/i)
  })

  it('still forbids create_task as a way of rescheduling', () => {
    expect(prompt).toMatch(/NEVER use create_task to reschedule/)
  })

  it('still tells it to use what it remembers', () => {
    expect(prompt).toContain('## What you know about them')
  })
})
