/**
 * The speech model: finding it, fetching it, and getting rid of it.
 *
 * The model is ~640 MB. It used to be bundled by the installer, which made the
 * installer 554 MB — most of it paid for by everyone, including the people who
 * never turn voice notes on. So it is fetched on demand instead, into the data
 * folder, the first time someone asks for it.
 *
 * That moves a build-time concern to runtime, and the two are not the same
 * job. scripts/fetch-model.mjs reads each file into memory and checks it in
 * one go, which is fine for a build machine. Here the same approach would mean
 * a 623 MB Buffer inside a widget that is otherwise supposed to sit quietly in
 * the taskbar, so every file is streamed to disk and hashed as it goes.
 *
 * The verification is not optional. A truncated encoder does not announce
 * itself: sherpa-onnx fails to load it with something unhelpful, or worse,
 * loads it and transcribes badly. Each file is checked against the hash
 * Hugging Face publishes, and a file that fails is deleted rather than left
 * where the engine would find it.
 */
import { createHash, type Hash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ModelStatus } from '../shared/types';
import { dataDir } from './paths';

/**
 * Which model to fetch.
 *
 * NVIDIA Parakeet TDT 0.6B v3, chosen on measurement rather than reputation —
 * see scripts/fetch-model.mjs for the comparison that settled it. To go
 * smaller, 'csukuangfj/sherpa-onnx-whisper-base' is the 153 MB one, and
 * nothing else needs changing: engine.ts works the family out from the files
 * it finds.
 */
const REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';

/** A transducer adds a joiner; Whisper has none, so it is wanted but not required. */
const WANTED = [/encoder.*\.onnx$/, /decoder.*\.onnx$/, /tokens\.txt$/];
const OPTIONAL = [/joiner.*\.onnx$/];

/** Where a fetched model lives: the data folder, so an app update never discards it. */
export const downloadedModelDir = (): string => path.join(dataDir(), 'model');

interface TreeEntry {
  path: string;
  size: number;
  oid?: string;
  lfs?: { oid: string; size: number };
}

/** What the API says a file should be: the hash to match, and how to take it. */
function expectation(entry: TreeEntry): { hash: string; kind: 'sha256' | 'git-sha1' } {
  return entry.lfs
    ? { hash: entry.lfs.oid, kind: 'sha256' }
    : { hash: entry.oid ?? '', kind: 'git-sha1' };
}

/**
 * A hash that matches how the file was reported.
 *
 * Git's own object hash is a sha1 over `blob <length>\0` and then the content,
 * which is what the API reports for a small non-LFS file such as tokens.txt.
 * The big ones are LFS and come with a plain sha256.
 */
function hasher(kind: 'sha256' | 'git-sha1', size: number): Hash {
  const hash = createHash(kind === 'sha256' ? 'sha256' : 'sha1');
  if (kind === 'git-sha1') hash.update(`blob ${size}\0`);
  return hash;
}

/** The files this model is made of, as the API lists them. */
async function manifest(signal: AbortSignal): Promise<TreeEntry[]> {
  const res = await fetch(`https://huggingface.co/api/models/${REPO}/tree/main`, { signal });
  if (!res.ok) {
    throw new Error(`Could not reach Hugging Face to list the model (HTTP ${res.status})`);
  }
  const tree = (await res.json()) as TreeEntry[];
  const picked: TreeEntry[] = [];
  for (const pattern of [...WANTED, ...OPTIONAL]) {
    const entry = tree.find((f) => pattern.test(f.path));
    if (entry) picked.push(entry);
    else if (WANTED.includes(pattern)) {
      throw new Error('The model has changed shape on Hugging Face — the widget needs updating');
    }
  }
  return picked;
}

/** Bytes already on disk for the files this model needs, ignoring part files. */
function bytesOnDisk(dir: string): number {
  let total = 0;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.part')) continue;
      try {
        total += fs.statSync(path.join(dir, name)).size;
      } catch {
        // Vanished between the listing and the stat; it simply does not count.
      }
    }
  } catch {
    return 0;
  }
  return total;
}

let active: AbortController | null = null;
let progress: ModelStatus | null = null;

/** Whether a model is on disk and complete enough for the engine to load. */
export function modelPresent(): boolean {
  const dir = downloadedModelDir();
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return false;
  }
  return WANTED.every((pattern) => names.some((name) => pattern.test(name)));
}

/** What to tell the Settings panel about the model right now. */
export function modelStatus(): ModelStatus {
  if (progress) return progress;
  const present = modelPresent();
  return {
    state: present ? 'ready' : 'missing',
    received: present ? bytesOnDisk(downloadedModelDir()) : 0,
    total: present ? bytesOnDisk(downloadedModelDir()) : 0,
    file: null,
    error: null
  };
}

/** Give back the ~640 MB. Voice notes keep working through Win+H afterwards. */
export function removeModel(): ModelStatus {
  cancelDownload();
  try {
    fs.rmSync(downloadedModelDir(), { recursive: true, force: true });
  } catch (err) {
    console.error('[model] could not remove the model:', err);
  }
  progress = null;
  return modelStatus();
}

/** Stop a download in flight. Part files are cleaned up by the download itself. */
export function cancelDownload(): void {
  active?.abort();
  active = null;
}

/**
 * Fetch the model, reporting progress as it goes.
 *
 * Returns the final status rather than throwing: this is driven from a button
 * in the Settings panel, and "why it stopped" belongs on screen next to that
 * button, not in a rejected IPC call.
 */
export async function downloadModel(onProgress: (status: ModelStatus) => void): Promise<ModelStatus> {
  if (active) return modelStatus();

  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  const dir = downloadedModelDir();

  const report = (status: ModelStatus): ModelStatus => {
    progress = status.state === 'downloading' ? status : null;
    onProgress(status);
    return status;
  };

  let received = 0;
  let total = 0;

  try {
    report({ state: 'downloading', received: 0, total: 0, file: null, error: null });
    const files = await manifest(signal);
    total = files.reduce((sum, f) => sum + f.size, 0);
    fs.mkdirSync(dir, { recursive: true });

    for (const entry of files) {
      const name = path.basename(entry.path);
      const dest = path.join(dir, name);
      const want = expectation(entry);

      // Already here and the right size: a re-run after a cancel should not
      // fetch 623 MB again just to confirm what is already on disk.
      if (fs.existsSync(dest) && fs.statSync(dest).size === entry.size) {
        received += entry.size;
        report({ state: 'downloading', received, total, file: name, error: null });
        continue;
      }

      report({ state: 'downloading', received, total, file: name, error: null });

      const res = await fetch(`https://huggingface.co/${REPO}/resolve/main/${entry.path}`, {
        signal
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} fetching ${name}`);

      const part = `${dest}.part`;
      const hash = hasher(want.kind, entry.size);
      const before = received;
      let last = Date.now();

      try {
        await pipeline(
          Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
          async function* (source) {
            for await (const chunk of source) {
              const buf = chunk as Buffer;
              hash.update(buf);
              received += buf.length;
              // Four times a second is enough for a progress bar, and keeps
              // this from flooding IPC with 600 MB worth of messages.
              if (Date.now() - last > 250) {
                last = Date.now();
                report({ state: 'downloading', received, total, file: name, error: null });
              }
              yield buf;
            }
          },
          fs.createWriteStream(part),
          { signal }
        );
      } catch (err) {
        fs.rmSync(part, { force: true });
        throw err;
      }

      const got = hash.digest('hex');
      if (got !== want.hash) {
        // Never leave a file that failed its check where the engine would load
        // it: a truncated encoder fails in ways that look like a widget bug.
        fs.rmSync(part, { force: true });
        received = before;
        throw new Error(`${name} arrived damaged and was discarded — try again`);
      }

      fs.renameSync(part, dest);
    }

    active = null;
    return report({ state: 'ready', received: total, total, file: null, error: null });
  } catch (err) {
    active = null;
    if (signal.aborted) {
      progress = null;
      return report(modelStatus());
    }
    const message = err instanceof Error ? err.message : 'The model could not be downloaded';
    console.error('[model]', err);
    progress = null;
    // Whatever finished before the failure is still on disk and still counts,
    // so the state is read back rather than assumed to be 'missing'.
    return report({ ...modelStatus(), error: message });
  }
}
