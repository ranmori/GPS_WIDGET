import fs from 'fs';
import path from 'path';
import type { PetImages, Settings, SettingsPayload, ThemeSettings } from '../shared/types';
import { petDir, settingsPath } from './paths';
import { markSelfWrite } from './store';

/**
 * data/settings.json is the whole customization surface: title, hotkey, card
 * width, colours, launch-at-login and the pet. It is read here, validated
 * field by field, and live-reloaded by the watcher — nothing needs a rebuild.
 *
 * A bad field never stops the widget: it falls back to the default below and
 * says so in the card's warnings strip.
 */

const DEFAULT_THEME: ThemeSettings = {
  stripFrom: '#5a1408',
  accentFrom: '#c2410c',
  accentTo: '#f0883a',
  stripTo: '#3a1208',
  cardBg: '#1c1c1e',
  text: '#ffffff',
  border: '#000000'
};

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  title: 'Things to do Today',
  toggleShortcut: 'Control+Alt+T',
  cardWidth: 360,
  maxHeightPercent: 60,
  // Off for a fresh install: an app you just unpacked should not quietly add
  // itself to startup. The seeded settings.json turns it on explicitly.
  launchAtLogin: false,
  alwaysOnTop: false,
  theme: DEFAULT_THEME,
  pet: { enabled: true, name: 'Pip', size: 26, shape: 'natural' },
  // Off for a fresh install: nothing listens on the network until you ask for
  // it in Settings. 7373 is well clear of the usual dev-server ports.
  mobile: { enabled: false, port: 7373 },
  // Off for a fresh install, like everything else that adds a way in.
  voice: { enabled: false, maxCharacters: 4000 },
  // On, unlike the others. Phone access and voice are off until asked for
  // because each opens a way in — a socket, a microphone. A reminder only
  // goes out, so the reason those are off does not apply to it, and a
  // checklist whose blocks have clock times is expected to speak up.
  reminders: { enabled: true, leadMinutes: 5, blocks: true, digest: true, digestAt: '08:00' }
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Pet images are read into IPC, so a huge file is rejected rather than sent. */
const MAX_PET_BYTES = 2 * 1024 * 1024;

const PET_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
};

type Problem = (message: string) => void;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A wall-clock time such as "08:00". Anything else falls back, and says so. */
function clock(value: unknown, fallback: string, field: string, note: Problem): string {
  if (value === undefined) return fallback;
  if (typeof value === 'string' && HHMM.test(value.trim())) return value.trim();
  note(`settings.json: ${field} should be a time like "08:00" — using "${fallback}"`);
  return fallback;
}

function str(value: unknown, fallback: string, field: string, note: Problem): string {
  if (value === undefined) return fallback;
  if (typeof value === 'string' && value.trim()) return value.trim();
  note(`settings.json: ${field} should be text — using "${fallback}"`);
  return fallback;
}

function num(
  value: unknown,
  fallback: number,
  field: string,
  min: number,
  max: number,
  note: Problem
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    note(`settings.json: ${field} should be a number — using ${fallback}`);
    return fallback;
  }
  const clamped = Math.round(Math.min(max, Math.max(min, value)));
  if (clamped !== Math.round(value)) {
    note(`settings.json: ${field} must be between ${min} and ${max} — using ${clamped}`);
  }
  return clamped;
}

function bool(value: unknown, fallback: boolean, field: string, note: Problem): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') {
    note(`settings.json: ${field} should be true or false — using ${fallback}`);
    return fallback;
  }
  return value;
}

/** One of a fixed set of words, e.g. the pet's shape. */
function choice<T extends string>(
  value: unknown,
  fallback: T,
  field: string,
  allowed: readonly T[],
  note: Problem
): T {
  if (value === undefined) return fallback;
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  note(`settings.json: ${field} should be ${allowed.join(' or ')} — using ${fallback}`);
  return fallback;
}

function colour(value: unknown, fallback: string, field: string, note: Problem): string {
  if (value === undefined) return fallback;
  if (typeof value === 'string' && HEX.test(value.trim())) return value.trim();
  note(`settings.json: ${field} should be a hex colour like ${fallback} — using ${fallback}`);
  return fallback;
}

/** An accelerator we are willing to hand Electron: no empty or bare modifiers. */
function accelerator(value: unknown, fallback: string, note: Problem): string {
  if (value === undefined) return fallback;
  const text = typeof value === 'string' ? value.trim() : '';
  const parts = text.split('+').filter(Boolean);
  const key = parts[parts.length - 1] ?? '';
  const modifierOnly = /^(control|ctrl|alt|shift|super|cmd|command|meta|altgr)$/i.test(key);
  if (!text || parts.length < 2 || modifierOnly) {
    note(`settings.json: toggleShortcut "${text}" is not a usable hotkey — using ${fallback}`);
    return fallback;
  }
  return text;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Merge a parsed file over the defaults, one validated field at a time. */
export function validateSettings(raw: unknown, note: Problem): Settings {
  const file = asObject(raw);
  const theme = asObject(file.theme);
  const pet = asObject(file.pet);
  const mobile = asObject(file.mobile);
  const voice = asObject(file.voice);
  const reminders = asObject(file.reminders);
  const d = DEFAULT_SETTINGS;

  return {
    version: typeof file.version === 'number' ? file.version : d.version,
    title: str(file.title, d.title, 'title', note),
    toggleShortcut: accelerator(file.toggleShortcut, d.toggleShortcut, note),
    cardWidth: num(file.cardWidth, d.cardWidth, 'cardWidth', 280, 560, note),
    maxHeightPercent: num(
      file.maxHeightPercent,
      d.maxHeightPercent,
      'maxHeightPercent',
      30,
      95,
      note
    ),
    launchAtLogin: bool(file.launchAtLogin, d.launchAtLogin, 'launchAtLogin', note),
    alwaysOnTop: bool(file.alwaysOnTop, d.alwaysOnTop, 'alwaysOnTop', note),
    theme: {
      stripFrom: colour(theme.stripFrom, d.theme.stripFrom, 'theme.stripFrom', note),
      accentFrom: colour(theme.accentFrom, d.theme.accentFrom, 'theme.accentFrom', note),
      accentTo: colour(theme.accentTo, d.theme.accentTo, 'theme.accentTo', note),
      stripTo: colour(theme.stripTo, d.theme.stripTo, 'theme.stripTo', note),
      cardBg: colour(theme.cardBg, d.theme.cardBg, 'theme.cardBg', note),
      text: colour(theme.text, d.theme.text, 'theme.text', note),
      border: colour(theme.border, d.theme.border, 'theme.border', note)
    },
    pet: {
      enabled: bool(pet.enabled, d.pet.enabled, 'pet.enabled', note),
      name: str(pet.name, d.pet.name, 'pet.name', note),
      size: num(pet.size, d.pet.size, 'pet.size', 16, 64, note),
      shape: choice(pet.shape, d.pet.shape, 'pet.shape', ['natural', 'circle'] as const, note)
    },
    mobile: {
      enabled: bool(mobile.enabled, d.mobile.enabled, 'mobile.enabled', note),
      // Below 1024 needs privileges on some systems and collides with real
      // services; above 65535 is not a port at all.
      port: num(mobile.port, d.mobile.port, 'mobile.port', 1024, 65535, note)
    },
    reminders: {
      enabled: bool(reminders.enabled, d.reminders.enabled, 'reminders.enabled', note),
      // 0 means on the dot. Beyond an hour ahead it is not a reminder for that
      // block any more.
      leadMinutes: num(
        reminders.leadMinutes,
        d.reminders.leadMinutes,
        'reminders.leadMinutes',
        0,
        60,
        note
      ),
      blocks: bool(reminders.blocks, d.reminders.blocks, 'reminders.blocks', note),
      digest: bool(reminders.digest, d.reminders.digest, 'reminders.digest', note),
      digestAt: clock(reminders.digestAt, d.reminders.digestAt, 'reminders.digestAt', note)
    },
    voice: {
      enabled: bool(voice.enabled, d.voice.enabled, 'voice.enabled', note),
      // Enough for a long ramble; short of what a pasted document would be.
      maxCharacters: num(
        voice.maxCharacters,
        d.voice.maxCharacters,
        'voice.maxCharacters',
        200,
        20000,
        note
      )
    }
  };
}

/**
 * Pet pictures, as data URLs. `pet.*` covers every mood; a file named after a
 * mood wins for that mood. A data URL rather than a file:// path or a custom
 * protocol, so the same code works under the dev server and the packaged
 * file:// build, and the renderer keeps `default-src 'self'`.
 */
function readPetImages(note: Problem): PetImages {
  const dir = petDir();
  if (!fs.existsSync(dir)) return {};

  const pick = (base: string): string | undefined => {
    for (const ext of Object.keys(PET_EXT)) {
      const file = path.join(dir, `${base}${ext}`);
      if (!fs.existsSync(file)) continue;
      try {
        const { size } = fs.statSync(file);
        if (size > MAX_PET_BYTES) {
          note(`pet\\${base}${ext} is over 2 MB — using a smaller image or Pip instead`);
          continue;
        }
        const data = fs.readFileSync(file);
        return `data:${PET_EXT[ext]};base64,${data.toString('base64')}`;
      } catch (err) {
        note(`pet\\${base}${ext} could not be read`);
        console.error('[settings] pet image:', err);
      }
    }
    return undefined;
  };

  const base = pick('pet');
  const images: PetImages = {};
  for (const mood of ['idle', 'pleased', 'delighted'] as const) {
    const image = pick(mood) ?? base;
    if (image) images[mood] = image;
  }
  return images;
}

/** The file as it stands on disk, unvalidated, for merging a change into. */
export function rawSettings(): Record<string, unknown> {
  const file = settingsPath();
  if (!fs.existsSync(file)) return {};
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    return text ? asObject(JSON.parse(text)) : {};
  } catch {
    return {};
  }
}

/**
 * Save a change made in the widget's own Settings panel. The panel edits the
 * same settings.json you would edit by hand: the patch is merged over what is
 * already in the file (one level deep, so `{ pet: { size } }` keeps the rest
 * of `pet`), validated, and written atomically.
 */
export function saveSettings(patch: Record<string, unknown>): void {
  const current = rawSettings();
  const merged: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    const existing = current[key];
    merged[key] =
      value && typeof value === 'object' && !Array.isArray(value)
        ? { ...asObject(existing), ...asObject(value) }
        : value;
  }
  // Round-trip through the validator so the file can never be left holding a
  // value the widget would refuse to read back.
  const clean = validateSettings(merged, () => {});
  const file = settingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(clean, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
  markSelfWrite(file);
}

/** Accepted picture types, shared with the drop target and the file dialog. */
export const PET_EXTENSIONS = Object.keys(PET_EXT).map((ext) => ext.slice(1));

/**
 * Put a chosen picture in the pet folder as the base `pet.*`, replacing
 * whatever was there. Per-mood files are left alone: they are a deliberate
 * extra, not something a drag-and-drop should wipe.
 */
export function setPetImage(from: string): string | null {
  const ext = path.extname(from).toLowerCase();
  if (!PET_EXT[ext]) return `That is not a picture the widget can use (${PET_EXTENSIONS.join(', ')})`;
  try {
    if (fs.statSync(from).size > MAX_PET_BYTES) return 'That picture is over 2 MB — try a smaller one';
    const dir = petDir();
    fs.mkdirSync(dir, { recursive: true });
    for (const old of Object.keys(PET_EXT)) {
      const file = path.join(dir, `pet${old}`);
      if (fs.existsSync(file)) fs.rmSync(file);
    }
    fs.copyFileSync(from, path.join(dir, `pet${ext}`));
    return null;
  } catch (err) {
    console.error('[settings] could not set the pet picture:', err);
    return 'That picture could not be copied';
  }
}

/** Remove the pet pictures, which brings the built-in cat back. */
export function clearPetImage(): void {
  const dir = petDir();
  if (!fs.existsSync(dir)) return;
  for (const base of ['pet', 'idle', 'pleased', 'delighted']) {
    for (const ext of Object.keys(PET_EXT)) {
      const file = path.join(dir, `${base}${ext}`);
      if (fs.existsSync(file)) fs.rmSync(file);
    }
  }
}

/** Read settings.json and the pet folder into one payload for the renderer. */
export function loadSettings(): SettingsPayload {
  const warnings: string[] = [];
  const note: Problem = (message) => warnings.push(message);
  const file = settingsPath();

  let raw: unknown = {};
  if (fs.existsSync(file)) {
    try {
      const text = fs.readFileSync(file, 'utf8').trim();
      if (text) raw = JSON.parse(text);
    } catch (err) {
      note('settings.json is not valid JSON — using the defaults');
      console.error('[settings] could not read settings.json:', err);
    }
  }

  return {
    settings: validateSettings(raw, note),
    petImages: readPetImages(note),
    warnings
  };
}
