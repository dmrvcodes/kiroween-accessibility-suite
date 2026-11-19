/**
 * Owns the media resources of one capture session: MediaStream tracks, the AudioContext that
 * keeps the tab audible, and the recorder that produces chunks for the gateway (C-2).
 *
 * Raw audio exists only in memory as chunks handed to `onChunk`; it is never stored.
 * Task 4 replaces the recorder with an AudioWorklet that emits bounded PCM16 frames.
 */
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
  createMediaStreamSource(stream: StreamLike): SourceNodeLike;
  resume(): Promise<void>;
  close(): Promise<void>;
}
export interface RecorderLike {
  readonly mimeType: string;
  start(): void;
  stop(): void;
}

export interface TabAudioDeps {
  getUserMedia(streamId: string): Promise<StreamLike>;
  createAudioContext(): AudioContextLike;
  createRecorder(stream: StreamLike, onChunk: (chunk: Blob) => void, onError: (error: unknown) => void): RecorderLike;
}

export interface TabAudioHandlers {
  onChunk(chunk: Blob): void;
  /** Called at most once when the browser ends the capture (tab closed, capture revoked) or the recorder fails. */
  onEnded(error: CaptionsError | null): void;
}

export interface TabAudio {
  /** MIME type of the chunks passed to `onChunk`, sent to the gateway during negotiation. */
  readonly encoding: string;
  /** Idempotent. Stops recorder, disconnects the audio graph, stops every track, closes the context. */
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
  let recorder: RecorderLike | null = null;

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
      attempt(() => recorder?.stop());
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

    recorder = deps.createRecorder(
      stream,
      (chunk) => {
        if (closing === null) handlers.onChunk(chunk);
      },
      (error) =>
        reportEnded(new CaptionsError("capture_unavailable", "Audio recorder failed.", { cause: error })),
    );
    for (const track of stream.getTracks()) track.addEventListener("ended", () => reportEnded(null));
    recorder.start();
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

  return { encoding: recorder.mimeType, close };
}

function mapMediaError(cause: unknown): CaptionsError {
  const name = cause instanceof Error ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new CaptionsError("capture_denied", "Tab capture permission was denied.", { cause });
  }
  return new CaptionsError("capture_unavailable", "The tab audio stream could not be opened.", { cause });
}
