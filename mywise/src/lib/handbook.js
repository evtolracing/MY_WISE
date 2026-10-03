// src/lib/handbook.js
//
// The handbook, as data.
//
// Written as content rather than markup for two reasons. It can be searched —
// the page filters on the text of every entry, which is the whole point of a
// reference — and it can be corrected by someone who is not comfortable in
// JSX, which is what a help page needs if it is to stay true as the app
// changes.
//
// `body` is markdown, rendered with lib/markdown.jsx — the same renderer that
// draws WISE's replies, so there is one implementation to keep working.
// `backticks` become the small mono chips used for literal on-screen labels.
//
// The rule this file lives by: nothing in here describes something the app
// does not do. Where a control exists and does not work, it goes in the
// “Not working yet” chapter rather than being quietly left out — somebody
// will find it, and a help page that pretends otherwise is worse than none.

/** Tones for the callout on an entry. */
export const NOTE = { good: 'good', careful: 'careful', stop: 'stop' }

export const CHAPTERS = [
  {
    id: 'start',
    title: 'Start here',
    lede: 'MY WISE is somewhere to keep your tasks, goals, calendar, habits, journal and spiritual practice — with an assistant that can read all of it and act on it when you ask.',
    entries: [
      {
        title: 'The one idea worth having first',
        body: 'Most apps make you choose between a place to store things and an assistant to talk to. Here they are the same thing. WISE sees your real tasks, your real goals and what you told it last week, so “what should I do today?” is answered from your data rather than in general terms — and “add five health tasks for this week” actually adds them.',
      },
      {
        title: 'Your first five minutes',
        body: [
          '1. **Add one real task.** Tasks, then `New Task`. A title is the only thing required.',
          '2. **Set one goal, and give it milestones.** Goals, then `New Goal`. A goal with no milestones sits at 0% forever — the milestones are what move it.',
          '3. **Ask WISE something.** Type into the bar at the top of the screen, or open Chat. Try “what’s on my plate today?”',
          '4. **Then ask it to do something.** “Break my first milestone into tasks.” It will create them and link them to that milestone.',
          '5. **Tell it one thing about yourself.** “Remember I do my best work before ten.” It keeps that, and uses it.',
        ].join('\n'),
      },
      {
        title: 'Nothing here needs setting up',
        body: 'There is no wizard and no configuration step. You land on the Dashboard with everything empty, and it fills as you use it. Nothing is required before anything else works.',
      },
      {
        title: 'Everything saves as you go',
        body: 'There is no save-and-sync button anywhere. Changes are written the moment you make them and appear instantly; if the server refuses one, it quietly reverts and a red message tells you why. The exception is the Profile block in Settings, which has its own `Save Profile` button.',
      },
      {
        title: 'Deleting is real deleting',
        body: 'There is no trash, no archive and no undo anywhere in the app. Every delete asks first and tells you what goes with it — deleting a task takes its subtasks, deleting a goal takes its milestones, deleting a habit takes its whole history. Read the sentence in the box before pressing the red button; it is written to be specific rather than reassuring.',
      },
    ],
  },

  {
    id: 'wise',
    title: 'Asking WISE',
    lede: 'The assistant is the centre of the app. It answers questions, and it can change your data — the same one, whichever door you come through.',
    entries: [
      {
        title: 'Two doors, one assistant',
        body: 'The **bar at the top of every page** is for one thing said quickly. The answer drops down underneath it, with `Open in chat` if it turns into a conversation — the same thread continues there, nothing is re-typed. The **Chat page** is the same assistant with room for history and a list of past conversations.\n\nThe bar keeps one rolling conversation for as long as the app is open, so “no, the other one” works. Reloading the page starts fresh.',
        note: { tone: NOTE.good, label: 'On a phone', text: 'The top bar is desktop only. On a phone, Chat is the first tab on the bottom bar.' },
      },
      {
        title: 'It answers questions as well as doing things',
        body: 'You do not have to phrase everything as a command. “Why do I keep missing my gym goal?” gets an opinion. “What’s the capital of Peru?” gets an answer. Asking a question will not silently turn into a task on your list.',
      },
      {
        title: 'What it can change',
        body: [
          '- **Tasks** — create, read, update, delete, and reschedule in bulk',
          '- **Calendar** — create, read, update, delete events',
          '- **Goals** — create, rename, retarget, change status, delete, and add or tick milestones',
          '- **Habits** — start tracking one, log a day, check your streaks, stop tracking',
          '- **Journal** — write an entry, and read back what you wrote before',
          '- **Memory** — remember something about you, or look up what it remembers',
          '- **Your library** — search the texts you imported, and quote from them exactly',
          '- **Reminders** — schedule a notification',
          '- **The web** — search it for current information',
          '- **Journey** — build a multi-day path, or set a single mission',
          '',
          'It deliberately cannot touch your plan or billing, cannot import to your library, cannot create or edit agents, and cannot edit or delete a journal entry.',
        ].join('\n'),
      },
      {
        title: 'Getting a goal turned into actual work',
        body: 'This is the thing worth learning. Ask it to break a milestone down and it creates the tasks *attached* to that milestone — so when you finish the last one, the milestone ticks itself and the goal’s progress bar moves. Tasks created loose do not do that.\n\nGood phrasings: “break my Ship the beta milestone into tasks”, “what’s left on my Learn Spanish goal?”, “add three tasks under the first milestone, spread over next week”.',
      },
      {
        title: 'Before it destroys anything, it asks',
        body: 'Deleting a task, an event, a habit or a goal — and moving a lot of things at once — stops and tells you the scope first: *“that would delete Get fit, its 4 milestones, and detach 11 tasks”*. You answer in the conversation. It cannot ask and answer itself in one breath; a yes from you is genuinely required.',
        note: { tone: NOTE.good, label: 'Worth knowing', text: 'Creating and updating do not ask. A task it got slightly wrong takes two seconds to fix, and asking permission for every one would be exhausting. Only destruction and bulk moves stop.' },
      },
      {
        title: 'Undoing a big reschedule',
        body: 'If you ask it to move everything to next week and regret it, say “put that back”. The rescheduling tools record where each task was before they moved it. Deletes have no undo, which is why they ask first.',
      },
      {
        title: 'It remembers between conversations',
        body: 'Tell it something durable — “I’m allergic to shellfish”, “my sister’s name is Kate”, “I do deep work before ten” — and it saves it. Those are handed to it at the start of every conversation afterwards. You can see and manage the whole list on the Memory page.',
      },
      {
        title: 'Scripture is quoted, never recalled',
        body: 'Ask for a verse and WISE searches the texts *you* imported and quotes exactly what it finds, with the reference. If your library has nothing, it says so rather than producing something verse-shaped from memory. That is deliberate: a confidently misquoted verse is worse than no verse.',
      },
      {
        title: 'Talking and listening',
        body: 'On the Chat page there is a microphone in the message box for dictation — it appends to whatever you have typed and waits for you to press send. Every finished reply has a small speaker icon to read it aloud. Both use your browser’s own speech features, so they are missing in browsers that lack them (dictation is absent in Firefox).',
      },
      {
        title: 'What it costs',
        body: 'Every message to WISE counts against your plan — a monthly allowance of messages on Free, Plus and Pro, or credit on Pro Unlimited. Longer conversations cost more than short ones. The `WISE prompt` button in the journal editor and the AI buttons on Goals count too.',
      },
    ],
  },

  {
    id: 'tasks',
    title: 'Tasks',
    lede: 'Unlimited on every plan, including Free.',
    entries: [
      {
        title: 'Making one',
        body: '`New Task`, top right. Only the title is required — everything else can wait. Pressing Enter in the title field saves it immediately.',
      },
      {
        title: 'Due date and scheduled time are different things',
        body: 'The **due date** is a deadline — a day. The **scheduled time** is when you actually intend to sit down and do it — a moment. A task can have either, both or neither.\n\nIt matters on the calendar: a task with a scheduled time appears as a half-hour block at that time, a task with only a due date appears as an all-day entry, and a task with neither never appears at all.',
      },
      {
        title: 'The four states',
        body: [
          '- **To Do** — the default',
          '- **In Progress** — the ▶ button on a row, or drag it in the board view',
          '- **Done** — click the circle at the left of a row',
          '- **Delayed** — the ⏸ button, which asks `Why is this delayed?` and keeps your answer',
          '',
          'Delayed is not on the edit form — it only exists through the ⏸ button, the bulk `Pause`, or dragging into the Delayed column. Moving a delayed task to any other state discards the reason you wrote.',
        ].join('\n'),
      },
      {
        title: 'Where finished tasks go',
        body: 'Tick something off and it drops into a `Completed` band at the foot of whatever section it was in — inside its folder if it has one, at the end of the list if it does not. The band is rolled up until you click it, and the number beside it is how many are in there.\n\nThe task has not moved anywhere. It is still in its folder, it still carries its folder chip, and unticking it puts it straight back among the open ones. The heading above counts only what is still **open**, so a folder with forty finished tasks does not read as forty things left to do.\n\nOne exception: filter to `Done` and they are shown plainly, because a Completed band holding the whole page is one more click for nothing.',
        note: {
          tone: NOTE.good,
          label: 'Delayed is not completed',
          text: 'A paused task stays up with the open ones. It is still work you owe somebody, and filing it with the finished ones is how it gets forgotten.',
        },
      },
      {
        title: 'Two views',
        body: 'The toggle at the top right switches between a list and a four-column board. On the board you drag cards between columns to change their status; a plain click opens the task instead. The board works on a phone too — the columns scroll sideways.\n\nNeither the view nor your filters survive a reload, with one exception: the folder you are in is held in the address bar, so a folder can be bookmarked, linked to, and returned to with the back button.',
      },
      {
        title: 'Doing several at once',
        body: 'Hover a row and a checkbox appears at the left (on a touchscreen they are always visible). Tick a few and a bar floats up with the actions that apply — `Start`, `Pause`, `Complete`, `Reopen`, `Move to…`, `Delete`. Shift-click selects a range. Escape clears the selection.\n\nActions that would do nothing to your selection are hidden rather than greyed out, so the bar changes shape depending on what you picked — except `Move to…`, which is always there, because ticking a few tasks and looking for somewhere to put them is how most people arrive at folders in the first place.',
      },
      {
        title: 'Subtasks',
        body: 'Open a task and there is a subtask block inside it. Subtasks never appear in the main list — only inside their parent, and as the `2/5` counter on its row.',
      },
      {
        title: 'Tags and life areas',
        body: 'Type a tag and press Enter or comma. They are tidied automatically: “Deep Work” becomes `deep-work`. Rows show up to two of them, and none at all on a narrow phone. Every tag in use also shows as a chip under the filter bar, so one click narrows the list to just those.\n\nThe **Life Area** chips file the task under one of your areas, which is what colours it on the calendar and feeds the Life Balance chart on the Dashboard. You start with six that were made for you — Work, Health, Learning, Finance, Family, Social — and you can rename, recolour, add and remove them under `Settings › Life areas`.',
        note: {
          tone: NOTE.good,
          label: 'Removing a life area removes nothing that was in it',
          text: 'Tasks, goals, habits and folders filed under it stay exactly where they are. They simply stop having a life area, and you can give them another whenever you like.',
        },
      },
      {
        title: 'Making tasks from a document',
        body: '`Import from Doc` takes a PDF, Word file or plain text, reads it, and offers you a list of tasks (and goals) it found. You tick the ones you want and press `Import`. Nothing is created until you do. This counts against your plan’s monthly document imports.',
      },
      {
        title: 'The numbers at the top',
        body: '`Overall completion` counts only what is currently on screen — filter to Done and it reads 100%. It ignores subtasks entirely.',
      },
    ],
  },

  {
    id: 'folders',
    title: 'Folders',
    lede: 'A folder is one finite piece of work — a trip, a remodel, a launch. Different from a life area, which never finishes.',
    entries: [
      {
        title: 'Folder or life area?',
        body: [
          'Both file a task, and they answer different questions.',
          '',
          '- A **life area** is a permanent part of your life: Work, Health, Family. It has no end. Goals, habits, calendar colours and the Life Balance chart are all split by these, and you only ever have a handful.',
          '- A **folder** is one finite piece of work: “Kitchen remodel”, “Q4 launch”, “Dad’s 70th”. It finishes, and then you archive it.',
          '',
          'A task can have both, either, or neither. “Get three quotes” is *Family*, in *Kitchen remodel*. Nothing forces you to pick one — a task with no folder at all is perfectly normal and most of them will be.',
        ].join('\n'),
      },
      {
        title: 'Making one',
        body: 'The `Folders` row sits above the task list. Press `+` at the end of it, or `New folder` at the bottom of the folder list in the sidebar. A name is all that is required; the icon, colour, a line of description, a life area and a target date are all optional.\n\nNames have to be different from each other, ignoring capitals — “Kitchen remodel” and “kitchen remodel” are one folder, not two.',
      },
      {
        title: 'Putting tasks in',
        body: [
          'Four ways, depending on what you are already doing:',
          '',
          '- **One task** — open it, or the `Edit` form, and pick a folder chip.',
          '- **Several at once** — tick the checkboxes in the list and use `Move to…` on the bar that floats up. `New folder…` is in that menu too: it makes the folder and files everything you ticked into it in one go, which is the quickest way to sort out tasks you already have. `Remove from folder` sits below it, and only appears when something you ticked is actually in one.',
          '- **Drag it** — pick a row up and drop it on a folder in the `Folders` row. The folder you are over grows and lights up. Drag a row that is part of a ticked selection and the whole selection comes with it; drag an unticked one and only it moves. While you are dragging, an `Out of any folder` target appears if what you are holding is in one.',
          '- **A new task while you are already in a folder** — `New Task` starts in that folder, so filing costs nothing.',
        ].join('\n'),
      },
      {
        title: 'When WISE breaks a goal down',
        body: [
          'Ask WISE to break a goal or a milestone into tasks and it picks the folder too, from the folders you already have, with a line saying why. The choice sits at the top of the review sheet, above the tasks, and it applies to all of them.',
          '',
          'Everything about it is yours to change before you press `Add`:',
          '',
          '- **A different folder** — or `No folder`, if these are one-offs.',
          '- **`New folder…`** — type a name and it is made when you press `Add`, not before. WISE suggests one itself when nothing you have fits, which is usually what happens the first time a goal turns into real work.',
          '- **A section** — the parts of whichever folder is chosen, plus `New section…`.',
          '',
          'Nothing is created while you are reading. If you change the folder, WISE’s reasoning disappears, because it was an argument for the folder you just overruled.',
        ].join('\n'),
        note: {
          tone: NOTE.good,
          label: 'Changing the folder clears the section',
          text: 'A section belongs to exactly one folder, so a section from the old folder would be refused. It is cleared rather than carried over — pick again from the new folder’s own sections.',
        },
      },
      {
        title: 'Opening one',
        body: 'Click a folder chip, or the folder in the sidebar, and the list narrows to it. The number beside each folder is how much is still **open** in it — finished tasks are not counted, and a folder with nothing left shows no number at all.\n\nClicking the folder you are already in takes you back out, the same way every other filter chip on the page works.',
      },
      {
        title: 'Seeing everything at once instead',
        body: 'The `Group by` row splits the whole list into sections rather than hiding anything: by `Folder`, `Life area`, `Priority` or `Due`. Section headings can be collapsed individually, or all at once with `Collapse all`. Each section ends with its own rolled-up `Completed` band.\n\nGrouped by `Due` the sections are Overdue, Today, Tomorrow, This week, Later, No date — and something you have already finished never counts as overdue, however long ago it was due.',
      },
      {
        title: 'Finishing with one',
        body: 'Open the folder, press the pencil beside its description, and there are two ways to end it.\n\n**Archive** is the one you want almost every time. The folder leaves the sidebar and the folder row; everything inside it is untouched. Archived folders live behind the small box icon at the end of the `Folders` row, and can be restored from there. Archiving also frees the name, so “Q4 launch” can come round again next year.\n\n**Delete** removes the folder for good.',
        note: {
          tone: NOTE.good,
          label: 'Deleting a folder never deletes the tasks in it',
          text: 'They stay in your list; they simply stop being in a folder. The confirmation tells you how many will be let loose before you press it. This is the one delete in the app that is not as bad as it sounds.',
        },
      },
      {
        title: 'Asking WISE to file things',
        body: [
          'WISE can see your folders and use them:',
          '',
          '- *“Add ‘get three quotes’ to the kitchen remodel”* files it as it creates it.',
          '- *“What am I working on?”* lists your folders with how much is open in each.',
          '- *“Make a folder for the Italy trip”* creates one — it will not make one on its own for a single task.',
          '- *“Put those last four tasks in it”* moves tasks you already have.',
          '- *“Break the kitchen remodel into demolition, plumbing and tiling”* adds the sections; *“add ‘cap the old feed’ under plumbing”* files straight into one; *“move those three into plumbing”* files ones you already have.',
          '',
          'It will only use a folder you actually have. If the name you said matches nothing, matches two folders, or matches one you have archived, it stops and asks rather than filing the task somewhere approximate.',
        ].join('\n'),
      },
      {
        title: 'Breaking a folder into sections',
        body: [
          'Anything bigger than a weekend has stages in it. Open a folder and press the ☰ beside its description to name them — “Demolition”, “Plumbing”, “Tiling” — and the folder’s tasks are listed under whichever one they are in, in the order you arranged.',
          '',
          '- **Adding one** — type a name and press `Add`. New sections go on the end; the arrows move them.',
          '- **Adding a task to one** — the `+` on the heading opens a line right there. Enter files it and leaves the line open, so four things go down in ten seconds; Escape closes it and throws away whatever was half-typed. There is also a permanent add line at the foot of the list, which knows which folder and section you are looking at.',
          '- **Opening one** — click the section name and the list narrows to just that part, with `Kitchen remodel › Plumbing` above it. The folder name in that trail takes you back up.',
          '- **Rolling one up** — the chevron at the left of the heading. Separate from the name, which opens it, because one control cannot mean both.',
          '- **Filing tasks you already have** — three ways. Tick the checkboxes and use `Move to…`, which lists the folder’s sections under an `In Kitchen remodel` heading once everything you ticked is in the same folder. Or drag a row straight onto a section heading. Or open the task, press `Edit`, and pick a section chip.',
          '- **Taking one back out** — `Remove from section` at the foot of that same menu, or clear the chip on the form. It stays in the folder either way.',
          '- **Anything not filed** sits under `Unsectioned` at the bottom. That heading only appears when something is actually in it.',
          '- **An empty section stays put.** Unlike a folder, which disappears from the row when it has nothing in it, a section you just made sticks around waiting for you to drag things into it.',
          '',
          'Most folders never need this. Until you name a section, a folder is one plain list, which is the right shape for a folder with six things in it.',
        ].join('\n'),
        note: {
          tone: NOTE.careful,
          label: 'A section belongs to its folder and cannot move',
          text: 'Drag a task into a different folder and it loses its section, because that heading only exists in the folder it came from. Removing a section never removes its tasks — they stay in the folder, just unsectioned.',
        },
      },
      {
        title: 'What folders are not',
        body: 'There are no folders inside folders — sections are one level deep and that is the lot — and no folders for goals, events, journal entries or habits. A task is in at most one folder — if you want a task to show up in two places, that is what tags are for.\n\nDragging is a mouse gesture: on a phone or tablet a drag is how you scroll the list, so the checkboxes and `Move to…` are the way there. Dragging also does nothing in the board view, where a drag already means changing a task\u2019s status.',
      },
    ],
  },

  {
    id: 'goals',
    title: 'Goals',
    lede: 'A goal is a thing you want. Milestones are the checkpoints. Tasks are the work.',
    entries: [
      {
        title: 'Progress is not something you type',
        body: 'There is no slider. A goal’s percentage is simply *milestones ticked ÷ milestones total*, recalculated whenever one changes.',
        note: { tone: NOTE.careful, label: 'The thing everyone hits', text: 'A goal with no milestones stays at 0% no matter how much work you do. If a goal is stuck at zero, it needs milestones — not more effort.' },
      },
      {
        title: 'Adding and removing milestones',
        body: 'Three ways to add: type them in the goal form as you create it, use the `+` beside the milestone list on the card, or press the ✦ to have WISE propose five.\n\nTo remove one, open the goal for editing and press ✕ beside it. It stays on screen struck through, with a line telling you what will happen, until you save — so you can change your mind, and so you know if one you are removing was already ticked.',
        note: { tone: NOTE.stop, label: 'Careful with ✦', text: 'The ✦ on a goal card replaces every milestone that goal already has, including ticked ones, with no confirmation. A goal at 80% can drop to 0% in one click. Use it on a goal with no milestones yet.' },
      },
      {
        title: 'Two ways a milestone gets ticked',
        body: 'You click it, or every task linked to it gets finished — in which case it shows `· done by its tasks`. The app only ever un-ticks a milestone it ticked itself, so one you ticked by hand stays ticked even if you reopen a task.',
      },
      {
        title: 'Turning a milestone into tasks',
        body: 'The small ✦ on an unfinished milestone asks WISE for the tasks that would complete it. You get a sheet where every proposed task can be edited, re-dated, re-prioritised or dropped before anything is saved. Nothing exists until you press `Add N tasks` — closing the sheet discards it all, edits included.\n\nTasks added this way are linked to the milestone, which is what makes finishing them move the goal.',
      },
      {
        title: 'Deleting a goal',
        body: 'Its milestones go with it. Tasks that were linked to those milestones survive, but lose the connection — they become ordinary tasks.',
      },
    ],
  },

  {
    id: 'calendar',
    title: 'Calendar',
    lede: 'Not just appointments — a view of everything in the app that has a date on it.',
    entries: [
      {
        title: 'What appears on it',
        body: 'Four things always: events you create, tasks (by scheduled time, or by due date as all-day), goals on their target date, and reminders. On top of those sit optional layers — habits, path steps, reading plans, review sessions, your prayer list, missions and your daily rhythm.',
      },
      {
        title: 'Choosing what to show',
        body: 'The slider icon in the toolbar opens `Show on the calendar`, with a switch per layer and a count of each. `Appointments only` turns the lot off. Your choices are remembered between visits, and hiding a layer changes nothing but this screen — the habit or plan carries on as it was.\n\nNote that events, tasks and goals cannot be hidden; there is no switch for them.',
      },
      {
        title: 'Some entries can be edited here and some cannot',
        body: 'An event you made here has `Edit` and `Delete`. A habit on a Tuesday is not a stored record — it is “the habit, plus Tuesday” — so it has neither, and the popover offers `Open` instead. Those things live on their own pages.\n\nA task opened from the calendar can be deleted here, and `Edit` takes you to the Tasks page, where the form lives.',
      },
      {
        title: 'Reading the edges',
        body: [
          '- **Solid edge** — a real event at a real time',
          '- **Dashed edge** — a goal’s target date',
          '- **Dotted edge** — offered, not scheduled: a three-times-a-week habit with no particular days chosen',
          '- **Faded, struck through** — already done',
        ].join('\n'),
      },
      {
        title: 'One click to peek, two to act',
        body: 'Clicking an entry shows a detail card. Clicking the same entry again opens it properly, or jumps to the page it belongs to.',
      },
      {
        title: 'Making an event',
        body: '`New Event`, or click an empty day (month view) or a time slot (week view) to start there. Only a title and a start are required. There is no recurrence, no guest list and no alert setting.',
      },
      {
        title: 'On a phone it becomes a list',
        body: 'Below tablet width the month and week grids are replaced by an agenda — days in order, empty days skipped, scrolled to today when it opens. The month/week toggle is hidden, and the arrows move by month.',
      },
    ],
  },

  {
    id: 'habits',
    title: 'Habits',
    lede: 'One tap a day. Deliberately simple.',
    entries: [
      {
        title: 'Marking one done',
        body: 'Tap the coloured icon tile on the habit’s card. It flips to a tick. Tap it again to undo today. There is no quantity and no timer — a habit is either done today or it is not.\n\nYou can also tell WISE: “I meditated today”, or “I forgot to log Tuesday’s run” for a day you missed recording.',
      },
      {
        title: 'Streaks',
        body: 'The number beside the flame is how many days in a row you have logged it, counting up to today. The card only shows it once it reaches two.\n\nA streak breaks when a day is *missed*, not when today is merely unfinished — at nine in the morning your run from yesterday still counts.',
      },
      {
        title: 'The 21 squares',
        body: 'The strip on each card is the last three weeks, one square per day, filled on the days you logged it. Hovering a square tells you its date.',
      },
      {
        title: 'Cue and reward',
        body: 'Two optional notes to yourself on the habit form — what triggers it (“after morning coffee”) and what you get out of it. They are for your own thinking when you reopen the form; nothing reminds you of them.',
      },
      {
        title: 'Deleting a habit',
        body: 'Takes every logged day and the streak with it, permanently. There is no archive — if you want to stop for a while, the honest option is to leave it and not tick it.',
        note: { tone: NOTE.careful, label: 'Frequency is a label', text: 'Setting a habit to Weekly does not change how it behaves. It still appears every day, still counts towards today’s percentage, and its streak still counts consecutive days. Treat the setting as a note about your intention.' },
      },
    ],
  },

  {
    id: 'journal',
    title: 'Journal',
    lede: 'Private writing, with a mood attached.',
    entries: [
      {
        title: 'Writing an entry',
        body: '`Write` at the top of the list. The title is optional; the body is not. On a desktop there is also a daily prompt on the right with a `Write today’s entry` button — that panel does not exist on a phone, where `Write` is the only way in.',
      },
      {
        title: 'Mood',
        body: 'A slider from 1 to 10 with an emoji that changes as you move it. It colours the stripe down the left of the entry in the list. It defaults to 5 and is always saved, so every entry has one whether you meant it or not.',
      },
      {
        title: 'If you are stuck',
        body: '`WISE prompt` in the editor asks the assistant for something to write about and drops it into your entry. It spends a WISE message from your plan, the same as asking a question.',
      },
      {
        title: 'Asking WISE about your journal',
        body: 'It can read back what you wrote — “what was I worried about last month?” works. It deliberately cannot edit or delete an entry: it is something you wrote by hand, with no undo, and too easy to destroy by accident.',
      },
      {
        title: 'Searching',
        body: 'The search box looks inside the body text of your entries. The list holds your fifty most recent; older ones are found through search.',
      },
      {
        title: 'Privacy',
        body: 'Entries are yours alone. There is no share, no export and no publish control anywhere in the journal. If you set up a webhook, a new entry sends its title, mood and word count — never what you wrote.',
      },
    ],
  },

  {
    id: 'journey',
    title: 'Spiritual Journey',
    lede: 'Eight tabs, deliberately quiet, and pointedly without streaks. “A gap is just a gap, and the grid will still be waiting.”',
    entries: [
      {
        title: 'Today',
        body: 'The whole day on one screen: a passage from your own library, the current step of any path you are walking, the prayers you are holding, and anything due for review. With an empty library it tells you so and points you at Memory → Knowledge Base.',
      },
      {
        title: 'Paths',
        body: 'A path is a named multi-day journey — “Learning to forgive, 21 days” — with one step per day. You choose a title, optionally why you are doing it, and a length from 3 to 40 days.\n\nA path can be paused (it waits in `Resting`) and resumed. Completing a step moves you to the earliest day you have not done, so skipping ahead never marches you backwards.',
        note: { tone: NOTE.good, label: 'The useful way to make one', text: '`Start a path` creates the days empty — just “Day 1”, “Day 2”. To get a path with real readings in it, ask WISE in chat instead: it builds the readings out of the texts you imported.' },
      },
      {
        title: 'Sharing a path',
        body: 'The share icon on a path card makes a secret link. Anyone with it can read the plan without an account — but only the plan. Never your notes, your journal, or how far along you are. You can stop sharing at any time, which breaks the link immediately for everyone you sent it to; sharing again produces a new link, and the old one stays dead.',
      },
      {
        title: 'Prayer',
        body: 'A list of what you are carrying. Tap the circle beside one to record that you prayed — once a day, however many times you tap. When something is answered, `Answered` asks you to write down what happened, which is the part worth having in six months.',
      },
      {
        title: 'Read',
        body: 'Straight through a text you have imported, a portion a day, over 7 days to a year. Nothing chooses the passages but the book itself. Needs at least one imported text that has finished indexing.',
      },
      {
        title: 'Saved',
        body: 'There is a bookmark on every passage in the app — on the daily reading, in search results, inside a path. Saved passages collect here, and you can gather them into named sets.',
      },
      {
        title: 'Memorise',
        body: 'Spaced repetition. You are shown a reference, you say it or write it out, then reveal and grade yourself: `Again`, `Hard`, `Good`, `Easy`. Right answers push the passage further out — one day, then six, then widening intervals up to two years. `Again` brings it back tomorrow.',
      },
      {
        title: 'Stillness',
        body: 'A timer from 2 to 30 minutes with a soft bell at each end, and an optional note about what you are sitting with. It survives a reload or a tab switch. A sit under fifteen seconds is treated as a mis-tap and discarded.',
      },
      {
        title: 'Rhythm',
        body: 'When you mean to show up, and a 112-day grid of the days you did. Gold where there was activity, fainter grey where there was not — and no streak counter anywhere, on purpose.',
      },
    ],
  },

  {
    id: 'memory',
    title: 'Memory & your library',
    lede: 'Two separate things on one page: what WISE knows about *you*, and the texts it can quote from.',
    entries: [
      {
        title: 'What memory is for',
        body: 'Short factual statements about you. Some you type here; most get saved when you ask WISE to remember something mid-conversation. Your most important ones are handed to it at the start of every chat — which is the difference between an assistant that knows you and one that asks the same question every week.',
      },
      {
        title: 'Short-term and long-term',
        body: '**Long-term** stays forever: who you are, the people in your life, how you like to work. **Short-term** is passing context — your mood, the project you are on this month — and fades after seven days.\n\nLeave the type on `Auto-detect` and the category decides: anything filed under Who I am, People or Preferences becomes long-term; Context becomes short-term.',
      },
      {
        title: 'Changing your mind',
        body: 'Hover a memory for ↑ to promote it to long-term, ↓ to demote it, and a bin to forget it. There is no editing — to reword one, forget it and add it again.',
        note: { tone: NOTE.careful, label: 'Demoting starts a clock', text: 'Moving a long-term memory to short-term gives it a fresh seven-day expiry. It is scheduled for deletion a week from now, not preserved.' },
      },
      {
        title: 'Your library, and why it exists',
        body: 'The Knowledge Base is the lower half of the same page. Import a translation, a commentary, a book of prayers — anything you want WISE to answer from. It searches these and quotes them directly, so a verse comes back in *your* translation with its reference, rather than from the model’s memory.\n\nWith an empty library, WISE tells you it has nothing to quote rather than guessing. That is the feature, not a limitation.',
      },
      {
        title: 'Three ways to import',
        body: [
          '- **Upload files** — text, Markdown, PDF, EPUB, Word, CSV and JSON. Large files index in the background; you can close the dialog and come back.',
          '- **Add a link** — one page per link. Links on that page are not followed, and anything behind a login or paywall cannot be read.',
          '- **Paste text** — with a `Preview the split` button that shows how it will be broken into passages before you commit.',
          '',
          'A CSV or JSON Bible with book, chapter and verse columns gives the most accurate citations. A scanned, image-only PDF is refused rather than imported as a handful of page numbers.',
        ].join('\n'),
      },
      {
        title: 'How many texts you can keep',
        body: 'Free allows one — enough for a whole Bible. Paid plans allow considerably more, and a larger maximum file size. The exact numbers for each plan are on the Plans page.',
      },
      {
        title: 'Searching by meaning',
        body: 'Each source says either `searchable by meaning` or `searchable by words`. Meaning-search finds passages about an idea even when they do not use your words; it is optional and depends on how the app is configured. Everything works either way.',
      },
      {
        title: 'Removing a text',
        body: 'Every passage from it goes too, and WISE can no longer quote it. Paths you already built keep the text of their readings, because each step stores its own copy.',
        note: { tone: NOTE.good, label: 'On copyright', text: 'The app says it plainly: KJV, ASV, WEB, Douay-Rheims and Young’s Literal are public domain. Most modern translations are not — importing one for your own private use is your call to make.' },
      },
    ],
  },

  {
    id: 'agents',
    title: 'Agents',
    lede: 'A saved instruction plus a list of what it is allowed to touch, run on demand or on a schedule. A paid feature — there are no agents on Free.',
    entries: [
      {
        title: 'What an agent actually is',
        body: 'You write an instruction — “every morning, look at my day and tell me the one thing that matters most” — and tick which abilities it may use. When it runs, WISE is given your instruction along with your unfinished tasks and next few events, works through it, and reports back as a notification.',
      },
      {
        title: 'What you can let it do',
        body: 'Six toggles: `Read tasks`, `Read calendar`, `Create tasks`, `Create events`, `Search web`, `Send notifications`. Only tick the writing ones if you want it changing your lists unprompted.',
      },
      {
        title: 'Running one',
        body: '`Run Now` on the agent’s card. The clock icon beside it opens the last five runs, with what the agent said and how many actions it took.',
        note: { tone: NOTE.good, label: 'Or on a schedule', text: 'Set an agent to Scheduled and pick a time, and it runs on its own — at that time where you are, through clock changes. A sweep runs every few minutes, so a 7am agent goes off between 7:00 and 7:05. If you type a schedule it cannot read, it takes the agent off its timer and tells you, rather than failing quietly every morning.' },
      },
      {
        title: 'Templates',
        body: 'The `Templates` tab has ready-made agents you can add in one click and then edit. It is the easier way in than starting from blank.',
      },
      {
        title: 'Sending things to other tools',
        body: 'Integrations → Webhooks. Give it a name and an `https` address, tick the things worth hearing about — a task created or finished, a goal moving, a habit logged, a journal entry written — and each one is posted to that address as it happens. Zapier, Make, or anything of your own.\n\nEvery delivery is signed, so your end can check it came from here; the `Copy secret` button gives you the key to check it with. A delivery that fails is retried with widening gaps and then given up on, rather than hammering an address that is not answering.',
        note: { tone: NOTE.good, label: 'What a journal entry sends', text: 'The title, the mood and the word count — never what you wrote. A webhook is a URL typed into a form, and sending the text of your journal to it because you once ticked a box is not a trade anybody knowingly makes.' },
      },
      {
        title: 'What it costs, and the thing to watch',
        body: 'Each run spends from your plan — a daily run allowance on Plus and Pro, credit on Pro Unlimited. Runs that fail part-way are still charged for the work they did.',
        note: { tone: NOTE.stop, label: 'If you run out', text: 'Hitting your daily limit, your credit, or your spending cap switches off every agent on the account, not just the one that ran. You get a notification, and you have to switch each one back on by hand from the Agents page.' },
      },
      {
        title: 'Deleting an agent',
        body: 'Its run history goes with it, and anything it was set to do stops.',
      },
    ],
  },

  {
    id: 'numbers',
    title: 'Dashboard & Analytics',
    lede: 'Where you land, and where the longer view lives.',
    entries: [
      {
        title: 'The Dashboard',
        body: 'Your greeting, today’s progress, four cards that each jump somewhere useful, a week of activity, how your goals balance across life areas, today’s schedule and what is coming up. Everything on it is a link — nothing is created or edited here.',
      },
      {
        title: 'Why “today’s tasks” is more than today',
        body: 'A task counts as today’s if it is due today, scheduled today, in progress, created today, *or overdue*. That last one matters: an overdue task from three weeks ago is still on today’s pile, which is honest but can hold the percentage down until you deal with it.',
      },
      {
        title: 'Life Balance',
        body: 'The orb — or bars, on a phone or a low-powered device — shows the average progress of your active goals in each life area. It measures *goal progress*, not time spent or effort.',
      },
      {
        title: 'Analytics',
        body: 'Four figures for the week, a year of the days you logged habits, your goals ranked by progress, and where your week’s hours go. The week runs Monday to Sunday.\n\nThere are no filters or date pickers here — it is a fixed view, not a tool to interrogate.',
      },
      {
        title: 'Where your week goes',
        body: 'Hours, from the two places this app actually holds a duration: how long your calendar events are, and the estimate in minutes on a task. A task with no estimate is not counted, and the chart says how many those are. If it is empty, nothing on your week has a duration attached yet.',
      },
      {
        title: 'Habit Score',
        body: 'Habit logs recorded, divided by how many you could have recorded so far this week. On a Monday the denominator is a single day, so one missed habit swings it hard. It settles as the week goes on.',
      },
    ],
  },

  {
    id: 'around',
    title: 'Getting around',
    lede: null,
    entries: [
      {
        title: 'On a computer',
        body: 'A sidebar down the left, grouped: Command (Dashboard, WISE Chat), Life Management (Tasks, Goals, Calendar), Intelligence (Agents, Memory, Analytics), Personal (Journal, Habits, Spiritual Journey), System (Integrations, Plans & billing, Handbook, Settings). The chevron at the top collapses it to icons.\n\nYour folders are indented under Tasks, with what is still open in each. Only the first eight fit; the rest are on the Tasks page. Collapsing the sidebar hides them — there is no room for names at that width.',
      },
      {
        title: 'On a phone',
        body: 'Five buttons along the bottom: `Chat`, `Home`, `Calendar`, `Journey`, `More`.',
        note: { tone: NOTE.good, label: 'Where are Tasks and Goals?', text: 'Under More, in a group called Doing. They are not on the bar — the four that are, are the ones you open a dozen times a day.' },
      },
      {
        title: 'The quick jump',
        body: '⌘K on a Mac or Ctrl+K on Windows opens a box you can type into. Type a page name to go there, or `New Task`, `New Goal`, `New Event` or `New Journal Entry` to land on that page with the form already open.\n\nThere is no button for it anywhere, so it is worth remembering. It is the only keyboard shortcut in the app, and it needs a keyboard, so it is effectively desktop-only.',
      },
      {
        title: 'The bar across the top',
        body: 'The page name and today’s date on the left; the WISE ask bar in the middle; then the theme switch, a sparkle for WISE suggestions, and the notifications bell. On a phone only the title and the bell remain — suggestions move into the `More` sheet.',
      },
      {
        title: 'Notifications',
        body: 'The bell shows what your reminders and agents want you to know. Clicking one marks it read and takes you where it points. There is a `Mark all as read` button. They cannot be deleted, and the newest fifty are kept.\n\nNew ones can take up to a minute to appear — the panel checks periodically rather than pushing live.',
      },
      {
        title: 'WISE suggestions',
        body: 'The sparkle beside the bell. Things WISE has noticed it could do — a goal with no tasks under it, for instance — left as a note rather than an interruption. Nothing in there has happened yet; you open it and decide.',
      },
    ],
  },

  {
    id: 'account',
    title: 'Account & plans',
    lede: null,
    entries: [
      {
        title: 'Signing in',
        body: 'Two ways: `Continue with Google`, or an email address and a password of at least eight characters. If you forget it, `Forgot your password?` emails a reset link.',
      },
      {
        title: 'Changing the theme',
        body: 'Settings → Appearance offers `Light`, `Dark` and `System`. The icon in the header flips between light and dark without ever landing on System.\n\nThe choice is saved in the browser you are using, not on your account — so it does not follow you to another device, and it resets if you clear site data.',
      },
      {
        title: 'Making WISE sound how you want',
        body: 'Settings → Your AI Assistant. Give it a different name, and pick a personality: `Balanced`, `Concise`, `Detailed`, `Coach` or `Friend`. These save the instant you click — no Save button needed.',
      },
      {
        title: 'Your life areas',
        body: 'Settings → Life areas. Six were made for you when you signed up — Work, Health, Learning, Finance, Family, Social — and this is where you rename them, change their colour or icon, add your own and remove the ones that do not fit.\n\nEdits save as you leave each field rather than behind a Save button. Names have to be different from each other, ignoring capitals. Removing one never deletes what was filed under it.',
      },
      {
        title: 'Your profile',
        body: 'Name, timezone, a short bio and whether your week starts on Monday or Sunday. **These four need the `Save Profile` button** — leave the page without pressing it and they are lost. Your avatar, by contrast, saves the moment you pick an image (under 5 MB).\n\nThe timezone matters more than it looks: it is how WISE knows what “today” means when you log a habit in the evening, and when a scheduled agent should run.',
      },
      {
        title: 'The four plans',
        body: [
          '- **Free** — everything you need to run your own life by hand: tasks, goals, habits, journal, calendar and your spiritual practice, none of them limited. WISE in small doses.',
          '- **Plus** — six times as many questions, agents, calendar sync, more texts in your library, and the ability to top up.',
          '- **Pro** — the frontier model (better reasoning, fewer mistakes) with far more of it, more agents, and webhooks.',
          '- **Pro Unlimited** — double the credit, and nothing stops when it runs low. Usage draws on credit rather than a monthly cap.',
          '',
          'The exact limits are compared side by side on the Plans page, and prices are shown there live. Yearly billing is only available through the Monthly/Yearly toggle on that page — the buttons in Settings are always monthly.',
        ].join('\n'),
      },
      {
        title: 'A quota and credit are different',
        body: 'A **quota** counts things: messages this month, agent runs today, documents imported this month. It resets on its own schedule. **Credit** is money, spent on the actual size of each request — a long conversation costs more than a short one. Free, Plus and Pro are counted; Pro Unlimited runs on credit.',
      },
      {
        title: 'Seeing what you have used',
        body: 'Settings → Plan & billing shows bars for messages this month, agent runs today and document imports this month, each turning amber as you approach the limit. On Pro Unlimited these are replaced by your credit balance and roughly how many days it will last.',
      },
      {
        title: 'A cap on what you can spend',
        body: 'On Pro Unlimited you can set a monthly spending limit, so a runaway agent cannot produce a bill you did not expect. You can raise it yourself; lowering it needs a word with support.',
      },
      {
        title: 'Changing or cancelling',
        body: 'Upgrading goes through Stripe’s checkout. Once you are paying, `Manage billing` in Settings opens Stripe’s own portal, which is where cancelling, downgrading and card changes happen. Cancel and you keep the plan until the end of the period you have paid for.',
      },
      {
        title: 'Deleting your account',
        body: 'Settings → Account → `How to delete` explains it. Deletion is handled by hand so nothing goes by accident: email from the address you signed up with. Everything goes, with no copy kept — cancel a paid plan first.',
      },
    ],
  },

  {
    id: 'gaps',
    title: 'Not working yet',
    lede: 'Things you can see on screen that do not do what they look like they do. Listed so you do not waste an afternoon wondering whether it is you.',
    entries: [
      {
        title: 'Google Calendar and Gmail',
        body: 'You can connect a Google account on the Integrations page, and there is a `Sync Google` button on the Calendar. Nothing is actually synced in either direction yet — no events are pulled in and none are pushed out.',
      },
      {
        title: 'Slack, Discord, Notion, Todoist',
        body: 'Three are marked `Coming soon` and cannot be pressed. Slack can be pressed but has nothing behind it.',
      },
      {
        title: 'The habit reminder time',
        body: 'It only appears while `Daily briefing` is switched on, even though habit reminders are their own setting.',
      },
      {
        title: '“Remind me” in Journey → Rhythm',
        body: 'It does not send a notification. It puts a marker on your calendar at the time you chose.',
      },
      {
        title: 'Terms and Privacy links on the sign-up screen',
        body: 'They open a tab that goes nowhere. There are no such pages.',
      },
    ],
  },
]

/** The questions people actually arrive with, and the search that answers each. */
export const HOW_DO_I = [
  { label: 'add a task', query: 'new task title required' },
  { label: 'break a goal into tasks', query: 'milestone into tasks' },
  { label: 'organise my tasks into folders', query: 'putting tasks in' },
  { label: 'find something I already finished', query: 'where finished tasks go' },
  { label: 'split a folder into stages', query: 'breaking a folder into sections' },
  { label: 'know if I want a folder or a life area', query: 'folder or life area' },
  { label: 'see what’s on today', query: 'today schedule' },
  { label: 'track a habit', query: 'marking one done tap' },
  { label: 'write in my journal', query: 'writing an entry' },
  { label: 'get WISE to do things for me', query: 'what it can change' },
  { label: 'stop it deleting the wrong thing', query: 'before it destroys anything' },
  { label: 'see what WISE remembers', query: 'what memory is for' },
  { label: 'import a Bible or other text', query: 'three ways to import' },
  { label: 'share a path with someone', query: 'sharing a path' },
  { label: 'run something every morning', query: 'running one schedule' },
  { label: 'change the theme', query: 'changing the theme' },
]

/**
 * Everything an entry can be matched on, lower-cased once.
 *
 * Built here rather than in the component so the page does not rebuild it on
 * every keystroke — the whole handbook is a few hundred entries of prose and
 * re-lowercasing all of it per character typed is the difference between a
 * search that feels instant and one that does not.
 */
export const SEARCH_INDEX = CHAPTERS.flatMap((chapter) =>
  chapter.entries.map((entry, i) => ({
    chapterId: chapter.id,
    index: i,
    text: [
      chapter.title,
      entry.title,
      entry.body,
      entry.note?.label,
      entry.note?.text,
    ].filter(Boolean).join(' ').toLowerCase(),
  }))
)
