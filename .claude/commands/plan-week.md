---
description: Plan the coming week from the monthly GPS file and last week's results
allowed-tools: Bash, Read, Write, Edit, Glob, Grep
argument-hint: "[week key, e.g. 2026-W48 — defaults to the current week]"
---

# /plan-week

Write the weekly task file for a week, from the monthly GPS plan and from what
actually happened last week. Nothing is ever dropped silently.

Target week: **$ARGUMENTS** (empty means the current ISO week).

## Where the data lives

All paths are under the data root `%USERPROFILE%\gps-widget\data`
(PowerShell: `$env:USERPROFILE\gps-widget\data`). Use `path.join`-style joins,
never hardcoded slashes, in any script you write.

| File | Meaning |
| --- | --- |
| `gps\YYYY-MM.md` | the month's Goals, Priorities and Steps — the source of truth, and what the widget reads |
| `weeks\YYYY-Www.json` | one week's tasks, each with a deadline — a planning record |
| `today\YYYY-MM-DD.json` | a day's generated checklist with checkbox state |
| `recurring.json` | daily blocks by weekday — **not** your concern here |

The widget builds its list from `gps\YYYY-MM.md` directly, and ticks a task's
checkbox there when it is checked off. So a deadline you change only in the
weekly file is a deadline the widget will never see: **every change of
deadline, and every new task, must be written into the GPS file too.** The
weekly file is the record of the plan; the GPS file is the plan.

Recurring daily blocks belong to `recurring.json` and the widget adds them
itself. Never copy them into a weekly file.

## Steps

1. **Work out the dates.** Resolve the target week key (ISO weeks, Monday
   start), its Monday and Sunday, the previous week key, and today's date. Get
   these from a command rather than mental arithmetic, e.g.:

   ```powershell
   Get-Date -Format "yyyy-MM-dd dddd"
   ```

   and derive the ISO week with
   `[System.Globalization.ISOWeek]::GetWeekOfYear([datetime]'YYYY-MM-DD')`.

2. **Read the month's GPS file** for the month the target week starts in (read
   both months if the week straddles a month boundary). Parse every task line:

   ```
   - [ ] ID | task | due: YYYY-MM-DD | P1-P5 | track | link: URL (optional)
   ```

   The trailing `link:` is optional and https only. **Keep it**: when you
   rewrite a line, carry its link across unchanged.

   A checked box (`- [x]`) means done. Collect the task lines whose `due` falls
   inside the target week, plus anything under a heading for that week.

3. **Read last week's results**: `weeks\<previous week>.json` plus every
   `today\*.json` whose date falls in that week. For each of last week's tasks
   decide one of:
   - **done** — marked done in the weekly file or checked in a day file;
   - **slipped** — still open, deadline inside last week;
   - **open** — still open, deadline in the future.

   If the previous weekly file does not exist, say so plainly and carry on with
   the GPS file alone.

4. **Build the new weekly file, and update the GPS file to match.** Carry every
   slipped item forward with a new deadline inside the target week, keeping its
   original ID and adding a note that says where it slipped from (`"slipped
   from 2026-W47, was due 2026-11-19"`). Edit that task's `due:` on its line in
   `gps\YYYY-MM.md` to the new date, so the widget shows it on the right day.
   Then add the GPS tasks for the target week. Rules:
   - **Every task has a `due` inside the target week.** No deadline, no task —
     if the GPS file leaves one out, pick the most sensible day, say in the
     summary that you chose it, and flag it.
   - Keep the IDs from the GPS file. New tasks you create get fresh IDs in the
     same series that are not already used this month.
   - Respect the priority order in the GPS file: load P1 and P2 work earlier in
     the week, and put P5 items where they will not crowd out P1.
   - Honour the fixed weekly commitments (shadowing days, weekly review,
     Planno's cap) — do not schedule heavy work against them.
   - Do not invent work that is not traceable to the GPS file, a slipped item,
     or something the user said in this conversation.

5. **Flag, never drop.** Everything that does not become a task in the new week
   goes into `flagged[]` with a reason: items slipped more than once, items
   whose deadline has passed and are no longer reachable, anything under
   "NEEDS MY INPUT", and anything ambiguous. If an item is dropped on purpose,
   it still appears here with the reason.

6. **Write** `weeks\<target week>.json` in this shape, with 2-space indent:

   ```json
   {
     "week": "2026-W48",
     "start": "2026-11-23",
     "end": "2026-11-29",
     "source": "data/gps/2026-11.md (STEPS: WEEK 48) + carryover from 2026-W47",
     "tasks": [
       {
         "id": "T-021",
         "text": "Application skill v1 built",
         "due": "2026-11-24",
         "priority": "P1",
         "track": "job",
         "note": "optional, e.g. slipped from 2026-W47"
       }
     ],
     "flagged": [{ "id": "T-009", "text": "Post YouTube video", "reason": "slipped twice" }],
     "notes": ["anything the user should know about this plan"]
   }
   ```

   If the file already exists, read it first and preserve any `done: true`
   flags; never clobber recorded results. Ask before overwriting a file that
   already has completed tasks in it.

7. **Tick off the GPS file**: for each task finished last week, change `- [ ]`
   to `- [x]` on its line in `gps\YYYY-MM.md`. (The widget already ticks tasks
   it checked off, so most of these will be done.) A task you add for the new
   week goes into that month's file as a task line in the same format, under
   the right week heading. Change nothing else in that file.

8. **Report back in chat** (not in the file), short and concrete:
   - counts: done / slipped / carried / new;
   - the carried-over items with their old and new deadlines;
   - everything in `flagged[]` with its reason;
   - any deadline you chose yourself;
   - the open questions from "NEEDS MY INPUT" that are still unanswered.

## Rules

- Plain files only. No database, no network calls.
- Never silently drop, merge or reword a task from the GPS file.
- Never invent results. If you cannot tell whether something was done, mark it
  slipped and say that the evidence was missing.
- Keep the weekly file small and readable; the widget reads it every day.
