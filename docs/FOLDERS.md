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
supabase functions deploy chat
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

## What folders are not

No folders inside folders. No folders for goals, events, journal entries or
habits. No drag-and-drop. A task is in at most one folder — two places at once
is what tags are for, and tags now filter.
