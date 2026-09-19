# The Calendar

## What it answers

The calendar used to show events, tasks and goals. Everything else the app asks
of you — habits, the day's step on a path, missions, reminders, passages due for
review, a reading plan, the daily rhythm, the prayer list — lived on its own
page and nowhere else.

So it answered *"what is scheduled"* rather than *"what does today ask of me"*.
Those are different questions, and the second one is why people open a calendar
in the morning. It now answers both.

## Derived, never copied

Nothing is written into the `events` table. A habit that appears on a Tuesday is
not a row anywhere — it is the habit, plus the Tuesday, worked out at read time
by `calendar_feed()`.

The alternative would have been to materialise occurrences into `events`, and it
is worth being clear about why that was rejected: a copy has to be kept in step
for ever. Rename the habit and the calendar disagrees. Delete it and a ghost
remains. Change its days and last month's copies are wrong, and nothing tells
you. Derivation means there is exactly one copy of the truth.

## What appears

| Layer | Where it comes from | Timed? |
|---|---|---|
| ⚡ Habits | `habits`, expanded by `frequency` | all-day |
| 🕊 Path | `path_steps`, day 1 on the day the path started | all-day |
| 📖 Reading plan | `read_through_days`, same arithmetic | all-day |
| 🔁 Review | `memory_cards`, **counted per day** | all-day |
| 🙏 Prayer list | `prayer_requests` marked daily, counted | all-day |
| ✦ Missions | `spiritual_missions.due_at` | all-day |
| 🔔 Reminders | `reminders.remind_at` | **has an hour** |
| 🕯 Rhythm | `rhythm_settings`, on the days chosen | **has an hour** |

Only reminders and the rhythm carry a time, because those are the only two a
person actually set an hour for. Inventing 9am for a habit would make a day look
booked when it is merely full of intentions.

## Three decisions worth knowing

**A habit with no days chosen is not given days.** "Three times a week" is
offered on every day and marked `flexible`, which the UI draws with a dotted
edge and the words *"any day this week — no particular days were chosen"*.
Pinning it to Monday, Wednesday and Friday would be the app inventing a
commitment and then showing you failing it.

**Reviews and the prayer list are counted, not listed.** Forty due cards would
bury a day under forty identical pills, and the dentist appointment underneath
them. One entry saying `12 passages to review` is the thing you need to see.

**Overdue reviews roll onto today.** That is how the review queue itself
behaves, and showing them on the days they were originally due would paint a
fortnight of red behind someone who simply had a busy week. The prayer list is
never drawn backwards at all, for the same reason: it is a present intention,
not a ledger of failure.

## Turning it down

Nine entries on a Tuesday before a single appointment is worse than never having
shown the habits. So `CalendarLayers` (the tune icon in the header) toggles each
layer, remembers the choice, and shows **how many** entries each layer is
contributing to the month on screen — so you can see that habits are what is
crowding it before deciding to hide them.

Saved settings are *merged* over the defaults rather than replacing them, so a
layer added in a later version is on by default instead of silently missing for
everyone who ever touched the setting.

## One call, not eight

`calendar_feed(from_date, to_date)` returns the lot in a single round trip.
Navigating a calendar is the one thing people do repeatedly and impatiently;
seven extra queries per month change would be felt.

The range is clamped to 400 days. A daily habit over ten years is 3,650 rows per
habit, and without a cap a mistyped range asks the database to expand a decade.

## A bug this uncovered

`EventDetail` decided what something was with `!isTask && !isGoal` — fine while
those were the only derived kinds. A habit would have fallen through to that
branch and been offered **Edit** and **Delete**, and the delete runs against the
`events` table: it would have deleted nothing while telling the person it had
worked. Derived items now identify themselves (`_feed`), show which page owns
them, and offer *Open* instead of editing controls.

## Verifying

```bash
./scripts/verify-migrations.sh    # includes the calendar-feed suite
npx vitest run                    # includes calendarFeed.test.js
```

`test-calendar-feed.sql` is mostly about dates computed wrongly, recurrences
expanded wrongly, and somebody else's day appearing in yours. None of those
raise an error — they just put a thing on a day it does not belong on, and
people plan around a calendar that is quietly wrong.
