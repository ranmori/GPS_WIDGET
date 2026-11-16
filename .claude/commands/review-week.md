---
description: Report what the last 7 days of day files actually show, with no scoring
allowed-tools: Bash, Read, Write, Glob, Grep
argument-hint: "[week key, e.g. 2026-W47 — defaults to the week just gone]"
---

# /review-week

Write a factual record of the last seven days from the files. **Report only
what the files show.** No opinions, no scoring, no praise, no advice, no
guessing at why something did not happen. If the files do not say, the report
says the files do not say.

Target week: **$ARGUMENTS** (empty means the seven days ending today).

## Inputs

Under the data root `%USERPROFILE%\gps-widget\data`
(PowerShell: `$env:USERPROFILE\gps-widget\data`), joined with `path.join`-style
joins, never hardcoded slashes:

- `today\YYYY-MM-DD.json` for each of the seven days in range — the record of
  what was on the list and what was checked;
- `gps\YYYY-MM.md` for the month(s) the week falls in — the plan, its `due:`
  dates and its `- [x]` boxes;
- `weeks\YYYY-Www.json` if it exists — what `/plan-week` intended.

A day file looks like this:

```json
{
  "date": "2026-11-18",
  "items": [
    { "id": "gps:T-003", "text": "...", "done": true, "source": "gps",
      "sourceId": "T-003", "due": "2026-11-18", "priority": "P5",
      "track": "tooling", "overdue": false },
    { "id": "recurring:leetcode", "text": "...", "done": false,
      "source": "recurring", "sourceId": "leetcode", "minutes": 60 }
  ],
  "upNext": []
}
```

`items` is what was planned for that day. **Ignore `upNext`** — those tasks
were not due yet and do not count as planned. A missing day file means no list
existed that day; say so, and leave that day out of the denominators.

## Output

Write `reports\YYYY-Www.md` (create the `reports` folder if it is not there),
in this shape:

```markdown
# Week review: 2026-W47 (Mon 16 Nov to Sun 22 Nov 2026)

Generated from 7 day files and data/gps/2026-11.md on 2026-11-23.

## Done
| ID | Task | Due | Checked on |
| --- | --- | --- | --- |
| T-003 | Widget MVP working | 2026-11-18 | 2026-11-18 |

## Not done
| ID | Task | Due | Status |
| --- | --- | --- | --- |
| T-011 | Send 5 job applications | 2026-11-22 | overdue by 1 day |

## Counts
Tasks: 9 done of 15 planned.

| Track | Done | Planned |
| --- | --- | --- |
| job | 1 | 3 |

Recurring blocks:

| Weekday | Done | Planned |
| --- | --- | --- |
| Mon 16 Nov | 3 | 5 |

## Moved or dropped
- T-009 appeared on 2026-11-21, was not checked, and its due date in the GPS
  file is now 2026-11-28.
```

Rules for each section:

1. **Done** — every task checked off in a day file during the week: its ID
   (`sourceId`, or "—" for a task added by hand in the widget), its text, its
   due date, and the date of the day file it was checked in. If a task shows
   checked on more than one day, give the earliest and say so in a footnote.
2. **Not done** — every task that appeared in a day file in range and was never
   checked in any of them. Mark it `overdue by N days` when the due date is
   before the end of the week, using the GPS file's current `due:` for that ID;
   otherwise `due <date>`. A recurring block that was never checked on a day it
   appeared belongs here too, grouped as one line per block with the dates.
3. **Counts** — tasks done against planned for the week, then the same split by
   `track` (job, ai, oss, interview, visibility, admin, tooling, review, and any
   other track that appears — never invent a track that no task carries), then
   recurring blocks done against planned per weekday. Planned means it appeared
   in that day's `items`. A task that appeared on several days counts once in
   the task totals, on the first day it appeared.
4. **Moved or dropped** — tasks that appeared in a day file in range, were never
   checked, and either no longer appear in the GPS file at all, or now carry a
   `due:` later than the end of the week. One line each: what it was, when it
   was last on a list, and where its deadline is now. If there are none, write
   "None." Do not speculate about the cause.

## Finishing

- Print the full path of the file you wrote, on its own line.
- Say in one line how many day files you found and whether any were missing.
- If a file could not be read or parsed, name it and carry on with the rest.
- Change nothing else: this command only reads the data and writes its report.
