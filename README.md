# GPS Widget

A small always-on-top "Things to do Today" widget for Windows, driven entirely
by plain files. No database, no accounts, no network calls.

## Running it

```powershell
cd C:\widgets
npm install      # once
npm start        # build + run
npm run dev      # vite dev server + electron, hot reload for the UI
```

The window is frameless and transparent: drag it by the header, hit **Done** to
hide it, and click the tray icon to bring it back. The tray menu also has
*Rebuild today from files*, *Open data folder* and *Quit*. It registers itself
to launch at login on first run.

To get a real installed app (so launch-at-login points at an .exe rather than
`electron.exe`):

```powershell
npm run pack     # unpacked build in .\release
```

## The data

Everything lives in `%USERPROFILE%\gps-widget\data`, copied from this repo's
`data\` folder on first run (existing files are never overwritten):

| File | What it holds |
| --- | --- |
| `gps\YYYY-MM.md` | the month's Goals, Priorities and Steps, each step with a deadline |
| `weeks\YYYY-Www.json` | that week's tasks, each with a deadline |
| `recurring.json` | daily blocks by weekday (learning slot, LeetCode, project work, outreach, shadowing, weekly review) |
| `today\YYYY-MM-DD.json` | the generated day list; checkbox state saves here |

Today's list = the recurring blocks for that weekday + this week's tasks due
today or overdue. Overdue items sort to the top and are marked. Editing any of
these files updates the widget within a second; checking off a weekly task also
marks it done in the weekly file, which is what `/plan-week` reads later.

Tasks you add in the widget live only in that day's file, so they never
disappear when the list is rebuilt.

## Planning the week

In Claude Code, from this folder:

```
/plan-week            # current week
/plan-week 2026-W48   # a specific week
```

It reads the monthly GPS file and last week's results, writes the new weekly
file with a deadline on every task, carries slipped items forward with a note,
and flags anything it could not place instead of dropping it.
