/**
 * The local speech engine.
 *
 * Audio recorded in the card is turned into text here, by sherpa-onnx running
 * in this process, on this machine. Nothing is sent anywhere — which is the
 * promise the README makes. The model itself is fetched once, on demand, by
 * src/main/model.ts; after that nothing about voice notes touches the network.
 *
 * The engine is loaded the first time something is actually transcribed, not
 * at startup: it costs a second or two and a few hundred MB of address space,
 * and most launches never record anything. Once loaded it is kept, because
 * paying that on every note would be worse than paying it once.
 */
import fs from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { downloadedModelDir } from './model';

/**
 * The three files a model is made of, found by shape rather than by name.
 *
 * Every sherpa-onnx Whisper export is an encoder, a decoder and a tokens file,
 * but each is prefixed with its own model name — base.en-encoder.int8.onnx,
 * small-encoder.int8.onnx, and so on. Matching on the shape means swapping the
 * model is a one-line change in scripts/fetch-model.mjs, with nothing here to
 * keep in step, and someone who drops a different Whisper export into the
 * folder gets a working widget rather than a missing-file message.
 */
const PARTS = {
  encoder: /encoder.*\.onnx$/i,
  decoder: /decoder.*\.onnx$/i,
  tokens: /tokens\.txt$/i
} as const;

/**
 * A fourth file, present only on transducer models.
 *
 * Whisper is an encoder plus a decoder. A transducer — Parakeet, Zipformer —
 * adds a joiner, and sherpa wants it configured under a different key. Its
 * presence is therefore how the family is told apart, which keeps the choice
 * of model a matter of what is in the folder rather than something declared
 * in two places that can disagree.
 */
const JOINER = /joiner.*\.onnx$/i;

type Parts = Record<keyof typeof PARTS, string> & { joiner?: string };

/** The model files present in `dir`, or null if any required one is missing. */
function findParts(dir: string): Parts | null {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }

  const found = {} as Parts;
  for (const [part, pattern] of Object.entries(PARTS) as [keyof Parts, RegExp][]) {
    // Prefer a quantised build when both are there: it is a third of the size
    // for a difference in wording you would struggle to find.
    const matches = names.filter((name) => pattern.test(name));
    const pick = matches.find((name) => /int8/i.test(name)) ?? matches[0];
    if (!pick) return null;
    found[part] = path.join(dir, pick);
  }

  const joiners = names.filter((name) => JOINER.test(name));
  const joiner = joiners.find((name) => /int8/i.test(name)) ?? joiners[0];
  if (joiner) found.joiner = path.join(dir, joiner);

  return found;
}

/** Whisper wants 16 kHz mono; the renderer resamples before sending. */
export const SAMPLE_RATE = 16_000;

/** The slice of sherpa-onnx-node used here. It ships no type declarations. */
interface OfflineStream {
  acceptWaveform(wave: { samples: Float32Array; sampleRate: number }): void;
}
interface OfflineRecognizer {
  createStream(): OfflineStream;
  decodeAsync(stream: OfflineStream): Promise<{ text?: string }>;
}
interface Sherpa {
  OfflineRecognizer: new (config: unknown) => OfflineRecognizer;
}

let engine: OfflineRecognizer | null = null;

/**
 * How long the loaded model is kept after the last thing said.
 *
 * It costs about 900 MB of resident memory, which is a reasonable price while
 * you are dictating and an unreasonable one for a widget that otherwise sits
 * in the taskbar all day doing nothing. Reloading costs a few seconds, so it
 * is not dropped the instant you stop talking either: a few minutes covers
 * recording several notes in a row, which is the way it actually gets used.
 */
const IDLE_MS = 3 * 60_000;
let idle: NodeJS.Timeout | null = null;

/** Restart the countdown to releasing the model. */
function keepWarm(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(unload, IDLE_MS);
  // Never hold the app open just for this.
  idle.unref?.();
}

/**
 * Where the model might be, best first.
 *
 * The data folder is where a download puts it, and the one that matters: the
 * model is no longer bundled, because doing so made the installer 554 MB for
 * everyone including the people who never turn voice notes on.
 *
 * `resourcesPath` is kept as a second place to look so that re-adding
 * `extraResources` to package.json is all it takes to go back to a bundled
 * build — useful for handing the app to someone with no usable connection.
 * Either way it must be unpacked: ONNX files cannot be read from inside
 * app.asar. Third is the repo, for `npm run fetch:model` during development.
 */
function modelDirs(): string[] {
  return [
    downloadedModelDir(),
    ...(app.isPackaged
      ? [path.join(process.resourcesPath, 'model')]
      : [path.join(app.getAppPath(), 'models', 'speech')])
  ];
}

/** The first of those that actually holds a model, or the download location. */
export function modelDir(): string {
  return modelDirs().find((dir) => findParts(dir)) ?? downloadedModelDir();
}

/** Whether a note could be transcribed right now, and if not, why not in words. */
export function engineProblem(): string | null {
  if (engine) return null;
  if (!modelDirs().some((dir) => findParts(dir))) {
    return app.isPackaged
      ? 'The speech model has not been downloaded yet — Settings → Voice notes'
      : 'The speech model is not downloaded yet — run npm run fetch:model';
  }
  return null;
}

/**
 * Load the engine, or throw a sentence that can be shown as-is.
 *
 * Native module failures here are the unfriendly kind — a missing DLL reads as
 * a bare errno — so they are translated rather than passed through.
 */
function load(): OfflineRecognizer {
  if (engine) return engine;

  const problem = engineProblem();
  if (problem) throw new Error(problem);

  const parts = findParts(modelDir());
  if (!parts) throw new Error('The speech model is not where it should be');

  let sherpa: Sherpa;
  try {
    // Required lazily: loading the native addon is the expensive part, and a
    // build with voice switched off should never pay for it.
    sherpa = require('sherpa-onnx-node') as Sherpa;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`The speech engine could not start on this PC (${detail})`);
  }

  // A joiner means a transducer; without one it is Whisper.
  const family = parts.joiner
    ? {
        transducer: {
          encoder: parts.encoder,
          decoder: parts.decoder,
          joiner: parts.joiner
        },
        modelType: 'nemo_transducer'
      }
    : {
        whisper: {
          encoder: parts.encoder,
          decoder: parts.decoder,
          // Say which language outright. A multilingual model otherwise
          // guesses from the first seconds of audio, and a guess is a thing
          // that can be wrong — an accented English sentence read as another
          // language comes back translated or garbled. An English-only model
          // ignores this.
          language: 'en',
          task: 'transcribe'
        }
      };

  engine = new sherpa.OfflineRecognizer({
    modelConfig: {
      ...family,
      tokens: parts.tokens,
      // Leave the machine something to work with: transcription should not
      // make the rest of the PC stutter.
      numThreads: Math.max(1, Math.min(4, os.cpus().length - 1)),
      provider: 'cpu',
      debug: false
    }
  });
  return engine;
}

/**
 * Turn recorded samples into text.
 *
 * `samples` is mono float audio in [-1, 1] at SAMPLE_RATE, as the renderer
 * resampled it.
 *
 * It must be an ordinary JavaScript Float32Array. Do not reach for
 * sherpa-onnx's own `readWave` helper here, convenient as it looks: it hands
 * back a buffer backed by native memory, and Electron refuses those outright
 * ("External buffers are not allowed"). It works under plain node and fails
 * under the app, which is the worst way for a thing to break.
 */
export async function transcribe(samples: Float32Array): Promise<string> {
  const recognizer = load();
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
  const result = await recognizer.decodeAsync(stream);
  keepWarm();
  return (result.text ?? '').trim();
}

/**
 * Ask V8 for a garbage collection, which normally it will not let us do.
 *
 * This is needed, and measurably so. sherpa-onnx exposes no explicit free, so
 * the model is released when its wrapper is finalised — but almost all of its
 * ~780 MB is native memory, which puts no pressure on the JS heap, so V8 sees
 * no reason to collect and never runs the finaliser. Measured: dropping the
 * reference alone left RSS at 840 MB and loading again took it to 1529 MB,
 * because the first model was still resident. With a collection forced, the
 * same sequence went 840 MB → 92 MB → 845 MB.
 *
 * Returns null where the trick is unavailable, in which case the model simply
 * stays loaded — worse, but not broken.
 */
function collector(): (() => void) | null {
  try {
    v8.setFlagsFromString('--expose_gc');
    const gc = vm.runInNewContext('gc') as () => void;
    return typeof gc === 'function' ? gc : null;
  } catch {
    return null;
  } finally {
    // Put the flag back, so nothing else inherits an exposed gc.
    try {
      v8.setFlagsFromString('--no-expose_gc');
    } catch {
      /* nothing to undo */
    }
  }
}

/**
 * Let go of the engine and give back its memory.
 *
 * Worth doing precisely because the number is large: around 780 MB, on a
 * widget whose whole point is to sit quietly in the taskbar.
 */
export function unload(): void {
  if (idle) clearTimeout(idle);
  idle = null;
  if (!engine) return;
  engine = null;

  const gc = collector();
  if (gc) {
    // Twice: the first pass runs the finaliser, the second collects what it
    // released.
    gc();
    gc();
  }
}
