import fs from 'fs';
import path from 'path';
import type { Settings, VoiceNote } from '../shared/types';
import { voiceDir } from './paths';
import { draftsFrom } from '../shared/voicetext';

/**
 * Voice notes, on the main-process side.
 *
 * There is no speech engine here and no audio: the phone's keyboard and
 * Windows' own voice typing do the listening, so what reaches this file is
 * already text. All that is left is to keep it until it has been reviewed —
 * which matters because a note dictated on the bus has to survive until you
 * are back at the PC — and to work out what tasks it suggests.
 *
 * A note is one small JSON file in data\voice. It is deleted when you have
 * been through it.
 */

/** Dictation is cheap to store, but a runaway paste should not land here. */
const HARD_LIMIT = 20_000;

const notePath = (id: string) => path.join(voiceDir(), `${id}.json`);

/** A sortable, filename-safe stamp: 2026-12-20T143005. */
export function stampFor(at: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  );
}

/**
 * Only our own stamps, so nothing else in the folder is ever opened. An id
 * arrives from the renderer and from the phone, so it is never pasted into a
 * path without passing this first.
 */
const ID_RE = /^\d{4}-\d{2}-\d{2}T\d{6}(?:-\d{1,2})?$/;

function readNote(id: string): VoiceNote | null {
  try {
    const note = JSON.parse(fs.readFileSync(notePath(id), 'utf8')) as VoiceNote;
    return note && typeof note.id === 'string' ? note : null;
  } catch {
    return null;
  }
}

function writeNote(note: VoiceNote): VoiceNote {
  fs.mkdirSync(voiceDir(), { recursive: true });
  const file = notePath(note.id);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(note, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  return note;
}

/** Every note still waiting, oldest first — the order they were said in. */
export function listNotes(): VoiceNote[] {
  const dir = voiceDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => readNote(name.slice(0, -'.json'.length)))
    .filter((note): note is VoiceNote => Boolean(note))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** How many notes are waiting to be looked at, for the card's badge. */
export const pendingCount = (): number => listNotes().length;

/**
 * Take something dictated, work out the tasks it suggests, and keep it until
 * it has been reviewed. Nothing is written to the plan here: the drafts are
 * suggestions the review screen puts to the user.
 */
export function addNote(
  text: string,
  from: VoiceNote['from'],
  settings: Settings,
  today: string
): VoiceNote {
  const raw = String(text ?? '').trim();
  if (!raw) throw new Error('There was nothing to read');
  const max = Math.min(settings.voice.maxCharacters, HARD_LIMIT);
  if (raw.length > max) throw new Error(`That is longer than ${max} characters`);

  fs.mkdirSync(voiceDir(), { recursive: true });
  // Two notes inside the same second would otherwise overwrite each other,
  // which is a real risk when the phone sends a queue of them at once.
  const stamp = stampFor();
  let id = stamp;
  for (let n = 2; fs.existsSync(notePath(id)) && n < 100; n++) id = `${stamp}-${n}`;

  const { cleaned, drafts } = draftsFrom(raw, today);
  return writeNote({ id, at: new Date().toISOString(), from, text: raw, cleaned, drafts });
}

/** Work a note's tasks out again, e.g. after midnight moved what "tomorrow" means. */
export function resplit(id: string, today: string): VoiceNote | null {
  if (!ID_RE.test(id)) return null;
  const note = readNote(id);
  if (!note) return null;
  const { cleaned, drafts } = draftsFrom(note.text, today);
  return writeNote({ ...note, cleaned, drafts });
}

/** Drop a note, once it has been reviewed or when it is not wanted. */
export function discardNote(id: string): boolean {
  if (!ID_RE.test(id)) return false;
  try {
    if (!fs.existsSync(notePath(id))) return false;
    fs.rmSync(notePath(id));
    return true;
  } catch (err) {
    console.error('[voice] could not remove note', id, err);
    return false;
  }
}
