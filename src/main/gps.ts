import fs from 'fs';
import path from 'path';
import type { GpsTask, InterviewRotation, Weekday } from '../shared/types';
import { gpsPath } from './paths';
import { markSelfWrite } from './store';

/** `- [ ] T-001 | task | due: 2026-11-17 | P2 | ai | link: https://...` */
const TASK_LINE =
  /^(\s*)-\s*\[( |x|X)\]\s*([A-Za-z][\w-]*)\s*\|\s*(.+?)\s*\|\s*due:\s*(\d{4}-\d{2}-\d{2})\s*(?:\|\s*(P[1-5])\s*)?(?:\|(?!\s*link:)\s*([^|]+?)\s*)?(?:\|\s*link:\s*(\S+)\s*)?$/;

/** `- 2026-11-17 | SYSTEM DESIGN | Design a rate limiter` */
const ROTATION_LINE = /^\s*-\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([^|]+?)\s*\|\s*(.+?)\s*$/;

const WEEKDAY_WORDS: Record<string, Weekday> = {
  mon: 'mon',
  tue: 'tue',
  wed: 'wed',
  thu: 'thu',
  fri: 'fri',
  sat: 'sat',
  sun: 'sun'
};

/**
 * Only https links are ever handed on. Anything else — http, file, a
 * javascript: URL, a bare word — is dropped.
 */
export function safeLink(value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  const text = value.trim();
  if (!text) return undefined;
  try {
    return new URL(text).protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

export interface ParsedGps {
  month: string;
  file: string;
  tasks: GpsTask[];
  /** The INTERVIEW PREP ROTATION section, if the file has one. */
  rotation: InterviewRotation;
  /** Lines that look like tasks but could not be parsed — surfaced, never dropped. */
  unparsed: { line: number; text: string }[];
}

/**
 * Parse the INTERVIEW PREP ROTATION section: a "Weekday types:" line and one
 * dated question per line. Everything outside that section is ignored.
 */
export function parseRotation(text: string): InterviewRotation {
  const byDate: Record<string, { type: string; question: string }> = {};
  const weekdayTypes: Partial<Record<Weekday, string>> = {};
  let inSection = false;

  for (const raw of text.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(raw)) {
      inSection = /interview prep rotation/i.test(raw);
      continue;
    }
    if (!inSection) continue;

    const types = /^\s*weekday types:\s*(.+?)\.?\s*$/i.exec(raw);
    if (types) {
      for (const part of types[1].split(',')) {
        const entry = /^\s*([A-Za-z]{3})[a-z]*\s+(.+?)\s*$/.exec(part);
        const day = entry && WEEKDAY_WORDS[entry[1].toLowerCase()];
        if (day) weekdayTypes[day] = entry[2];
      }
      continue;
    }

    const line = ROTATION_LINE.exec(raw);
    if (line) byDate[line[1]] = { type: line[2], question: line[3] };
  }

  return { byDate, weekdayTypes };
}

export function parseGpsText(text: string, month: string, file: string): ParsedGps {
  const tasks: GpsTask[] = [];
  const unparsed: { line: number; text: string }[] = [];
  const seen = new Set<string>();

  text.split(/\r?\n/).forEach((raw, index) => {
    const match = TASK_LINE.exec(raw);
    if (!match) {
      // A checklist line that does not fit the format is worth seeing.
      if (/^\s*-\s*\[( |x|X)\]/.test(raw)) unparsed.push({ line: index + 1, text: raw.trim() });
      return;
    }
    const [, , box, id, taskText, due, priority, track, link] = match;
    if (seen.has(id)) {
      unparsed.push({ line: index + 1, text: `duplicate id ${id}: ${raw.trim()}` });
      return;
    }
    seen.add(id);
    tasks.push({
      id,
      text: taskText,
      due,
      priority: priority || undefined,
      track: track?.trim() || undefined,
      link: safeLink(link),
      done: box.toLowerCase() === 'x',
      month,
      line: index + 1
    });
  });

  return { month, file, tasks, rotation: parseRotation(text), unparsed };
}

export function readGpsMonth(month: string): ParsedGps | null {
  const file = gpsPath(month);
  if (!fs.existsSync(file)) return null;
  try {
    return parseGpsText(fs.readFileSync(file, 'utf8'), month, file);
  } catch (err) {
    console.error(`[gps] could not read ${file}:`, err);
    return null;
  }
}

/**
 * Every GPS task from the months given, later months overriding earlier ones
 * if an id somehow appears twice.
 */
export function readGpsTasks(months: string[]): GpsTask[] {
  const byId = new Map<string, GpsTask>();
  for (const month of months) {
    for (const task of readGpsMonth(month)?.tasks ?? []) byId.set(task.id, task);
  }
  return [...byId.values()];
}

/**
 * Tick or untick a task's checkbox in its monthly file, leaving every other
 * character of the file alone. The GPS file is the source of truth, so a task
 * finished today is still finished tomorrow.
 */
export function setGpsTaskDone(task: GpsTask, done: boolean): boolean {
  const file = gpsPath(task.month);
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => {
    const match = TASK_LINE.exec(line);
    return match?.[3] === task.id;
  });
  if (index === -1) return false;
  const updated = lines[index].replace(/\[( |x|X)\]/, done ? '[x]' : '[ ]');
  if (updated === lines[index]) return false;
  lines[index] = updated;
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, lines.join(eol), 'utf8');
  fs.renameSync(tmp, file);
  markSelfWrite(file);
  return true;
}

/** Read, change, write via a temp file in the same folder, then rename. */
function rewrite(file: string, change: (lines: string[]) => string[] | null): boolean {
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const next = change(text.split(/\r?\n/));
  if (!next) return false;
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, next.join(eol), 'utf8');
  fs.renameSync(tmp, file);
  markSelfWrite(file);
  return true;
}

/** The index of a task's line in a file's lines, or -1. */
function lineOf(lines: string[], id: string): number {
  return lines.findIndex((line) => TASK_LINE.exec(line)?.[3] === id);
}

/** The line a task is written as. */
function taskLine(task: GpsTask, indent = ''): string {
  const fields = [
    `${indent}- [${task.done ? 'x' : ' '}] ${task.id}`,
    task.text,
    `due: ${task.due}`
  ];
  if (task.priority) fields.push(task.priority);
  if (task.track) fields.push(task.track);
  if (task.link) fields.push(`link: ${task.link}`);
  return fields.join(' | ');
}

/**
 * Change a task in its monthly file: its text, its due date, its priority.
 * The plan file owns all three — `generateToday` re-reads them every time —
 * so changing only the day file would be undone at the next rebuild.
 *
 * A task moved to another month keeps its line where it is. The widget reads
 * last month, this month and next month, so it is still found, and moving it
 * would mean giving it a new id in the other file.
 */
export function updateGpsTask(
  task: GpsTask,
  changes: { text?: string; due?: string; priority?: string | null }
): boolean {
  const text = changes.text?.trim().replace(/[|\r\n]+/g, ' ');
  if (changes.text !== undefined && !text) return false;
  if (changes.due !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(changes.due)) return false;

  return rewrite(gpsPath(task.month), (lines) => {
    const index = lineOf(lines, task.id);
    if (index === -1) return null;
    const indent = /^(\s*)/.exec(lines[index])?.[1] ?? '';
    const next: GpsTask = {
      ...task,
      text: text ?? task.text,
      due: changes.due ?? task.due,
      priority:
        changes.priority === undefined ? task.priority : (changes.priority ?? undefined)
    };
    const line = taskLine(next, indent);
    if (line === lines[index]) return null;
    lines[index] = line;
    return lines;
  });
}

/** Delete a task's line from its monthly file: the plan is the source of truth. */
export function removeGpsTask(task: GpsTask): boolean {
  return rewrite(gpsPath(task.month), (lines) => {
    const index = lineOf(lines, task.id);
    if (index === -1) return null;
    lines.splice(index, 1);
    return lines;
  });
}

/** `T-007` -> 7, anything else -> 0. */
const idNumber = (id: string) => Number(/^T-(\d+)$/.exec(id)?.[1] ?? 0);

/** The next free T-0NN across the files given, so ids never collide. */
function nextTaskId(months: string[]): string {
  const highest = readGpsTasks(months).reduce((max, task) => Math.max(max, idNumber(task.id)), 0);
  return `T-${String(highest + 1).padStart(3, '0')}`;
}

export interface NewGpsTask {
  text: string;
  /** YYYY-MM-DD */
  due: string;
  /** P1..P5 */
  priority?: string;
  track?: string;
}

/**
 * Write a new task into the plan file for its due month, so a task added in
 * the widget is a real part of the plan and is still there tomorrow. Returns
 * the id it was given, or null if the file could not be written.
 *
 * The line goes after the last task in the file, so it joins the plan where
 * the plan already is; failing that, under the first STEPS heading; failing
 * that, in a STEPS section added at the end.
 */
export function appendGpsTask(task: NewGpsTask, months: string[]): string | null {
  const clean = task.text.trim().replace(/[|\r\n]+/g, ' ');
  if (!clean || !/^\d{4}-\d{2}-\d{2}$/.test(task.due)) return null;

  const month = task.due.slice(0, 7);
  const file = gpsPath(month);
  if (!fs.existsSync(file)) {
    // A plan for a month that has not started yet: give it a heading to live
    // under rather than writing a bare task line into nothing.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `# GPS Plan: ${month}\n\n## STEPS\n\n`, 'utf8');
    markSelfWrite(file);
  }

  const id = nextTaskId([...new Set([...months, month])]);
  const fields = [`- [ ] ${id}`, clean, `due: ${task.due}`];
  if (task.priority) fields.push(task.priority);
  if (task.track) fields.push(task.track);
  const line = fields.join(' | ');

  const written = rewrite(file, (lines) => {
    let at = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (TASK_LINE.test(lines[i])) {
        at = i + 1;
        break;
      }
    }
    if (at === -1) {
      const heading = lines.findIndex((l) => /^#{1,6}\s+STEPS\b/i.test(l));
      if (heading !== -1) {
        at = heading + 1;
        // Keep the blank line that usually follows a heading.
        if (lines[at]?.trim() === '') at += 1;
      }
    }
    if (at === -1) {
      while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
      lines.push('', '## STEPS', '', line, '');
      return lines;
    }
    lines.splice(at, 0, line);
    return lines;
  });

  return written ? id : null;
}
