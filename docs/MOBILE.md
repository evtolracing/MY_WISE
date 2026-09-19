# The phone

Most of this is read on a phone. Until it is wrapped as a real app, that means
a web app that has to stop behaving like a web page.

## The five invisible fixes

Four of these are only noticed when they are missing, which is why they are
written down.

**`dvh`, not `vh`.** On mobile Safari `vh` is the height *without* the address
bar, so a `100vh` shell is permanently taller than the screen and its bottom row
sits under the browser chrome where nothing can reach it. The shell uses
`100dvh` with a `vh` fallback.

**16px inputs.** Below 16px, iOS Safari zooms the page in when a field is
focused and does **not** zoom back out — the person is left in a magnified app
with no obvious way back. One rule in the theme (`MuiInputBase`, phones only)
fixes it. Pinch-zoom is deliberately *not* disabled: that is an accessibility
feature, and removing it to tidy a layout is not a trade worth making.

**`viewport-fit=cover` plus `env(safe-area-inset-*)`.** Without the meta, the
insets all return zero and iOS letterboxes the app inside the safe area so it
never reaches the edges of the screen. With it, the app paints edge to edge and
the header, the tab bar and the page gutters each hold their own clearance from
the notch and the home indicator. The insets are exposed as `--safe-top`,
`--safe-bottom`, `--safe-left`, `--safe-right` so components do not each repeat
the `env()` incantation.

**`overscroll-behavior`.** `none` on the body and `contain` on the scrolling
pane, so scrolling a list to its end does not rubber-band the whole app and
reveal the page background behind it.

**44px touch targets.** Apple's minimum, roughly a fingertip. Applied to icon
buttons, tabs, menu items and list rows on phones only, so a dense desktop
toolbar is not blown apart.

## Navigation

A bottom tab bar, not a hamburger. A drawer behind a hamburger puts every single
navigation in the top-left corner — the furthest point on a phone from where a
thumb rests, and two taps every time.

Four destinations and **More**: Chat, Home, Calendar, Journey. Four rather than
five because a fifth competing for the same row makes every label too narrow to
read.

Tasks and Goals are deliberately *not* on the bar. They are where you go once
you have decided to work; the four that are there are the ones people open
without deciding anything.

`src/lib/navigation.js` is the single list. The More sheet is derived **by
subtraction** — add a page and it appears there without anyone remembering to
put it there. `navConsistency.test.js` reads the sidebar's source and fails if
the two lists disagree, because a page in the sidebar and not in `navigation.js`
is unreachable for most of the people using the app, and nothing errors.

## The calendar is a list on a phone

A month grid is seven columns. On 390px that is about 50 pixels a day — enough
for a number and two coloured slivers. It was tight with events alone; now that
habits, path steps, readings and reviews are on the calendar it would show a day
as unreadable stripes with the rest behind "+4 more".

So phones get `AgendaList`: day after day, each entry at a size you can read and
a height you can hit. The month grid is not worse — it is the right shape for a
screen with room for it, and it stays on tablet and desktop.

Two details that matter more than they look: **empty days are skipped** (a month
has twenty-odd days with something on them, and scrolling past ten blank cards
to reach Thursday is how people stop using a screen), and the view **lands on
today** rather than the 1st.

## Installable

`manifest.webmanifest` with `display: standalone`, icons at 192/512 plus a
maskable variant, and an opaque square `apple-touch-icon.png` — iOS ignores the
manifest for the home-screen icon and puts a black box behind a transparent one.

`apple-mobile-web-app-status-bar-style` is `black-translucent`, which is what
lets the app paint behind the status bar; the safe-area handling above is what
makes that survivable. The theme colour is updated by the same inline script
that sets the palette before first paint, so the status bar matches light and
dark instead of sitting in a white band.

Three app shortcuts are declared — Ask WISE, Today, Journey — which long-pressing
the home-screen icon exposes.

This is also most of the work a real wrapper needs later: a wrapper wants a
manifest, icons, safe areas and a layout that does not assume a mouse.

## Layering

The tab bar is **z-index 900**, and that number matters more than it looks.

It shipped at 1200. The bottom sheet (vaul) renders at 1000/1001, so the bar
was drawn **on top of every open sheet** — covering the Save button at the foot
of each edit form. No goal, task or event could be saved on a phone, and
nothing errored: the button was simply not reachable.

The order the app relies on:

| Layer | z-index |
|---|---|
| Page content | — |
| Header | 100 |
| **Bottom tab bar** | **900** |
| Bottom sheet + backdrop | 1000 / 1001 |
| MUI drawer | 1200 |
| MUI dialog / popover | 1300 |
| Snackbar | 1400 |

`zLayers.test.js` reads the source and fails if the bar ever rises above any of
them. It is a source test rather than a render test because the number *is* the
bug, and catching it by rendering would need the whole app up.

### Nothing else may float in that corner

The agent tracker sat fixed in the bottom-right at z-index 1200 — which on a
phone is exactly where the tab bar's last button is, so **More could not be
tapped**. It is now desktop-only.

Hidden rather than moved: the empty corner it wants does not exist on a phone.
But its job was ambient awareness, so that job moved rather than being dropped
— the More tab carries a dot when an agent is running, and the top of the More
sheet shows the same counts, from the same `summariseAgents()` both surfaces
read. A bubble saying "2 running" beside a menu saying "idle" is how people
stop trusting a status indicator altogether.

`zLayers.test.js` asserts the tracker stays hidden on phones and that the
counts remain reachable, because anything else pinned to a corner will land in
the same place.

## Forms in a sheet

Two things had to be true before an edit form worked on a phone:

**The sheet fits the screen.** It was `maxHeight: 96vh`, and `vh` on mobile
Safari excludes the address bar — so the sheet was taller than the screen
showing it and its last rows could not be scrolled to at all. Now `96dvh`.

**The actions are sticky.** A Save button at the end of a scroll is one people
do not find, and with the keyboard open there may be nowhere left to scroll it
into. GoalForm, TaskForm and EventForm pin their buttons to the bottom of the
sheet with a gradient behind them and `var(--safe-bottom)` of clearance.

## Gutters

The desktop's 32px of padding on each side spends 16% of a 390px screen on
nothing. `components/layout/Page.jsx` is the standard frame — 12px on a phone,
20 on a tablet, 32 on a desktop, with `max(12px, var(--safe-left))` so landscape
does not slide text under the notch — and `maxWidth` so long text does not
stretch to 2,000px on a monitor, which is the opposite problem and just as bad.

Pages can adopt it one at a time; the header, the Calendar toolbar and Journey
already use the same responsive gutters directly.

## Still to do

- The remaining pages have desktop padding until they adopt `Page`.
- Only three forms have sticky actions so far; any other form shown in a sheet
  wants the same treatment, and `zLayers.test.js` is where to add it to the
  list once it does.
- Admin's tables scroll horizontally on a phone rather than reflowing.
- No offline support. A service worker caching the shell and the knowledge base
  would let scripture and today's step open with no signal, and is the obvious
  next step if this stays a web app for long.
