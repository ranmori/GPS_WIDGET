/**
 * Fetch the speech model the widget transcribes with.
 *
 * The model is ~640 MB, so it is not kept in git. The installer bundles it
 * (see `build.extraResources` in package.json), which means whoever you hand
 * the installer to never downloads anything — but it has to be on the machine
 * that *builds* the installer, and that is what this script is for.
 *
 *   npm run fetch:model
 *
 * Every file is checked against the hash Hugging Face publishes before it is
 * kept. These files are redistributed to other people inside the installer, so
 * "it downloaded without an error" is not good enough: a truncated or swapped
 * file should fail here, loudly, and not silently ship.
 *
 * Re-running is cheap: a file already present and matching its hash is left
 * alone, so this is safe to call from a build script.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Which model to ship.
 *
 * NVIDIA Parakeet TDT 0.6B v3, not Whisper, chosen on measurement rather than
 * reputation. The same German-accented sentence, on this machine:
 *
 *   whisper base.en   153 MB   0.81s   lost the due date AND the priority
 *   whisper base      153 MB   0.81s   "also books are the interest"
 *   whisper small     358 MB   6.00s   "You need to" / "said one is urgent"
 *   parakeet v3       640 MB   0.61s   one word out: "book a dentist"
 *
 * It is the most accurate on accented speech and also the fastest, because a
 * transducer decodes in one pass where Whisper runs an autoregressive decoder.
 * The cost is size, and only size.
 *
 * The English-only Whisper models are the ones to avoid here: trained almost
 * entirely on native English, base.en quietly dropped both the date and the
 * urgency out of that sentence, so the task came out wrong rather than
 * obviously broken.
 *
 * To go smaller, put a Whisper repo here instead —
 * 'csukuangfj/sherpa-onnx-whisper-base' is the 153 MB one. Nothing else needs
 * changing: the engine works out the family from the files it finds.
 */
const REPO = 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';

/**
 * The parts of a model. A transducer adds a joiner; Whisper has none, so it is
 * fetched when present and not missed when absent.
 */
const WANTED = [/encoder.*\.onnx$/, /decoder.*\.onnx$/, /tokens\.txt$/];
const OPTIONAL = [/joiner.*\.onnx$/];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'models', 'speech');

/** Git's own object hash, which is what the API reports for a non-LFS file. */
const gitBlobSha1 = (buf) =>
  createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** What the API says this file should be: the hash to match, and how to take it. */
function expectation(entry) {
  return entry.lfs
    ? { hash: entry.lfs.oid, of: sha256, kind: 'sha256' }
    : { hash: entry.oid, of: gitBlobSha1, kind: 'git-sha1' };
}

const mib = (n) => `${(n / 1048576).toFixed(1)} MiB`;

async function main() {
  const res = await fetch(`https://huggingface.co/api/models/${REPO}/tree/main`);
  if (!res.ok) throw new Error(`Could not list the model files: HTTP ${res.status}`);
  const tree = await res.json();

  fs.mkdirSync(outDir, { recursive: true });

  for (const pattern of [...WANTED, ...OPTIONAL]) {
    const required = WANTED.includes(pattern);
    const entry = tree.find((f) => pattern.test(f.path));
    if (!entry) {
      if (!required) continue;
      throw new Error(`no file matching ${pattern} in ${REPO}; the script needs updating`);
    }
    const name = entry.path;

    const want = expectation(entry);
    const dest = path.join(outDir, name);

    // Already here and intact: leave it be.
    if (fs.existsSync(dest) && want.of(fs.readFileSync(dest)) === want.hash) {
      console.log(`have  ${name} (${mib(entry.size)})`);
      continue;
    }

    process.stdout.write(`get   ${name} (${mib(entry.size)}) ... `);
    const file = await fetch(`https://huggingface.co/${REPO}/resolve/main/${name}`);
    if (!file.ok) throw new Error(`HTTP ${file.status} fetching ${name}`);
    const buf = Buffer.from(await file.arrayBuffer());

    const got = want.of(buf);
    if (got !== want.hash) {
      // Do not leave a bad file where a build would pick it up.
      throw new Error(`${name} failed its ${want.kind} check\n  expected ${want.hash}\n  got      ${got}`);
    }
    if (buf.length !== entry.size) {
      throw new Error(`${name} is ${buf.length} bytes, expected ${entry.size}`);
    }

    fs.writeFileSync(dest, buf);
    console.log(`ok (${want.kind} verified)`);
  }

  console.log(`\nModel ready in ${path.relative(root, outDir)}`);
}

main().catch((err) => {
  console.error(`\nfetch:model failed — ${err.message}`);
  process.exit(1);
});
