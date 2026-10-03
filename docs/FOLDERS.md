# Two ways to file a task

Tasks now have two independent categories, and the whole design rests on
keeping them apart.

| | What it is | Ends? | Shared with |
|---|---|---|---|
| **Life area** | A permanent part of your life: Work, Health, Family | Never | Goals, habits, events, calendar colours, the Life Balance chart |
| **Folder** (`projects`) | One finite piece of work: "Kitchen remodel", "Q4 launch" | Yes — you archive it | Tasks only |

A task can have both, either, or neither. "Get three quotes" is *Family*, in
*Kitchen remodel*.

## What was wrong

Both halves of this were half-built.

**Life areas** existed as a table with six rows created at signup by a trigger,
a foreign key on tasks, goals, habits and events, and no screen anywhere to
rename, recolour, add or remove one. Anyone whose life did not divide into
Work / Health / Learning / Finance / Family / Social left the field blank. The
Tasks page never rendered a life-area filter at all, and `fetchTasks`
destructured `lifeAreaId` while the filter atom held `lifeArea` — so the one
filter the query did support had never once been applied.

**Tags** were addable on the form and shown on the row, and nothing anywhere
could filter by them.

**Folders** did not exist.

## The one decision worth arguing about

`tasks.project_id` is `ON DELETE SET NULL`, not `CASCADE`.

Deleting a folder must never delete the work inside it. A folder is a way of
looking at tasks; it is not the tasks. Someone who tidies up by removing an old
project and finds forty tasks gone with it has lost real data to a housekeeping
gesture, and there is no undo anywhere in this app. Emptying the folder leaves
the tasks loose in the list, which is recoverable and obvious. The confirmation
dialog says so, with a count, and archiving is offered first.

`scripts/test-projects.sql` asserts this against a real Postgres, and the
assertion has been checked by reintroducing the bug.

## Schema notes

**Names are unique per person among ACTIVE folders only**, case-insensitively.
Case-insensitively because "Kitchen Remodel" and "kitchen remodel" are one
folder to a person and two to Postgres, and because the assistant resolves
folders by a name somebody said out loud. Active-only because a name should
come free once the work is finished: "Q4 launch" comes round every year, and
refusing it because a two-year-old archived folder holds the name is how people
end up putting a 2 on the end for ever.

**`name` is trimmed by a trigger**, not trusted from the caller. The unique
index compares `lower(name)` and every reader compares it trimmed; without the
trigger, `"Kitchen remodel "` is a second row to the index and the same name to
every human — which the assistant then reports as permanently ambiguous, with
no way for the person to type more precisely.

**`archived_at` follows `status`** in the same trigger. Three clients write
projects — the browser, the chat function, an agent — and a timestamp only two
of them remember to set is a timestamp you cannot sort by.

**A task may only point at a folder its own owner holds**, enforced by
`check_task_project_owner`. RLS does not cover this: the policy on `tasks`
checks that the *task* is yours and says nothing about the id in `project_id`,
so a crafted PATCH could file your task inside a stranger's folder. Nothing
leaks — reading that folder still goes through its own policy — but the row is
a lie, and "it is only wrong, not dangerous" is how the dangerous version
arrives later.

The rejection message deliberately avoids the words *does not exist*.
`_shared/schemaFallback.ts` classifies an error as "the migration has not run
yet" partly on that phrase, and would answer a genuine ownership rejection by
dropping the column and retrying — creating the task with its goal link
silently stripped while telling the person their database is out of date.

**`project_progress`** is a `security_invoker` view holding total / done / open
/ overdue per folder. The counts cannot come from the task list the browser
holds, because that list is filtered: a sidebar reading "3" for a folder of
forty is worse than no number. A `SECURITY DEFINER` view here would happily
report how many tasks are in somebody else's folder.

## Deploying it

```
supabase/migrations/20260920030000_projects.sql
supabase/migrations/20260920040000_task_sections.sql
supabase/migrations/20260920050000_proposal_folders.sql
supabase functions deploy chat
supabase functions deploy wise-actions
```

The frontend survives arriving first. `project_id` comes in with `select *`, so
an un-migrated database simply returns tasks without it and every task reads as
loose; the folder tables are queried separately and their failure is contained.
The one write that names the new column — creating a task with a folder — goes
through `withSchemaFallback` and retries without it. See
`lib/pendingMigration.js`, which exists because a column added to a `select()`
on the same day as its migration took the Goals page down.

## What the assistant can do

`create_task` gained a `folder` argument; there are three new tools,
`list_folders`, `create_folder` and `move_tasks_to_folder`.

**Resolution refuses rather than guessing.** `_shared/folder.ts` turns a name
somebody said into an id, and a name that matches nothing, matches two folders,
or matches an archived one stops and asks. The alternative — filing the task
somewhere approximate and reporting success — is a lie the person discovers a
week later.

**Creating checks the exact name, not a fragment.** `resolveFolder` matches
fragments on purpose, so "kitchen" finds "Kitchen remodel". That is right for
filing and badly wrong for deciding whether to create: somebody with "Product
launch" asking for a folder called "Launch" would be told they already have it,
and every task meant for the new one would land in the old.
`findFolderByExactName` is the separate question.

**Taking tasks out of a folder has to be asked for.** `folder` is optional on
`move_tasks_to_folder`, and a model meaning to move something and simply
omitting it produces schema-valid output. Treating absence as "remove from
folder" would quietly un-file a batch of tasks — a bulk write, no confirmation
gate, no undo. An explicit empty string means remove; nothing at all is a
question back.

**`*` is not escapable at the PostgREST layer.** It rewrites `*` to `%` in a
`like` value before it reaches SQL, so a folder argument of `"*"` would match
everything — and on an account with one folder, the "only one match" branch
would file the task into it. Every candidate row is therefore filtered again in
JavaScript against the name that was actually asked for; the database query is
a convenience, not the authority.

## Sections: the parts of one folder

`task_sections` — a named stage inside a folder, ordered by `sort_order`, with
`tasks.section_id` pointing at it. Three levels, each answering a different
question:

| | What it answers |
|---|---|
| `life_area_id` | Where in your life this sits. Permanent. |
| `project_id` | Which piece of work. Finite. |
| `section_id` | Which part of that piece of work. Inside it. |

Not nested folders. A section holds no sections, never moves between folders,
and is absent from the sidebar. It is a heading inside one folder's list.

### Two delete rules, differing on purpose

```
task_sections.project_id  ON DELETE CASCADE    — a section without its folder means nothing
tasks.section_id          ON DELETE SET NULL   — the work survives
```

Delete a folder and its sections go with it, while every task inside them is
left loose in the task list — the same shape the folder rule already had.
Nothing anybody wrote down is destroyed by removing a container.

### The invariant, and why it needs two answers

A task's section must belong to the task's own folder. Two different things
violate that, and they want opposite treatment:

1. **The task is moved to another folder** and still carries its old section.
   Not a mistake — that is a drag onto a folder chip, and it happens
   constantly. The section is no longer applicable, so it is **cleared**.
   Rejecting would make dragging between folders impossible.
2. **Somebody sets `section_id` to a section of a different folder.** That is
   a bad tool call or a stale form, and clearing it would file the task
   nowhere while reporting success — the failure this codebase keeps coming
   back to. It is **refused**.

`check_task_section()` tells them apart by whether `section_id` itself changed
in the statement: `TG_OP = 'INSERT' OR NEW.section_id IS DISTINCT FROM
OLD.section_id`. Both branches are asserted in `scripts/test-sections.sql`,
and both assertions have been checked by reintroducing the bug.

A section also cannot be moved between folders at all — `freeze_task_section_project()`
refuses it. Every task pointing at it would instantly be in a section belonging
to a folder it is not in, and the trigger above has no way to tell that from a
fresh mistake.

### Every verb, and where it lives

The first cut of sections could be filed *into* and not added *to*, which made
the feature look decorative. The full set:

| Verb | Where |
|---|---|
| Create / rename / reorder / delete a section | the ☰ on the folder's line |
| **Add a task to a section** | the `+` on the section heading, or the add line at the foot of the list |
| **Open one section** | click the section name — `?section=` in the URL |
| **Back out of it** | the folder name in the `Kitchen remodel › Plumbing` trail |
| **Roll one up** | the chevron at the left of the heading |
| **Move existing tasks in** | tick them → `Move to…` → the section, under `In <folder>`; or drag a row onto the heading; or the section chips on the task form |
| Take one back out | `Remove from section` in the same menu |
| See where a task lives | the folder › section chip on the task detail |
| Ask WISE | `create_task` takes `section`; `move_tasks_to_folder` takes one too |

The inline add keeps its line open after Enter and clears the field, because
the second task is the commonest thing to happen after the first. Escape
discards a half-typed title rather than saving it — a title saved by the wrong
keypress has to be hunted down and deleted.

The selection menu only lists sections when every ticked row is already in
the same folder. A section belongs to exactly one folder, so offering them for
a selection spread across two would be offering a move the database refuses —
and half the rows would silently not move while the toast said they had.

`?section=` is ignored unless `?project=` is also set, so a stale bookmark
cannot silently empty the page; and changing folder always drops it, because a
section id from the old folder would filter the new one by something it does
not have.

### On screen

Sections render whenever the list is showing one folder: filtered to it by
chip, or grouped by folder. Not under any other grouping — "Demolition" beneath
"Urgent" describes nothing.

Empty sections are KEPT, which is the opposite of how folders and groups
behave. A section is a heading you just authored and are about to drag tasks
into; one that vanishes the moment it is empty cannot be created at all. A
folder drops out when empty because it is discovered in that moment, not
authored.

## Finished work

Ticking a task off drops it into a rolled-up **Completed** band at the foot of
whatever section it was in — inside its folder when it has one, at the end of
the list when it does not.

Nothing moves in the database. Which half a task lands in is read off `status`
at render time, so unticking it puts it straight back among the open ones with
no bookkeeping, and there is no second folder holding a copy of anything. The
alternative — a real `Completed` child folder per parent — would take the task
out of the folder it actually belongs to, need somewhere to remember where to
put it back, and double the length of the sidebar.

Three details that matter:

- **A delayed task is not a finished one.** It stays up with the open work. It
  is still something you owe somebody, and filing it with the finished ones is
  how it gets forgotten.
- **Section headings count what is still open.** A folder with forty finished
  tasks in it should not read as forty things left to do.
- **`Done` filtered explicitly is shown plainly.** A Completed band holding
  every row on the page with nothing above it is one more click for nothing.

`visibleIds()` in `lib/grouping.js` exists because of this: shift-click
measures a range against the ids on screen, in the order they appear, and
"on screen" now excludes a rolled-up band and a collapsed section. Measured
against the fetch order instead, a shift-drag selects rows the person never
dragged over — which then get bulk-completed or bulk-deleted.

## WISE picks the folder too

A breakdown that lands eight loose tasks in the middle of the list leaves the
person doing the filing — which is most of the job they asked for. So
`propose_tasks` gained `folder`, `section` and `folder_reason`, the person's
folders go into the prompt (`foldersToPrompt`), and the answer is resolved
against those same rows by `normaliseFolderSuggestion`.

**Nothing is created by the proposal.** The folder is made — if it is new at
all — when the person presses `Add`, through the same mutation the folder form
uses. An assistant that quietly adds a folder to somebody's sidebar while they
are reading a list of tasks has made a decision it was not asked to make.

**One folder for the whole proposal, not one per task.** A milestone's tasks
are one piece of work. A folder field on every row would invite the model to
scatter eight tasks across six folders and make the reviewer check each one;
moving a single task somewhere else afterwards is a tick and a menu.

**A near-miss name is the existing folder.** `pickFolder` — the matching half
of `resolveFolder`, shared so both behave the same — is case- and
whitespace-insensitive and lets a fragment match. "kitchen remodel" is the
folder called "Kitchen remodel", not a second one beside it.

**An unmatched name is an offer; an AMBIGUOUS one is dropped.** The model was
handed the list, so a name matching two folders is one nobody can act on, and
creating a third with that name is the worst of the three available answers.

**The ids are re-checked in the browser.** A suggestion sits in the inbox for
fourteen days and the folder it names may have been archived, renamed or
deleted since. `lib/proposalFolder.js` matches the id, then the name, then
offers to create it — and it drops a section that belongs to a different
folder, which the database would refuse outright.

**Changing the folder clears the section**, for the same reason `setFolder`
does it on the Tasks page.

### The write end

`apply_task_proposals()` gained `p_project_id` and `p_section_id`
(20260920050000). The migration DROPs the five-argument function before
recreating it: `CREATE OR REPLACE` with new defaulted arguments leaves a second
overload behind, and PostgREST answers an ambiguous call with PGRST203 rather
than choosing — every proposal in the app stops applying, from a migration that
reported success. Every new argument is defaulted, so a browser running the
previous bundle keeps working.

What that function's folder checks actually add is the **archived** rule and
the **messages**; ownership of both the folder and the section is already
enforced on every insert by `check_task_project_owner()` and
`check_task_section()`. That is said out loud in the migration, because a guard
that looks load-bearing and is not is how the real one gets weakened later.
`scripts/test-proposal-folders.sql` asserts the archived rule and the wording
of the sectionless-folder refusal, and both assertions have been checked by
reintroducing the bug.

## What folders are not

No folders inside folders. No folders for goals, events, journal entries or
habits. No drag-and-drop. A task is in at most one folder — two places at once
is what tags are for, and tags now filter.
