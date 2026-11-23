/**
 * Deterministic fake speech provider for local development and integration tests (C-4, C-5).
 *
 * Output depends only on the amount of audio written (sample counts and sample rate), never
 * on wall time or audio content, so the same frames always produce the same events:
 * - each `segmentSeconds` of received audio is one utterance, cycling through `phrases`;
 * - within an utterance, crossing each `interimEverySeconds` boundary emits at most one
 *   interim per write that reveals a proportional prefix of the phrase's words;
 * - reaching the end of an utterance emits its final with the full phrase.
 * Failure injection (`failAfterSeconds`, `closeAfterSeconds`, `unavailable`) drives error tests.
 *
 * Events are delivered on a microtask, like a network provider, so a listener is never
 * re-entered from inside `write`. Audio is counted and discarded, never stored.
 */
import {
  ProviderUnavailableError,
  type ProviderAudioFrame,
  type ProviderFailureReason,
  type SpeechProvider,
  type SpeechProviderEvent,
  type SpeechProviderListener,
  type SpeechProviderSession,
  type SpeechProviderStreamConfig,
} from "./speech-provider";

export const FAKE_PHRASES: readonly string[] = [
  "Welcome to today's lesson.",
  "These captions come from the deterministic test provider.",
  "Each segment covers two seconds of received audio.",
  "No speech recognition runs in this mode.",
];

export interface FakeProviderOptions {
  readonly segmentSeconds?: number;
  readonly interimEverySeconds?: number;
  readonly phrases?: readonly string[];
  /** Emit one `error` (`failed`) once this much audio was received. */
  readonly failAfterSeconds?: number;
  /** Emit `closed` once this much audio was received. */
  readonly closeAfterSeconds?: number;
  /** Reject `open` as if the provider were unreachable. */
  readonly unavailable?: boolean;
  /** Failure reason reported with `unavailable` (default `network_error`). */
  readonly unavailableReason?: ProviderFailureReason;
}

/** Observable counters for tests and local diagnostics. Never contains audio or text. */
export interface FakeSessionStats {
  readonly config: SpeechProviderStreamConfig;
  framesWritten: number;
  samplesWritten: number;
  closeCalls: number;
  eventsEmitted: number;
}

export interface FakeSpeechProvider extends SpeechProvider {
  readonly sessions: readonly FakeSessionStats[];
}

export function createFakeSpeechProvider(options: FakeProviderOptions = {}): FakeSpeechProvider {
  const segmentSeconds = options.segmentSeconds ?? 2;
  const interimEverySeconds = options.interimEverySeconds ?? 0.5;
  const phrases = options.phrases ?? FAKE_PHRASES;
  if (!(segmentSeconds > 0) || !(interimEverySeconds > 0) || phrases.length === 0) {
    throw new RangeError("Fake provider needs positive durations and at least one phrase.");
  }
  const sessions: FakeSessionStats[] = [];

  return {
    name: "fake",
    sessions,
    // Accepts every format the gateway negotiates: it only counts samples.
    supports: () => ({ ok: true }),
    async open(config, listener) {
      if (options.unavailable === true) {
        throw new ProviderUnavailableError(options.unavailableReason ?? "network_error", "Fake provider configured as unavailable.");
      }
      const stats: FakeSessionStats = { config, framesWritten: 0, samplesWritten: 0, closeCalls: 0, eventsEmitted: 0 };
      sessions.push(stats);
      return createFakeSession(config, listener, stats, { segmentSeconds, interimEverySeconds, phrases, options });
    },
  };
}

interface FakeScript {
  readonly segmentSeconds: number;
  readonly interimEverySeconds: number;
  readonly phrases: readonly string[];
  readonly options: FakeProviderOptions;
}

function createFakeSession(
  config: SpeechProviderStreamConfig,
  listener: SpeechProviderListener,
  stats: FakeSessionStats,
  script: FakeScript,
): SpeechProviderSession {
  let closed = false;
  let terminal = false;
  let segment = 0;
  let nextInterimAt = script.interimEverySeconds;

  const emit = (event: SpeechProviderEvent): void => {
    queueMicrotask(() => {
      if (closed) return;
      stats.eventsEmitted += 1;
      listener(event);
    });
  };

  const phrase = (index: number): string => script.phrases[index % script.phrases.length] ?? "";

  const advance = (seconds: number): void => {
    while (seconds >= (segment + 1) * script.segmentSeconds) {
      const start = segment * script.segmentSeconds;
      emit({ type: "final", text: phrase(segment), range: { startSeconds: start, endSeconds: start + script.segmentSeconds } });
      segment += 1;
      nextInterimAt = segment * script.segmentSeconds + script.interimEverySeconds;
    }
    if (seconds < nextInterimAt) return;
    const start = segment * script.segmentSeconds;
    const elapsed = seconds - start;
    const words = phrase(segment).split(" ");
    const shown = Math.max(1, Math.ceil((words.length * elapsed) / script.segmentSeconds));
    emit({ type: "interim", text: words.slice(0, shown).join(" "), range: { startSeconds: start, endSeconds: seconds } });
    nextInterimAt = start + script.interimEverySeconds * (Math.floor(elapsed / script.interimEverySeconds) + 1);
  };

  return {
    write(frame: ProviderAudioFrame) {
      if (closed || terminal) return;
      stats.framesWritten += 1;
      stats.samplesWritten += frame.sampleCount;
      const seconds = stats.samplesWritten / config.sampleRateHz;
      const { failAfterSeconds, closeAfterSeconds } = script.options;
      if (failAfterSeconds !== undefined && seconds >= failAfterSeconds) {
        terminal = true;
        emit({ type: "error", kind: "failed", reason: "injected", message: "Fake provider injected a mid-stream failure." });
        return;
      }
      if (closeAfterSeconds !== undefined && seconds >= closeAfterSeconds) {
        terminal = true;
        emit({ type: "closed" });
        return;
      }
      advance(seconds);
    },
    async close() {
      stats.closeCalls += 1;
      closed = true;
    },
  };
}
