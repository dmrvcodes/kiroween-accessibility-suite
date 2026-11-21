/**
 * Owns the media resources of one capture session: MediaStream tracks, the AudioContext that
 * keeps the tab audible, and the AudioWorklet that produces PCM16 frames for the gateway (C-2).
 *
 * Raw audio exists only in transferred in-memory frames handed to `onFrame`; it is never stored.
 */
import { PCM16_CHANNELS, PCM16_ENCODING, type Pcm16AudioFrame, type Pcm16Format } from "../audio/audio-frame";
import { CaptionsError } from "../session/session-state";

export interface TrackLike {
  stop(): void;
  addEventListener(type: "ended", listener: () => void): void;
}
export interface StreamLike {
  getTracks(): TrackLike[];
}
export interface SourceNodeLike {
  connect(destination: unknown): unknown;
  disconnect(): void;
}
export interface AudioContextLike {
  readonly destination: unknown;
  readonly sampleRate: number;
  createMediaStreamSource(stream: StreamLike): SourceNodeLike;
  resume(): Promise<void>;
  close(): Promise<void>;
}
export interface Pcm16WorkletLike {
  /** AudioNode-compatible input owned by the adapter. */
  readonly input: unknown;
  disconnect(): void;
}

export interface TabAudioDeps {
  getUserMedia(streamId: string): Promise<StreamLike>;
  createAudioContext(): AudioContextLike;
  createPcm16Worklet(
    context: AudioContextLike,
    onFrame: (frame: Pcm16AudioFrame) => void,
    onError: (error: unknown) => void,
  ): Promise<Pcm16WorkletLike>;
}

export interface TabAudioHandlers {
  onFrame(frame: Pcm16AudioFrame): void;
  /** Called at most once when capture ends or the audio processor fails. */
  onEnded(error: CaptionsError | null): void;
}

export interface TabAudio {
  readonly format: Pcm16Format;
  /** Idempotent. Disconnects the graph, stops every track, and closes the context. */
  close(): Promise<void>;
}

export async function openTabAudio(
  streamId: string,
  deps: TabAudioDeps,
  handlers: TabAudioHandlers,
): Promise<TabAudio> {
  let stream: StreamLike;
  try {
    stream = await deps.getUserMedia(streamId);
  } catch (cause: unknown) {
    throw mapMediaError(cause);
  }

  let closing: Promise<void> | null = null;
  let ended = false;
  let context: AudioContextLike | null = null;
  let source: SourceNodeLike | null = null;
  let worklet: Pcm16WorkletLike | null = null;
  let nextFrameSeq = 0;
  let nextStartSample = 0;

  const close = (): Promise<void> => {
    closing ??= (async () => {
      const failures: unknown[] = [];
      const attempt = (step: () => void): void => {
        try {
          step();
        } catch (error: unknown) {
          failures.push(error);
        }
      };
      attempt(() => worklet?.disconnect());
      attempt(() => source?.disconnect());
      for (const track of stream.getTracks()) attempt(() => track.stop());
      if (context !== null) {
        try {
          await context.close();
        } catch (error: unknown) {
          failures.push(error);
        }
      }
      if (failures.length > 0) {
        throw new CaptionsError("cleanup_failed", "Failed to release every capture resource.", {
          cause: new AggregateError(failures),
        });
      }
    })();
    return closing;
  };

  const reportEnded = (error: CaptionsError | null): void => {
    if (ended || closing !== null) return;
    ended = true;
    handlers.onEnded(error);
  };

  try {
    context = deps.createAudioContext();
    source = context.createMediaStreamSource(stream);
    // Capturing a tab mutes it for the user. Routing the stream to the destination restores audibility.
    source.connect(context.destination);
    await context.resume();
    worklet = await deps.createPcm16Worklet(
      context,
      (frame) => {
        if (closing !== null || ended) return;
        if (
          frame.sampleRateHz !== context?.sampleRate ||
          frame.seq !== nextFrameSeq ||
          frame.startSample !== nextStartSample
        ) {
          reportEnded(new CaptionsError("capture_unavailable", "Audio processor emitted a discontinuous frame."));
          return;
        }
        nextFrameSeq += 1;
        nextStartSample += frame.sampleCount;
        handlers.onFrame(frame);
      },
      (error) => reportEnded(new CaptionsError("capture_unavailable", "Audio processor failed.", { cause: error })),
    );
    source.connect(worklet.input);
    for (const track of stream.getTracks()) track.addEventListener("ended", () => reportEnded(null));
  } catch (cause: unknown) {
    const original =
      cause instanceof CaptionsError
        ? cause
        : new CaptionsError("capture_unavailable", "Could not start the audio pipeline.", { cause });
    try {
      await close();
    } catch (cleanupError: unknown) {
      throw new CaptionsError("cleanup_failed", "Startup failed and some resources could not be released.", {
        cause: new AggregateError([original, cleanupError]),
      });
    }
    throw original;
  }

  return {
    format: { encoding: PCM16_ENCODING, sampleRateHz: context.sampleRate, channels: PCM16_CHANNELS },
    close,
  };
}

function mapMediaError(cause: unknown): CaptionsError {
  const name = cause instanceof Error ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new CaptionsError("capture_denied", "Tab capture permission was denied.", { cause });
  }
  return new CaptionsError("capture_unavailable", "The tab audio stream could not be opened.", { cause });
}
