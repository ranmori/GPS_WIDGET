# GPS Widget

A small always-on-top "Things to do Today" widget for Windows, driven entirely
by plain files. No database, no accounts, no network calls.

## Using this yourself

Nothing here is specific to one person: the plan, the colours, the title, the
hotkey and the pet all live in files under your own user folder, and the repo
ships a blank template rather than somebody else's goals.

```powershell
git clone <this repo> gps-widget
cd gps-widget
npm install
npm start        # build + run
npm run dist     # a real installer in .\release (NSIS, per-user, no admin)
```

On the first run it creates `%USERPROFILE%\gps-widget\data`, copies the
template plan into `gps\<this month>.md` and writes a `settings.json` you can
edit. Your own files are never overwritten afterwards, by an update or by
anything else. Launch-at-login is **off** until you turn it on in
`settings.json`.

`npm run dist` has no app icon of its own yet — `assets\` only holds the tray
image, so the installer and window use Electron's default until an
`assets\icon.ico` is added and named under `build.win.icon`.

## Make it yours without opening a file

Everything below can be done from the card itself, for anyone who would rather
not edit JSON:

- **⚙ in the header strip** (or tray → *Settings…*) opens the Settings panel:
  title, pet picture, pet size and shape, five colour themes or your own two
  colours, card width, hotkey, start with Windows, keep on top.
- **Drag a picture onto the card** to set the pet. *Choose picture…* in the
  panel does the same through a file dialog, and *Remove* brings Pip back.
- **Add/Edit Task → Due** gives a task a date. A dated task is written into
  your plan file as a real task, so it is still there tomorrow and shows up on
  the day it is due; with no date it is just for today and goes at midnight.
  The panel says which of the two just happened.
- Renaming, rescheduling or deleting a task from your plan changes the plan
  file itself, so the change sticks instead of reappearing at the next rebuild.

The panel writes the same `settings.json` and the same `gps\YYYY-MM.md` you
would edit by hand, and it follows your edits to those files live — neither
one is a second copy of the truth.

## Settings

`%USERPROFILE%\gps-widget\data\settings.json` — tray → *Open settings file*,
or the ⚙ panel above.
Every field applies within a second of saving; nothing needs a rebuild or a
restart. A field that does not make sense is ignored, the default is used, and
the card says so at the bottom (hover it for the reason).

| Field | Default | What it does |
| --- | --- | --- |
| `title` | `Things to do Today` | the heading, the window title and the tray menu |
| `toggleShortcut` | `Control+Alt+T` | the global hotkey ([Electron accelerator](https://www.electronjs.org/docs/latest/api/accelerator) form, e.g. `Alt+Shift+Space`) |
| `cardWidth` | `360` | card width in px, 280–560 |
| `maxHeightPercent` | `60` | height cap as a share of your screen, 30–95; the list scrolls past it |
| `launchAtLogin` | `false` | add or remove the startup entry (it starts hidden in the tray) |
| `alwaysOnTop` | `false` | keep the card over other windows; the tray checkbox toggles it for this session |
| `theme.accentFrom` / `accentTo` | `#c2410c` / `#f0883a` | the two main colours of the header gradient |
| `theme.stripFrom` / `stripTo` | `#5a1408` / `#3a1208` | the dark ends of that gradient |
| `theme.cardBg`, `theme.text`, `theme.border` | `#1c1c1e`, `#fff`, `#000` | the card body, its text, and the 6px border |
| `pet.enabled` | `true` | `false` hides the pet entirely |
| `pet.name` | `Pip` | used in the pet's tooltip |
| `pet.size` | `26` | pet size in px, 16–64 |
| `pet.shape` | `natural` | `natural` shows all of your picture; `circle` crops it to a round badge |

## Your own pet picture

Drag a picture onto the card, or use ⚙ → *Choose picture…*. By hand: put an
image in `%USERPROFILE%\gps-widget\data\pet\` — tray → *Open pet folder*, or
in one line:

```powershell
copy "C:\path\to\your-image.png" "$env:USERPROFILE\gps-widget\data\pet\pet.png"
```

It appears within a second. No rebuild, no restart. Delete the file and Pip,
the built-in cat, comes back.

- `pet.png` is used for every mood. Add `idle.png`, `pleased.png` or
  `delighted.png` to vary it with the day's progress — each one overrides
  `pet.png` for that mood only.
- `.png`, `.jpg`, `.jpeg`, `.webp` and `.svg` work, up to 2 MB. Anything
  larger is refused and said so in the card.
- It is drawn at `pet.size`, whole by default; set `pet.shape` to `circle`
  (⚙ → *Circle*) to crop a square photo into a round badge instead.
- Use a still image. An animated GIF loops forever and keeps the compositor
  awake, which is the one thing this widget is built to avoid.

## Running it from the checkout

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
to 60% of the screen (`maxHeightPercent`), and the list scrolls inside past
that. The width, the colours and the title come from `settings.json`.

- Drag it by the gradient strip, hit **Done** at its right to hide it.
- **Pip**, a 26px cat beside the count, follows the day: flat-mouthed while
  nothing is ticked, smiling once something is, eyes happily shut when the
  list is clear. Every time you tick a task off, Pip does one small hop. Drop
  your own picture in `data\pet\` and it takes Pip's place.
- One **Add/Edit Task** pill at the bottom right opens the panel: type to add,
  double-click a task to rename it, ✕ deletes it. Up next rows stay read-only.
- **Ctrl+Alt+T** (`toggleShortcut`) or a tray click shows and hides it.
- The tray menu has *Settings…*, *Rebuild from GPS file*, *Open data folder*,
  *Open settings file*, *Open pet folder* and *Quit*.
- With `launchAtLogin` on it starts at login with `--hidden`, so it waits in
  the tray rather than popping up over your desktop.

To get a real installed app (so launch-at-login points at an .exe rather than
`electron.exe`):

```powershell
npm run pack     # unpacked build in .\release
npm run dist     # installer in .\release
```

`scripts\ensure-widget.ps1` is optional, and only for running out of the
checkout: it restarts the widget on unlock or resume if it has stopped, which
an installed build does not need.

## The data

Everything lives in `%USERPROFILE%\gps-widget\data`, copied from this repo's
`seed\` folder on first run (existing files are never overwritten). That
folder is yours: it is not in git, and the repo only ever ships the blank
template in `seed\`.

| File | What it holds |
| --- | --- |
| `gps\YYYY-MM.md` | **the source of truth**: the month's Goals, Priorities and Steps |
| `settings.json` | title, hotkey, width, colours, pet — see [Settings](#settings) |
| `pet\` | your own pet picture, if you want one |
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
- The pet is inline SVG with no sprite sheet or font behind it — or one still
  image you chose, read once and handed over as a data URL — and it has no
  timer of its own: its mood is derived from the list on render. The only
  motion is a single 620ms hop played when the done count goes up — one
  iteration, never `infinite`, so the compositor does its work and goes back
  to sleep. It idles as a still drawing, and Windows' "show animations off"
  (`prefers-reduced-motion`) drops the hop entirely.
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
