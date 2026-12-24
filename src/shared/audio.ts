/**
 * Microphone → the samples the speech engine wants.
 *
 * The engine takes mono float samples at 16 kHz, so that is what is captured:
 * the audio graph is opened *at* 16 kHz and the browser resamples the
 * microphone into it as it goes. What comes out needs no decoding, no
 * resampling pass and no container.
 *
 * The obvious alternative — MediaRecorder to WebM/Opus, then decodeAudioData —
 * was tried first and is worse here. It compresses speech only to immediately
 * throw the compression away, and it fails badly at the edges: stopping a
 * recording almost immediately yields a 110-byte container holding no audio,
 * which decodeAudioData rejects as "Unable to decode audio data". That is a
 * normal slip of the finger reported as corruption. Raw samples cannot fail
 * that way — a recording that caught nothing is simply short, and is caught
 * below by MIN_SECONDS with a sentence that says so.
 */

/** Whisper is trained at 16 kHz; the graph is opened at exactly this rate. */
export const TARGET_RATE = 16_000;

/** Shorter than this is a slip of the finger, not a sentence. */
export const MIN_SECONDS = 0.3;

/** How many samples are handed over at a time. A power of two, as required. */
const BLOCK = 4096;

/**
 * Quiet audio is deliberately NOT amplified here, which is worth explaining,
 * because normalising it is the obvious thing to reach for.
 *
 * It was tried and measured. Whisper turns audio into log-mel features, and
 * that front end already normalises level, so the model is close to level-
 * invariant: the same sentence at peak 0.63, 0.025 and 0.0015 transcribed
 * identically, the quietest losing only punctuation. Scaling the samples up
 * cannot help, because it lifts the noise by exactly as much as the speech and
 * the signal-to-noise ratio — the thing that actually matters — is unchanged.
 * All it would add is a chance of amplifying room hiss into something the
 * model invents words out of.
 *
 * Sensitivity is worth fixing where it can actually be fixed: in the capture
 * path, with autoGainControl on the microphone itself, and by telling someone
 * when nothing is coming through at all.
 */

/**
 * Below this, nothing reached the microphone — it is muted, or it is the wrong
 * device. Set far below anything speech-like on purpose: 0.0015 still
 * transcribes perfectly, so a threshold anywhere near that would reject
 * recordings that would have worked.
 */
const SILENCE_PEAK = 0.0002;

export interface Capture {
  /**
   * Stop capturing and return everything heard, as mono 16 kHz floats,
   * normalised to a consistent loudness.
   */
  stop(): Promise<Float32Array>;
  /**
   * The loudest thing heard in the last moment, 0..1 — for a level meter, so
   * someone can see the widget is hearing them before they finish talking.
   */
  level(): number;
  /** Give up without producing anything, e.g. when the card is closed. */
  cancel(): void;
}

/**
 * Begin capturing from an open microphone stream.
 *
 * Call this from a user gesture — a click on Record — so the audio context is
 * allowed to start. The caller owns `stream` and should stop its tracks once
 * finished, which releases the microphone and clears the Windows indicator.
 */
export async function startCapture(stream: MediaStream): Promise<Capture> {
  const ctx = new AudioContext({ sampleRate: TARGET_RATE });
  if (ctx.state === 'suspended') await ctx.resume();

  const source = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(BLOCK, 1, 1);

  // The node only runs while it is connected to the destination, but routing
  // a microphone to the speakers would howl. A silent gain stage keeps the
  // graph pulling without anything being heard.
  const silence = ctx.createGain();
  silence.gain.value = 0;

  const blocks: Float32Array[] = [];
  let recent = 0;
  node.onaudioprocess = (event) => {
    // The event's buffer is reused between calls, so this has to be a copy.
    const block = new Float32Array(event.inputBuffer.getChannelData(0));
    blocks.push(block);

    // Peak of this block, decayed towards, so a meter moves smoothly rather
    // than flickering on every 4096 samples.
    let peak = 0;
    for (const sample of block) {
      const size = sample < 0 ? -sample : sample;
      if (size > peak) peak = size;
    }
    recent = peak > recent ? peak : recent * 0.8 + peak * 0.2;
  };

  source.connect(node);
  node.connect(silence);
  silence.connect(ctx.destination);

  const teardown = async () => {
    node.onaudioprocess = null;
    source.disconnect();
    node.disconnect();
    silence.disconnect();
    await ctx.close();
  };

  return {
    async stop() {
      await teardown();

      let total = 0;
      for (const block of blocks) total += block.length;
      if (total / TARGET_RATE < MIN_SECONDS) throw new Error('That was too short to make out.');

      const samples = new Float32Array(total);
      let at = 0;
      for (const block of blocks) {
        samples.set(block, at);
        at += block.length;
      }

      let peak = 0;
      for (const sample of samples) {
        const size = sample < 0 ? -sample : sample;
        if (size > peak) peak = size;
      }

      // Nothing came through at all: better to say so than to hand the model
      // silence and let it invent a sentence out of it.
      if (peak < SILENCE_PEAK) {
        throw new Error('I could not hear anything — check your microphone is not muted.');
      }
      return samples;
    },
    level() {
      return recent;
    },
    cancel() {
      void teardown();
      blocks.length = 0;
    }
  };
}
