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

The window is a frameless 360px card — 6px black border, 28px corners, a warm
gradient strip across the top — always on top, on a transparent window with no
native shadow. Everything inside the card is opaque: no blur, no animation.
Inter is bundled locally, so the UI makes no network request of any kind. It
opens at the top right of your primary display with a 16px margin, and
remembers wherever you drag it afterwards. Its height follows the content, up
to 60% of the screen, and the list scrolls inside past that.

- Drag it by the gradient strip, hit **Done** at its right to hide it.
- One **Add/Edit Task** pill at the bottom right opens the panel: type to add,
  double-click a task to rename it, ✕ deletes it. Up next rows stay read-only.
- **Ctrl+Alt+T** or a tray click shows and hides it.
- The tray menu has *Rebuild from GPS file*, *Open data folder* and *Quit*.
- It launches at login with `--hidden`, so it starts in the tray and waits for
  you rather than popping up over your desktop.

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
| `gps\YYYY-MM.md` | **the source of truth**: the month's Goals, Priorities and Steps |
| `recurring.json` | daily blocks by weekday (learning slot, LeetCode, project work, outreach, shadowing, weekly review) |
| `today\YYYY-MM-DD.json` | the generated day list; checkbox state saves here |
| `weeks\YYYY-Www.json` | a week's plan as `/plan-week` recorded it |

The widget reads the GPS markdown directly, parsing lines of this shape:

```
- [ ] T-001 | Choose the RAG project domain | due: 2026-11-17 | P2 | ai | link: https://...
```

Priority, track and link are each optional. A task with a link shows a small ↗
on its right that opens it in your default browser; **only https links are
accepted**, and anything else in the file is ignored. Recurring blocks can
carry a link too, set in `recurring.json`.

Links you paste in the widget go to `data\overrides.json`, keyed by item id
(`gps:T-002`, `recurring:leetcode`), never into the GPS file — so rewriting or
regenerating the plan cannot lose them. A pasted link wins over the file's.

The daily interview prep block shows today's question from the GPS file's
**INTERVIEW PREP ROTATION** section (`- YYYY-MM-DD | TYPE | question`), with
the type as a small grey label beside the duration. A date with no entry of
its own falls back to that weekday's type from the section's "Weekday types:"
line.

**Today** = the recurring blocks for that weekday + every GPS task due today +
every earlier GPS task still open. Overdue ones sort to the top in red with a
"3d late" chip. **Up next** below it lists GPS tasks due in the next two days.
Both sort by due date, then priority, and each GPS task carries a due-date chip
and its P1-P5 tag.

Checking a task saves to `today\YYYY-MM-DD.json` **and** ticks `- [x]` on its
line in the GPS file, so it is still done after a restart and still done
tomorrow. Unticking it reverses both. A task ticked today stays on the list,
struck through, until the day rolls over.

Editing any of these files updates the widget within a second (chokidar, native
filesystem events, no polling). Checklist lines in the GPS file that do not
parse are counted at the bottom of the widget rather than skipped silently.

Tasks you add in the widget live only in that day's file, so they never
disappear when the list is rebuilt.

## Battery

- One timer in the UI: the clock, aligned to the minute, running only while the
  window is visible. Hidden window, no timer.
- `backgroundThrottling` left on, no continuous animations, no network calls,
  devtools off in a packaged build.
- File watching uses native OS events, never polling.
- Single instance only; a second launch just shows the window already running.

## Planning the week

In Claude Code, from this folder:

```
/plan-week            # current week
/plan-week 2026-W48   # a specific week
```

Both commands live in `.claude\commands\`.

`/plan-week` reads the monthly GPS file and last week's results, writes the new weekly
file with a deadline on every task, carries slipped items forward with a note,
and flags anything it could not place instead of dropping it.

```
/review-week            # the seven days just gone
/review-week 2026-W47   # a specific week
```

`/review-week` reads the last seven day files and the GPS file and writes
`data\reports\YYYY-Www.md`: what was done, what was not (with overdue marked),
counts per track and per weekday, and anything that moved or was dropped. It
reports what the files show and nothing else: no scoring, no advice.
