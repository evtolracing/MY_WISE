# Spiritual Journey & the Knowledge Base

Two features, and the second is what makes the first trustworthy.

## The problem this solves

Ask a language model for a verse and it will produce something verse-shaped
with complete confidence. Often it is right. Sometimes a word drifts, the
reference is off by a chapter, or the whole thing is a fluent invention.

For most subjects that is an annoyance. Here it is not. Someone may write it
down, memorise it, build a week around it, or repeat it to a person in grief.

So the rule the whole design enforces is:

> **Scripture is quoted from a stored passage, never recalled.**

Nothing about that is achieved by asking the model nicely. It is achieved by
never giving it the opportunity: it has a tool, the tool returns exact text
with its reference, and the instruction to quote only from that text is
returned *with the passages* — in the tool result the model is reading at the
moment it decides what to write, not thousands of tokens earlier in a system
prompt.

When nothing matches, the tool says so and tells the model to say so too.
"I could not find that in your library" is the correct answer.

## Knowledge Base (Memory → Knowledge Base)

Import a translation, a book of prayers, a teacher's writings — anything you
want WISE to answer from.

**Verse-numbered text is detected automatically.** Lines like
`John 3:16 For God so loved…` are parsed, and each passage keeps its own
reference. `1 John`, `Song of Solomon`, `II Timothy`, `Psalm 23:1-3` and bare
continuation lines (`3:17 …`) all work.

Three rules in the chunker exist purely to protect citations:

- **A chunk never spans two chapters or two books.** A passage running John
  3:30 to 4:2 has no honest reference, so it is never created.
- **A book name must end in a capitalised word.** Without this,
  `Meeting at 3:30 with the elders` parses as book "Meeting at", chapter 3,
  verse 30 — a stray line in a file becoming a citation indistinguishable from
  a real one. (A test caught this.)
- **Prose is cited by part, never by an invented verse number.**

Search is **hybrid**: semantic (pgvector) and word search (Postgres FTS),
merged by reciprocal rank fusion. Word search catches the exact phrase someone
half-remembers, which embeddings are bad at; semantic search finds Matthew 18
from "forgiving someone who keeps hurting me", which words cannot.

### Embeddings are optional

Anthropic has no embeddings endpoint, so semantic search uses OpenAI's
`text-embedding-3-small` — about **two cents to index a whole Bible**.

```bash
supabase secrets set OPENAI_API_KEY=sk-...
```

Without it, everything still works on word search. The panel says which mode
each source is in rather than pretending. An import that fails halfway through
embedding keeps what it indexed and says how far it got.

### Limits

| Plan | Texts |
|---|---|
| Free | 1 |
| Plus | 5 |
| Pro | 20 |
| Pro Unlimited | 50 |

### Uploading files

Drag files onto the Knowledge Base panel, several at once. Accepted: `.txt`,
`.md`, `.csv`, `.tsv`, `.json`/`.jsonl`, `.html`, `.xml`, `.docx`, `.epub`,
`.pdf`.

**A CSV or JSON Bible gives the best citations.** When the columns name book,
chapter, verse and text, each row becomes a line the verse parser already
reads, so every passage carries an exact reference. Everything else is prose,
and prose has no verse numbers to find.

| Format | How it is read |
|---|---|
| txt, md | As they are |
| csv, tsv | Verse columns if present, otherwise a paragraph per row |
| json, jsonl | Verse objects found wherever they are nested; otherwise text fields |
| html, xml | Text between the tags, paragraph breaks kept |
| docx | Paragraphs, with footnotes and endnotes appended |
| epub | Chapters in **spine order** — not filename order, or chapter 10 lands between 1 and 2 |
| pdf | Page text, with page numbers and running heads removed |

A scanned PDF is detected and refused with instructions rather than imported as
four passages of page numbers — a source that imports "successfully" and then
answers nothing reads as the search being broken.

### Linking to a page or a Drive file

Paste a URL instead of uploading. The page is fetched, stored in the same
bucket an upload goes to, and run through the same pipeline — so from the
worker's point of view there is no such thing as a linked source, only a source
whose file arrived over HTTP. Rebuild and download work on it identically.

**One page per link.** Links on the page are not followed. The page is read as
it is today; a refresh button on the source fetches it again when you want it
checked.

**Google files must be link-shared** — Share → "anyone with the link". The
`/edit` URL serves an application rather than a document, so each type is
fetched from its export endpoint instead:

| Link | Fetched as |
|---|---|
| Google Doc | plain text |
| Google Sheet | **CSV** — so book/chapter/verse columns keep their references |
| Google Slides | the text of the slides |
| Drive file | downloaded and read by its type |
| Drive **folder** | refused, with an explanation — a folder needs Drive API access, not a share link |

A file that is not shared answers 200 with a sign-in page. That is detected, so
the library never ends up holding a source called "Sign in – Google Accounts"
that answers questions about cookies.

### Refresh only pays when something changed

Every fetch stores a SHA-256 of the bytes. A refresh compares it, and when the
page has not moved it updates `fetched_at` and stops — no re-chunking, no
re-embedding. Checking a page weekly costs one request, not a bill.

When it *has* changed, the old chunks are deleted before the new ones land.
Leaving them would mix two versions of the page in one source and answer with
both.

### Fetching safely

This is the part of the feature worth reading the code for. The worker fetches
URLs a person typed, in a process holding the service-role key — a textbook
server-side request forgery if written casually. Paste
`http://169.254.169.254/` and a careless fetcher reads the host's cloud
credentials and stores them as a searchable "passage".

- **Allow-list, not deny-list**: only `http`/`https`, only ports 80 and 443.
- Private ranges, loopback, link-local, carrier-grade NAT, `.local`,
  `.internal`, and the cloud metadata hostnames are all refused — including
  `::ffff:169.254.169.254`, the IPv4-mapped form that slips past a naive check.
- **Redirects are followed by hand and re-checked every hop.** A permitted host
  answering `302 → http://10.0.0.1/` is exactly how a check that runs once gets
  beaten.
- Credentials embedded in a URL are refused rather than stored on a source row.
- 25MB cap read from the stream, not trusted from `Content-Length`; 25-second
  timeout; four redirects.

`url.test.js` asserts each of these as a negative, because a guard nobody can
exercise is a guard nobody can trust.

### What a page loses on the way in

Navigation, headers, footers, asides, cookie banners and subscribe boxes are
stripped before indexing — left in, a site's menu becomes a retrievable passage
that comes back for half the questions asked of it. Where a page marks up a
`<main>` or `<article>` and it is substantial, only that is kept; where the
marked-up region looks like a teaser, the whole page is kept instead, because
silently losing content is the worse failure.

Pages built entirely by JavaScript, and anything behind a paywall or login,
cannot be read. The error says so and suggests saving it as a PDF.

### Why the import is a background job

The old importer did everything in one edge-function call and wrote embeddings
**one chunk at a time**. A Bible is roughly 4,900 chunks, so that alone was two
to four minutes of round-trip latency before a single embedding was computed.
It could not have finished, and when it died it left a source in the library
that was a third indexed.

Now:

- The file goes to **Supabase Storage** through a signed URL, so it never
  travels as a JSON string and the plan's size limit is enforced before a byte
  is sent.
- A **job row** records progress. The worker claims it, works for 45 seconds,
  saves where it got to, and hands off to a fresh invocation.
- Embeddings are written with **one statement per batch** (`set_chunk_embeddings`),
  turning ~4,900 round trips into ~51.

Nothing depends on any single call finishing. "Where we got to" is a fact in the
database — which chunks still have no embedding — not a variable in memory, so
a killed worker resumes exactly where it stopped. Re-running a slice is harmless
by construction: chunks upsert on `(source_id, ordinal)` and embedding only ever
fills nulls, which is what makes stealing a stale claim safe rather than a way
to pay for the same embeddings twice.

If a hand-off is ever lost, the browser notices a job whose claim has gone stale
and nudges it once. `claim_import_job` uses `FOR UPDATE SKIP LOCKED`, so two
nudges cannot produce two workers.

### File size by plan

| Plan | Largest file |
|---|---|
| Free | 8 MB |
| Plus | 20 MB |
| Pro | 50 MB |
| Pro Unlimited | 100 MB |

Free fits a whole public-domain Bible (~4.5 MB), which is asserted in the test
suite rather than left to drift — a free tier that cannot load the one text the
feature exists for is pointless rather than limited.

### The original file is kept

So a text can be **rebuilt** from it when the chunker improves or the embedding
model changes, without asking anyone to find their Bible again. The rebuild
button deletes the old chunks first: leaving them would mix two chunkings of the
same text in one source, and a search would return the same passage twice, cut
in two different places.

There is also a download button. The bucket is private and the URL is signed for
sixty seconds — a text someone uploaded is theirs, not the internet's.

### Cancelling

Stopping an import **deletes the half-built source**. A third of a book left in
the library is a trap: it looks like a text you own and answers with a third of
itself. The job row survives (`ON DELETE SET NULL`, not cascade) so there is
still a record of what happened.

### Copyright

You import your own texts; nothing is bundled. KJV, ASV, WEB, Douay-Rheims and
Young's Literal are public domain. Most modern translations are not — importing
one for your own private use is your call, and each source records a licence
note so the question is at least asked.

## Spiritual Journey (beside Journal and Habits)

A **path** is a named multi-day journey — "Learning to forgive, 21 days" — made
of ordered steps, each with a reading, a reflection prompt and an optional
practice. A **mission** is one concrete thing, no day structure.

Ask WISE in chat and it searches your knowledge base first, then builds the
readings from what it found. It reports how many days actually carry scripture,
so it can be honest rather than implying every day does.

**A step stores the passage text, not just a link to it.** Delete a source
mid-journey and day 14's reading is still there. That is deliberate: a path
whose scripture silently vanishes two weeks in is a bad failure, and the test
suite asserts it cannot happen.

### It shows up on the calendar

Path steps, missions, the reading plan, passages due for review, the rhythm and
the daily prayer list all appear on the Calendar alongside events and tasks —
derived at read time, never copied. See `docs/CALENDAR.md`.

### The page is deliberately quiet

No streak counters, no red overdue badges, no "you missed 3 days". Tasks
benefit from urgency; a spiritual practice does not, and a guilt meter is the
fastest way to make someone stop opening the page. Progress is shown because
people like to see it. A missed day is just a day that has not happened yet.

Completing a step moves to the **earliest outstanding day**, not day + 1 —
someone who skipped ahead is not marched backwards, and a missed day is not
silently dropped.

## The daily practice

Eight tabs, Today first. Everything below writes one row to the same rhythm log,
which is what the calendar draws — so a sit, a prayer and a memorisation review
all count as showing up, and no feature has a private idea of progress.

### Today

The one screen someone opens at 6am: the day's passage, the current path step,
whatever is due for review, and the prayer list. Everything else is a tab you
go looking for.

### Daily bread

One passage a day, **chosen once and stored**. Refreshing does not reroll it —
a verse that changes while you are still sitting with it is not a daily reading,
it is a slot machine. Highlights are preferred over the general pool, and
nothing served in the last 90 days comes round again until the pool is
exhausted.

The date is clamped to a day either side of the server's, wide enough for UTC+13
(genuinely on tomorrow) and UTC-11, narrow enough that nobody can seed rows
across the calendar and skew the rotation.

### Highlights and collections

Highlight from anywhere a passage is shown. The text is **copied, not linked** —
delete the source and your highlight is still there, because you kept it for a
reason. Collections are ordered, named groups; a passage can sit in several.

### Memorisation

SM-2 spaced repetition. You are shown the **reference first** and asked to
recall the text, then you check — showing the text and asking "did you know
that?" tests recognition, and recognition feels like knowing right up until you
need to say the words. Grades are Again / Hard / Good / Easy, with intervals
capped at two years and an ease factor that cannot fall through the floor.

The review queue is **frozen when the session opens**. Grading a card removes it
from the due list, and without freezing, every remaining card shifts under the
cursor.

### Read-through plans

A source, a number of days, optionally one book. The passages are divided as
evenly as possible, longer days first.

The days are stored as ordinal ranges **and the book**, because in a harmony or
a lectionary one book's ordinals are sparse — ranges alone would serve passages
the plan excluded and drop ones it promised. `read_through_passages()` applies
both, so the plan and the reading can never disagree.

### Prayer list

Requests with a subject, an optional detail, a category and an answered date.
Marking one prayed counts **once per day** however many times you tap; a number
that counts taps is not worth showing back to someone.

### Rhythm

When you mean to show up, which days, and what the reminder should carry. Below
it, a calendar of the days you did.

**There is no streak.** No flame, no consecutive count, no "you broke it". That
pattern works on people, which is the problem: a practice kept because a counter
would otherwise reset is not the practice someone wanted, and the day the streak
dies is very often the last day they open the app. Days you showed up are
marked; days you did not are simply not marked.

### Stillness

A timer with a bell, wall-clock anchored so a throttled background tab still
rings on time. A sit **survives a tab switch or a reload**: eighteen minutes
into twenty, tapping another tab used to lose the whole thing. If the component
comes back after the planned length has already passed, the sit is recorded at
its planned length rather than resumed showing three hours.

Under fifteen seconds is a mis-tap, not a session, and is not recorded.

### Lectio divina

Four movements — read, reflect, respond, rest — one at a time, over a passage
that stays on screen throughout. Showing all four boxes at once would make it a
form, and people fill forms in as fast as they can. Every movement is skippable.

### Sharing a path

`share_path()` mints a URL-safe token; `/shared/:token` renders the path for
someone with no account. **The token is the credential**, so `get_shared_path`
is the one function here deliberately executable by PUBLIC — and it returns the
steps only: never your notes, never your journal links. Revoking is immediate.

Views are **sampled**, one read in ten counting as ten. A public endpoint that
writes a row per read serialises concurrent visitors on one row and fills the
table with dead tuples; the number on screen is an estimate, and says so.

### The reading experience

Scripture is set in a serif face at a 62-character measure with generous
leading, in three sizes (compact, normal, reading). Everything else in the app
stays sans-serif. The distinction is the point: a passage should not look like
a UI label.

## Security notes worth keeping

Every function here is `SECURITY DEFINER`, which bypasses RLS — so each one
carries its own guards, and `20260918090000_practice_hardening.sql` exists
because the first pass got them wrong in a way worth remembering:

- **`owner <> auth.uid()` is not a guard.** For a signed-out caller `auth.uid()`
  is NULL, `owner <> NULL` is NULL, the `IF` does not fire, and execution falls
  through to the mutation. Use `IS DISTINCT FROM`, plus an explicit
  `IF uid IS NULL THEN RAISE` at the top.
- **Postgres grants EXECUTE to PUBLIC by default.** Granting to `authenticated`
  without revoking from PUBLIC is decoration; the function is reachable with the
  anon key that ships in the browser bundle. Every new function needs the
  REVOKE.
- **`SECURITY DEFINER` means you write the account filter yourself.** The daily
  bread highlight branch joined to chunks without one and would have served
  another account's text.

`test-practice-hardening.sql` asserts all three as negatives — that a signed-out
caller cannot increment a prayer count, cannot rewrite a review schedule, and
cannot be handed a share token.

## What WISE is told

Beyond the quoting rule, the system prompt says three things worth knowing
about:

- **Listen before planning.** A 21-day path is a real commitment and proposing
  one the moment someone opens up reads as deflection.
- **Their tradition is theirs.** Answer from what they imported and what they
  said, not from what the model thinks correct doctrine is.
- **Some things are not ours to carry.** In real crisis — despair, self-harm, a
  loss someone cannot bear — stay present, do not reach for a verse as a way to
  close the subject, and encourage them towards someone who can actually be
  there. A path is not a substitute for a pastor, a friend, or a professional.

## Verifying

```bash
./scripts/verify-migrations.sh    # 30 migrations + 563 SQL assertions
npx vitest run                    # 429 JS tests
node scripts/check-imports.mjs    # every @/ import resolves
```

`knowledge.test.js` covers citation integrity: reference parsing against real
verse formats, chunks never spanning chapters, prose never getting an invented
verse number, and the exact wording that tells the model to admit it found
nothing.

`parse.test.js` covers the file readers, and the assertions are mostly about
silent damage: a CSV split naively loses every verse after a comma, a PDF that
does not rejoin `right-\neousness` indexes a word nobody will ever search for,
and an EPUB read in filename order puts chapter 10 between 1 and 2.

`url.test.js` covers the fetch guard — every case in it is a way the fetcher
could have been turned into a server-side request forgery.

`test-knowledge-files.sql` covers the job machinery — two workers never holding
one job, a killed worker's claim being takeable, a finished job always settling
its source so an indexed text cannot end up unsearchable with no error anywhere.

`test-practice.sql` covers the arithmetic that fails silently: a daily passage
that changes on refresh, a read-through that skips a paragraph, a review queue
that traps a card in daily purgatory. None of them raise an error; all of them
make the feature quietly useless.

`test-journey.sql` covers the rest: that one account can never search another's
library, that a source mid-import does not answer, that a path keeps its
readings after its source is deleted, and that only the owner can advance a
path.
