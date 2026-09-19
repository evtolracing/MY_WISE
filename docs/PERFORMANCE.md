# Performance

Why the app is as fast as it is, and what will make it slow again.

Everything here was measured with `npx vite build` in `mywise/`, and the
per-chunk contents were read off the emitted sourcemaps rather than guessed.

---

## Where it started

One JavaScript file, 2,310 kB, plus the libraries beside it:

```
index                  2,310.68 kB │ gzip: 729.93 kB
react-three-fiber        811.71 kB │ gzip: 218.15 kB
mui                      391.57 kB │ gzip: 119.43 kB
charts (recharts)        374.98 kB │ gzip: 103.64 kB
vendor                   206.19 kB │ gzip:  67.23 kB
```

Every one of those was fetched before anything appeared on screen — the 3D
particle field because it rendered unconditionally, the charts because the
dashboard imported them at the top of the file, and the Admin console, the
agent editor and everything else because it was all one bundle.

**≈4,193 kB raw, ≈1,242 kB gzipped, before first paint.**

On a laptop that is a pause. On a phone it is several seconds of download and
then several more of parsing, because parsing JavaScript is where a mobile CPU
actually struggles. This is the "slow, or doesn't load properly" that started
the audit.

## Where it is now

```
entry                    575.70 kB │ gzip: 171.77 kB
mui                      391.57 kB │ gzip: 119.43 kB
vendor                   206.19 kB │ gzip:  67.23 kB
radix                     69.28 kB │ gzip:  24.20 kB
query                     40.80 kB │ gzip:  12.13 kB
```

**≈1,284 kB raw, ≈395 kB gzipped, before first paint — 69% less.**

Everything else now arrives only when something asks for it: each page as it is
opened, the charts after the dashboard has painted, echarts on the analytics
page, three.js only on a machine that should be running it.

## The six changes

### 1. One chunk per page

`router.jsx` loads all sixteen pages through `lazy()`. Login and AuthCallback
stay static on purpose — making the sign-in screen wait for a second round trip
is the wrong place to save a few kilobytes.

### 2. three.js is a decision, not an import

811 kB — a fifth of everything the app downloaded — for a particle field behind
the interface and a spinning orb on the dashboard. Marking it `lazy()` was not
enough, because the component still rendered unconditionally and so the chunk
was still fetched on every load.

`lib/capability.js` decides first: no on a small screen, no on a slow or metered
connection, no on a low-core device, no for anyone who has asked for reduced
motion. Every probe fails closed, so an unknown environment gets the cheap
version. The dashboard draws CSS bars instead of the 3D orb.

On a phone this removes 811 kB (218 kB gzipped) outright.

### 3. The dashboard's chart loads after the dashboard

recharts and its d3 and lodash dependencies are 375 kB, and the chart they draw
is below the fold of the route people land on. It now lives in
`components/dashboard/ActivityChart.jsx`, imported lazily into a reserved 200px
box so nothing jumps when it arrives.

### 4. echarts, assembled by hand

`import ReactECharts from 'echarts-for-react'` pulls the whole library: every
chart type, every coordinate system, both renderers. 1,062 kB to draw two
charts. `components/analytics/EChartsWidgets.jsx` now imports `echarts/core` and
registers the five pieces it uses, which halves it to 527 kB.

**If you add a chart, register it.** An option that references something
unregistered makes echarts warn in the console and draw nothing, rather than
failing loudly — so check new charts in a browser, not just in a build.

### 5. GSAP is gone

`lib/gsap.js` imported gsap plus ScrollTrigger, Flip and TextPlugin, registered
all three, and exported six hooks. Reading the fourteen call sites across ten
pages showed every single one was the same shape:

```js
gsap.fromTo(el, { opacity: 0, y: 24 }, { opacity: 1, y: 0, ... })
```

An element starts slightly low and transparent and arrives. Nothing was
scroll-triggered, nothing was FLIPped, nothing typed. `useMountAnimation`,
`useCountAnimation`, `useTypewriter`, `useScrollReveal` and `flipAnimate` had no
callers at all.

150 kB (58 kB gzipped) in its own chunk, loaded by the dashboard, to fade things
in by 24 pixels. Replaced by `lib/entrance.js` and one CSS keyframe in
`theme/index.js`: no JavaScript animation at runtime, it runs on the compositor
rather than in a rAF loop, and it honours `prefers-reduced-motion`, which GSAP
never did here.

### 6. Fonts do not block the first paint

A plain `<link rel="stylesheet">` to Google Fonts stops the browser painting
**anything** until it resolves. `index.html` loads it with the `media="print"` /
`onload` trick and keeps a `<noscript>` copy.

---

## The data layer

Bundle size is what makes the app slow to start. These were making it slow to
*use*, which is the part that reads as "it didn't load properly".

### Every query ran twice on every cold load

`App.jsx` called an unfiltered `queryClient.invalidateQueries()` inside the
`onAuthStateChange` handler. Queries are gated on `enabled: !!user` and
`setSession()` satisfies that synchronously, so they were all already in flight
when the handler marked the entire cache stale and ran them again — around a
dozen duplicate requests on the dashboard alone.

Worse, supabase re-emits `SIGNED_IN` and `TOKEN_REFRESHED` on its own schedule:
roughly hourly, and whenever a backgrounded tab comes back. So the whole app
silently refetched at random, which is exactly what `refetchOnWindowFocus: false`
was set to prevent.

The cache is now tied to *whose* data it holds. Nothing is discarded while the
same person stays signed in; it is cleared when the signed-in person changes.
Encoded in `bundleBudget.test.js` so it cannot come back.

### The profile was fetched twice, by two systems

The auth store loaded it into zustand; `useProfile()` loaded the same row into
react-query under `['profile']`. Neither knew about the other, and
`PlansWelcomeGate` wraps the whole shell so both fired on every load.
`loadProfile()` now returns the row and `App.jsx` seeds the query cache with it.

### Awaiting the profile delayed everything behind it

`await loadProfile(...)` held the auth handler open for a full round trip before
anything else in it could run. It is no longer awaited.

### Three unbounded queries

- **`useHabits`** selected every `habit_log` a person had ever written — about
  3,650 rows for ten habits kept a year — to answer "was this done today" and
  draw a 21-day strip. Now scoped to 30 days.
- **`useMemory`** selected every memory with no limit, filtered expired ones in
  JavaScript after downloading them, and polled every 5 minutes. Now filtered in
  the database, capped at 500, polled every 15.
- **`ConversationSidebar`** had no `enabled: !!user`, so it fired before the
  session existed, came back empty, and was fetched again.

---

## Known, not yet done

Honest list, roughly in order of what would pay off next.

- **`useChat` bypasses react-query.** Messages load into `useState` from an
  effect, so switching back to a conversation re-fetches it and shows a spinner
  every time. `db.messages.list()` has no limit either, so a long thread loads
  in full.
- **`/shared/:token` renders a blank spinner** for the whole page while one RPC
  resolves, and caches nothing, so going back re-fetches.
- **The analytics heatmap** downloads 364 days of `habit_logs` rows to count
  them client-side. It should be a server-side aggregate; `fetchWeeklyStats`
  already shows the pattern with `{ count: 'exact', head: true }`.
- **The dashboard fetches `tasks` and `events` twice each** — `useTasks()`
  overlaps `useUpcomingEvents()`'s task query, and `useTodayEvents()` overlaps
  its events query. Four requests where two would do. They run in parallel, so
  this costs bytes rather than latency.
- **framer-motion is 394 kB of source in the entry chunk**, used by 28 files.
  `LazyMotion` with the `domAnimation` feature set would roughly halve it, but
  it means changing `motion.div` to `m.div` in all 28.
- **`@supabase/realtime-js` and its phoenix dependency** are in the entry chunk
  and nothing in the app opens a `.channel()`. supabase-js imports them
  unconditionally, so removing them is not a one-line change.
- **No service worker**, so a repeat visit re-downloads everything the HTTP
  cache has dropped.
- **Admin tables do not reflow on phones.**

---

## Rules, and the test that enforces them

`mywise/src/lib/__tests__/bundleBudget.test.js` reads the source and fails if
any of this is undone. It exists because a static `import` added to the wrong
file does not fail a build, does not fail a test, and does not look wrong in
review — it just quietly puts another half-megabyte in front of the first paint,
and someone finds out months later on a phone.

1. `three` / `@react-three/*` are imported only inside `components/three/`, and
   those components are reached only through `lazy()`.
2. `recharts` is imported only by `ActivityChart.jsx`, which is reached only
   through `lazy()`.
3. echarts is imported through `echarts/core`, never the `echarts` or
   `echarts-for-react` barrel.
4. Nothing imports `gsap`.
5. Every page in `router.jsx` is lazy except Login and AuthCallback.
6. `App.jsx` never calls `invalidateQueries()` with no filter, still clears the
   cache when the person changes, and does not await the profile.

### Re-measuring

```bash
cd mywise
npx vite build                 # sourcemap: true is already set
```

To find out what is actually inside a chunk, read its `.map` — the minified
output does not keep `node_modules` paths, so grepping it tells you nothing.
Sum `sourcesContent` lengths grouped by package; that is how every number above
was arrived at.
