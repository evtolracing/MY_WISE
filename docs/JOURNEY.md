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

### The page is deliberately quiet

No streak counters, no red overdue badges, no "you missed 3 days". Tasks
benefit from urgency; a spiritual practice does not, and a guilt meter is the
fastest way to make someone stop opening the page. Progress is shown because
people like to see it. A missed day is just a day that has not happened yet.

Completing a step moves to the **earliest outstanding day**, not day + 1 —
someone who skipped ahead is not marched backwards, and a missed day is not
silently dropped.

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
./scripts/verify-migrations.sh    # 26 migrations + 334 SQL assertions
npx vitest run                    # 346 JS tests
```

`knowledge.test.js` covers citation integrity: reference parsing against real
verse formats, chunks never spanning chapters, prose never getting an invented
verse number, and the exact wording that tells the model to admit it found
nothing.

`test-journey.sql` covers the rest: that one account can never search another's
library, that a source mid-import does not answer, that a path keeps its
readings after its source is deleted, and that only the owner can advance a
path.
