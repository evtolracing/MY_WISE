#!/usr/bin/env node
//
// Every `@/…` import in mywise/src must resolve to a file that exists.
//
// WHY THIS EXISTS. A hook shipped importing '@/store/authStore' when the store
// is at '@/store/auth'. Vite caught it on the first page load — but only after
// it reached a browser, because the check that was supposed to catch it could
// not: the bundle check ran against a partial copy of the tree and stubbed
// every import it could not resolve, so a WRONG path and a
// legitimately-absent-here path looked identical.
//
// A verification step that cannot tell those two apart verifies nothing. This
// one runs against the real tree and has no stubs: an unresolved specifier is
// an error, full stop.
//
//   node scripts/check-imports.mjs

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'mywise', 'src')

if (!existsSync(SRC)) {
  console.error(`no such directory: ${SRC}`)
  process.exit(2)
}

/** Every .js/.jsx file under src, so a missing file is a fact rather than a guess. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(js|jsx)$/.test(name)) out.push(p)
  }
  return out
}

const files = walk(SRC)

// The same resolution order Vite uses for the @ alias.
const resolves = (spec) =>
  [spec, `${spec}.js`, `${spec}.jsx`, `${spec}/index.js`, `${spec}/index.jsx`]
    .some((c) => existsSync(join(SRC, c)))

const problems = []

for (const file of files) {
  const text = readFileSync(file, 'utf8')
  // Static imports, re-exports and dynamic import() alike — a lazy route that
  // points at nothing fails at click time, which is worse, not better.
  const pattern = /(?:from|import)\s*\(?\s*['"]@\/([^'"]+)['"]/g
  let m
  while ((m = pattern.exec(text)) !== null) {
    const spec = m[1]
    if (!resolves(spec)) {
      const line = text.slice(0, m.index).split('\n').length
      problems.push({ file: relative(SRC, file), line, spec })
    }
  }
}

if (problems.length === 0) {
  console.log(`✓ every @/ import in ${files.length} files resolves`)
  process.exit(0)
}

console.error(`\n✗ ${problems.length} import${problems.length === 1 ? '' : 's'} point at nothing:\n`)
for (const p of problems) {
  console.error(`  mywise/src/${p.file}:${p.line}`)
  console.error(`      @/${p.spec}`)

  // A near-miss is almost always a renamed or misremembered module, so name
  // the candidate rather than leaving someone to grep for it.
  const base = p.spec.split('/').pop().toLowerCase()
  const near = files
    .map((f) => relative(SRC, f).replace(/\\/g, '/'))
    .filter((f) => {
      const stem = f.split('/').pop().replace(/\.(js|jsx)$/, '').toLowerCase()
      return stem.includes(base) || base.includes(stem)
    })
  if (near.length) {
    console.error(`      did you mean: ${near.map((f) => `@/${f.replace(/\.(js|jsx)$/, '')}`).join(', ')}`)
  }
  console.error('')
}
process.exit(1)
