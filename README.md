# GPS Widget

A small always-on-top "Things to do Today" widget for Windows, driven entirely
by plain files. No database and no accounts.

Your plan never leaves your PC, and nothing about it is ever uploaded. The
widget talks to the network in exactly three places, all of them visible:
[phone access](#phone-access), which serves your own phone on your own Wi-Fi
and is off by default; a one-off download of the [speech model](#voice-notes)
from Hugging Face, if you ask for it; and an [update check](#updates) against
this repo's releases. [Voice notes](#voice-notes) are transcribed on your own
PC, so your speech never leaves it either.

## Using this yourself

Nothing here is specific to one person: the plan, the colours, the title, the
hotkey and the pet all live in files under your own user folder, and the repo
ships a blank template rather than somebody else's goals.

```powershell
git clone <this repo> gps-widget
cd gps-widget
npm install
npm start           # build + run
npm run fetch:model # the speech model, ~640 MB — development only, optional
npm run dist        # a real installer in .\release (NSIS, per-user, no admin)
npm run release     # the same, published to GitHub Releases
```

The installer is about **70 MB**. The speech model is not in it: it is ~640 MB,
and only the **Record** button needs it, so the app offers to fetch it the
first time you turn voice notes on (⚙ → **Voice notes** → **Download the speech
model**). It lands in your data folder, is checked against the hash Hugging
Face publishes as it arrives, and survives app updates. Everything else about
voice notes works without it: <kbd>Win</kbd>+<kbd>H</kbd> is Windows' own voice
typing, and your phone's keyboard has dictation of its own.

`npm run fetch:model` is only for development — it puts the model in
`.\models\speech`, where a `npm run dev` build looks for it, so you can test
**Record** without going through the panel. It is deliberately not part of
`npm run dist`.

On the first run it creates `%USERPROFILE%\gps-widget\data`, copies the
template plan into `gps\<this month>.md` and writes a `settings.json` you can
edit. Your own files are never overwritten afterwards, by an update or by
anything else. Launch-at-login is **off** until you turn it on in
`settings.json`.

`npm run dist` has no app icon of its own yet — `assets\` only holds the tray
image, so the installer and window use Electron's default until an
`assets\icon.ico` is added and named under `build.win.icon`.

## Updates

The widget checks GitHub for a newer release 30 seconds after it starts and
every six hours after that, and shows what it found at the bottom of the
Settings panel. It never downloads or installs anything on its own: a widget
that launches with Windows should not decide by itself to spend your bandwidth
or close itself while you are reading your plan. An update replaces the app
only — your plan, settings and downloaded model all live in the data folder and
are not touched.

To publish one, bump `version` in `package.json` and run:

```powershell
$env:GH_TOKEN = "<a token with repo scope>"
npm run release
```

That uploads the installer **and `latest.yml`** to a draft GitHub release;
publish the draft and running copies will see it on their next check. Without
`latest.yml` nothing is detected, which is the usual reason an update appears
to do nothing.

The installer is not code-signed, so Windows SmartScreen will warn about it —
yours and everyone else's. Until there is a certificate, whoever installs it
has to click **More info → Run anyway**, and that is worth saying out loud
rather than letting them think it is malware.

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
| `mobile.enabled` | `false` | serve the phone page on your network — see below |
| `mobile.port` | `7373` | the port it listens on, 1024–65535 |

## Phone access

Off until you ask for it. With it on, the widget serves a small page to your
phone: today's list, and ticking it off. Everything else — adding, editing,
the settings, the pet — stays on the card, where the files are.

⚙ → **Phone access** → **Copy link**, then open that link on your phone. Add it
to the home screen and it opens full-screen with its own icon.

- **Your plan does not leave this PC.** The phone reads it over your own
  network; nothing is uploaded and there is no account anywhere.
- **It works while this PC is awake and on the same Wi-Fi.** Asleep, or on
  mobile data, the page says so rather than showing you a stale list.
- **The link holds the key** — treat it like a password. Anything on your
  network that has it can see and tick your list. **New key** in the panel
  locks every phone out until it opens the new link.
- Windows asks about the firewall the first time it starts. Allow it on
  **private networks**; it does not need public ones.
- A tick from the phone goes through exactly the same code as a tick on the
  card: a task from your plan is written back into `gps/YYYY-MM.md`, and a
  recurring block into the day file. Both cards update within a second.

## Voice notes

Off until you ask for it. With it on, you can talk instead of typing: 🎤 in the
header strip opens a box, you dictate into it, and the widget turns what you
said into tasks you go through one at a time.

**There is nothing to set up and nothing to sign up for.** There are two ways
to get words into the box, and neither one leaves the machine:

- **Record** — the widget listens, and transcribes it here, on your PC, with
  NVIDIA's Parakeet model, which ships inside the installer. The first
  recording takes a second or two longer while the model loads; after that a
  sentence comes back in well under a second. The microphone is opened only
  while you are recording.

  The model is loaded on the first recording, not at startup, and released
  three minutes after the last one. It needs about 800 MB while loaded, so
  holding it permanently would be rude on a widget that otherwise idles under
  100 MB; reloading costs a few seconds, which is why it waits a few minutes
  rather than dropping it the moment you stop talking.

  **On accents.** The model was chosen by measuring accented speech rather than
  by reputation, because getting this wrong is not obvious — it is not that the
  widget fails, it is that the task comes out quietly wrong. On the same
  German-accented sentence, Whisper's English-only `base.en` lost both the due
  date and the urgency, so the task was saved with neither; multilingual
  `base`, at the same size, kept both; `small` was better again but seven times
  slower; Parakeet got every word but one, and was the fastest of all of them.
  English-only models are trained almost entirely on native English and it
  shows. Most of the installer's size is this model, and that is a deliberate
  trade.
- **<kbd>Win</kbd>+<kbd>H</kbd>** — Windows' own voice typing, if you prefer
  it, or if you would rather the widget never asked for a microphone at all.
  On the phone, the mic on your keyboard does the same job.

Either way the words land in the box first, so you can fix a mishearing before
it becomes a task. Nothing is uploaded and nothing is downloaded at runtime.
What the widget does next is the part dictation does not:

1. **The filler words come out.** `um`, `uh`, `like`, `you know`, `basically`,
   a stutter repeated twice — all dropped.
2. **It is split into separate tasks**, at sentence ends and at the words that
   join two of them (`and then`, `also`, `after that`). The run-up goes too:
   "I need to email Dana" becomes "Email Dana".
3. **A date or an urgency you said is lifted out.** "tomorrow", "by Friday",
   "end of the month", "in two days" become a due date; "urgent", "high
   priority", "no rush" become P1, P2 and P4. The words are taken out of the
   task text, and the card shows what it heard them from.
4. **Then it asks.** One card per task: the wording (editable), *When is it
   due?* and *How urgent?*, then **Add task** or **Skip**. Nothing is written
   until you answer — a misheard "Friday" costs you a tap, not a wrong task.

So "um, so I need to, like, email Dana about the visa tomorrow, and also book
the dentist, that one's urgent" arrives as two tasks: *Email Dana about the
visa*, due tomorrow, and *Book the dentist* at P1 — each waiting for you to
confirm it.

A task you keep goes in through the same path as **Add/Edit Task**: with a date
it becomes a real line in `gps\YYYY-MM.md`, without one it is for today only.

### From the phone

The phone page gets the same button, and the notes you dictate are **kept on the
phone until it can reach the PC** — so you can talk on the bus and they arrive
when you are back on your Wi-Fi. The page says how many are waiting.

The review itself happens on the card: that is where your plan files are, and
where there is room for the questions. Sit down, and the card opens on them.

### Settings

```json
"voice": { "enabled": false, "maxCharacters": 4000 }
```

`maxCharacters` caps one dictation. Notes wait in `data\voice` as one small
JSON file each, and are deleted once you have been through them.

## Reminders

Every timed block in your plan already carries a clock time — `09:00-09:15` for
outreach, `13:00-14:30` for the learning slot. Reminders turn those into
desktop notifications, and send one summary of the day each morning.

Unlike phone access and voice notes, this is **on by default**. Those two are
off until you ask because each opens a way in, a socket or a microphone; a
reminder only goes out, so the reason to keep them shut does not apply here.
⚙ → *Reminders* turns it off, or changes any of it:

```json
"reminders": {
  "enabled": true,
  "leadMinutes": 5,
  "blocks": true,
  "digest": true,
  "digestAt": "08:00"
}
```

`leadMinutes` is how far ahead of a block to speak up; `0` means on the dot.
`blocks` covers the per-block nudges and `digest` the morning summary, each
able to run without the other.

Some deliberate quiet:

- **A block you have already ticked off says nothing.** Nagging about finished
  work is how people come to turn reminders off.
- **A block missed while the PC was asleep is not announced hours late.** If
  the machine wakes at two in the afternoon, the nine o'clock block is long
  gone and a toast for it is just noise. The cutoff is ten minutes, slightly
  under the shortest block in the plan, so you only hear about a block while
  there is still time to start it.
- **The morning summary is the exception, and does arrive late.** It describes
  the whole day rather than one moment, so switching the PC on at ten still
  tells you what the day holds.
- **A block with no time of its own stays quiet** — the interview question of
  the day is "inside the learning slot", and the plan does not say when that
  is, so it appears only in the summary.

What has already been sent today is kept in `reminders-sent.json` in the app's
own folder, not in `data`: it is bookkeeping rather than part of the plan, and
it is what stops a restart from repeating the morning summary.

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
npm run typecheck  # main, card and phone page
```

Three builds come out of `npm run build`: `dist\main` (the Electron main
process), `dist\renderer` (the card) and `dist\mobile` (the phone page,
served only when phone access is on).

The window is a frameless 360px card — 6px black border, 28px corners, a warm
gradient strip across the top — always on top, on a transparent window with no
native shadow. Everything inside the card is opaque: no blur, no animation.
Inter is bundled locally, so the card makes no network request of any kind. It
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
| `mobile.json` | the phone-access key, made on first use — see [Phone access](#phone-access) |
| `voice\` | dictated notes waiting to be reviewed, one `.json` each — see [Voice notes](#voice-notes) |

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
- Phone access, when it is on, is one idle socket: the page is pushed changes
  rather than polling for them, and the heartbeat is one comment every 25
  seconds. With it off — the default — no socket is opened at all.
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
