// What may be downloaded before the app appears.
//
// The other tests in this folder check that the app is correct. These check
// that it is fast, which is a property nothing else notices when it breaks: a
// static `import` added to the wrong file does not fail a build, does not fail
// a test, and does not look wrong in review. It just quietly puts another
// half-megabyte in front of the first paint, and the regression is discovered
// months later by somebody on a phone.
//
// So the rules are written down and read off the source.
//
// The history behind each one is in the comment above it. Briefly: the app
// shipped as one 2.3MB JavaScript file, and getting it down to a 575kB entry
// meant lazy routes, gating three.js, splitting the charts out of the
// dashboard, tearing out GSAP and importing echarts modularly. Every one of
// those is a static import away from coming back.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { staggerDelay, MAX_STAGGER_MS, STAGGER_STEP_MS } from '@/lib/entrance'

const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

/** Every .js/.jsx file under src, as POSIX-ish paths relative to src. */
function sourceFiles(dir = SRC, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue
      sourceFiles(full, out)
    } else if (/\.(js|jsx)$/.test(name)) {
      out.push(relative(SRC, full).split(sep).join('/'))
    }
  }
  return out
}

/**
 * Source with its comments removed.
 *
 * Every rule below is a search for a forbidden line, and this file explains
 * each rule by quoting the forbidden line in a comment — which the search then
 * finds, in itself and in the files it is guarding. Comments have to go before
 * anything is matched.
 *
 * Block comments, and line comments that occupy a whole line. A trailing `//`
 * after code is left alone deliberately: stripping those means deciding
 * whether the slashes are inside a string, and `'https://…'` is common enough
 * in this codebase to make that worth avoiding.
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n')
}

const FILES = sourceFiles()
const TEXT = new Map(FILES.map((f) => [f, stripComments(readFileSync(join(SRC, f), 'utf8'))]))

/**
 * Files with a STATIC import of a package.
 *
 * Matches the `from '…'` clause rather than the `import` keyword, because a
 * named import wraps across lines and an anchored single-line pattern silently
 * misses exactly the multi-line imports that carry the heaviest libraries.
 * A dynamic import is `import('pkg')` with no `from`, so it is not caught.
 */
function staticImporters(pkg) {
  // `from 'pkg'` or `from 'pkg/anything'`, but not `from 'pkg-other'`.
  const re = new RegExp(String.raw`\bfrom\s+['"]${pkg}(?:/[^'"]*)?['"]`)
  return FILES.filter((f) => re.test(TEXT.get(f)))
}

describe('what is on the critical path', () => {
  // three.js and react-three-fiber are 811kB — the single largest dependency
  // in the app — for a decorative particle field and a spinning orb. Both are
  // reached through lazy() behind shouldRenderAmbient3D(), which says no on
  // every phone. A static import anywhere outside components/three/ would
  // fetch the chunk on every page load again, phones included.
  it('keeps three.js reachable only through components/three/', () => {
    const importers = [...staticImporters('three'), ...staticImporters('@react-three/[a-z]+')]
    const strays = importers.filter((f) => !f.startsWith('components/three/'))
    expect(strays).toEqual([])
  })

  it('loads components/three/ only through lazy()', () => {
    const referrers = FILES.filter((f) =>
      !f.startsWith('components/three/') && TEXT.get(f).includes('@/components/three/'))
    for (const f of referrers) {
      const src = TEXT.get(f)
      // Every mention has to be inside a lazy(() => import(...)).
      const staticRefs = src.match(/^\s*import[^\n]*?from\s+['"]@\/components\/three\/[^'"]*['"]/gm)
      expect(staticRefs, `${f} imports a 3D component eagerly`).toBeNull()
    }
  })

  // recharts plus its d3 and lodash dependencies are 375kB, and the chart it
  // draws sits below the fold of the dashboard — the route people land on.
  // It lives behind one lazy component so the numbers at the top paint first.
  it('keeps recharts in the one lazily-loaded chart component', () => {
    expect(staticImporters('recharts')).toEqual(['components/dashboard/ActivityChart.jsx'])
  })

  it('loads ActivityChart only through lazy()', () => {
    for (const f of FILES) {
      if (f === 'components/dashboard/ActivityChart.jsx') continue
      const src = TEXT.get(f)
      if (!src.includes('ActivityChart')) continue
      expect(
        /lazy\(\s*\(\s*\)\s*=>\s*import\(\s*['"]@\/components\/dashboard\/ActivityChart['"]/.test(src),
        `${f} must reach ActivityChart through lazy(() => import(...))`,
      ).toBe(true)
    }
  })

  // `import ReactECharts from 'echarts-for-react'` pulls the entire library —
  // every chart type and both renderers, 1,062kB — to draw two charts. The
  // modular entry point ships nothing until it is registered, which halves it.
  it('imports echarts modularly, never the barrel', () => {
    for (const f of FILES) {
      const src = TEXT.get(f)
      expect(
        /from\s+['"]echarts['"]/.test(src),
        `${f} imports the full echarts barrel; use echarts/core`,
      ).toBe(false)
      expect(
        /from\s+['"]echarts-for-react['"]/.test(src),
        `${f} imports echarts-for-react's full build; use echarts-for-react/lib/core`,
      ).toBe(false)
    }
  })

  // GSAP was 150kB of animation engine, with ScrollTrigger, Flip and
  // TextPlugin all registered and none of them used, imported by ten pages to
  // fade elements up by 24 pixels. A CSS keyframe does that. If a real
  // timeline is ever needed, import it in that one component — not globally.
  it('has no GSAP left', () => {
    expect(staticImporters('gsap')).toEqual([])
  })
})

describe('routes', () => {
  const router = TEXT.get('router.jsx')

  // One page per chunk. Without this the Admin console, the analytics charts
  // and the agent editor all download before the dashboard can render.
  it('lazy-loads every page except the two a signed-out visitor sees', () => {
    const eager = [...router.matchAll(/^\s*import\s+(\w+)\s+from\s+['"]@\/pages\/([^'"]+)['"]/gm)]
      .map((m) => m[2])
    // Login and AuthCallback stay eager on purpose: making the sign-in screen
    // wait for a second round trip is the wrong place to save a few kilobytes.
    expect(eager.sort()).toEqual(['AuthCallback', 'Login'])
  })

  it('wraps lazy pages in a Suspense boundary', () => {
    expect(router).toMatch(/<Suspense\s+fallback=/)
  })
})

describe('the query cache is not thrown away on every auth event', () => {
  const app = TEXT.get('App.jsx')

  // An unfiltered invalidateQueries() in the onAuthStateChange handler marked
  // the whole cache stale moments after it filled, so every query on a cold
  // load ran twice — about a dozen duplicate requests on the dashboard. Worse,
  // supabase re-emits SIGNED_IN and TOKEN_REFRESHED on its own schedule, so
  // the entire app silently refetched roughly hourly and whenever a
  // backgrounded tab came back: exactly what refetchOnWindowFocus:false was
  // set to prevent.
  it('never calls invalidateQueries with no filter', () => {
    expect(app).not.toMatch(/invalidateQueries\(\s*\)/)
  })

  it('still clears the cache when the signed-in person changes', () => {
    expect(app).toMatch(/queryClient\.clear\(\)/)
  })

  // The profiles row was fetched twice on every cold start: once by the auth
  // store, once by useProfile(), neither aware of the other. The store's copy
  // now seeds react-query's.
  it('seeds the profile query from the store load', () => {
    expect(app).toMatch(/setQueryData\(\s*profileKeys\.profile/)
  })

  // Awaiting it put one round trip in front of everything else in the handler.
  it('does not await the profile inside the auth handler', () => {
    expect(app).not.toMatch(/await\s+loadProfile\(/)
  })
})

describe('staggerDelay', () => {
  it('steps evenly at first', () => {
    expect(staggerDelay(0)).toBe(0)
    expect(staggerDelay(1)).toBe(STAGGER_STEP_MS)
    expect(staggerDelay(3)).toBe(3 * STAGGER_STEP_MS)
  })

  it('caps, so the bottom of a long list is not the last thing to appear', () => {
    expect(staggerDelay(10)).toBe(MAX_STAGGER_MS)
    expect(staggerDelay(60)).toBe(MAX_STAGGER_MS)
    expect(staggerDelay(6000)).toBe(MAX_STAGGER_MS)
  })

  it('never goes backwards', () => {
    for (let i = 1; i < 50; i++) {
      expect(staggerDelay(i)).toBeGreaterThanOrEqual(staggerDelay(i - 1))
    }
  })
})
