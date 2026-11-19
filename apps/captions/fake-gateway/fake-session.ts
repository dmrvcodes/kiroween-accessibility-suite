/**
 * Deterministic fake gateway session (task 1 only; the real gateway is task 5).
 *
 * Protocol: client sends `stream.configure`, server answers `stream.ready`, client sends binary
 * audio frames. After the first audio frame the server plays a fixed caption script containing
 * interim revisions and finals. Audio is counted and discarded, never stored.
 *
 * Runs directly under Node type stripping, so it uses only type imports from extension code.
 */
import type { TranscriptEvent } from "../src/transcript/live-transcript.ts";

export const FAKE_PROTOCOL_VERSION = 1;

export type ServerMessage =
  | { readonly type: "stream.ready"; readonly sessionId: string }
  | { readonly type: "stream.error"; readonly reason: string }
  | { readonly type: "transcript"; readonly event: TranscriptEvent };

export type SessionOutput =
  | { readonly kind: "send"; readonly message: ServerMessage }
  | { readonly kind: "schedule"; readonly delayMs: number; readonly message: ServerMessage }
  | { readonly kind: "close"; readonly code: number; readonly reason: string };

export interface ScriptStep {
  readonly delayMs: number;
  readonly event: TranscriptEvent;
}

export function captionScript(sessionId: string): readonly ScriptStep[] {
  const step = (
    delayMs: number,
    type: "interim" | "final",
    segmentId: string,
    revision: number,
    text: string,
    startSeconds: number,
    endSeconds: number,
  ): ScriptStep => ({
    delayMs,
    event: { type, sessionId, segmentId, revision, text, range: { startSeconds, endSeconds } },
  });
  return [
    step(300, "interim", "seg-1", 0, "Welcome to", 0, 0.8),
    step(700, "interim", "seg-1", 1, "Welcome to today's lesson", 0, 1.6),
    step(1100, "final", "seg-1", 2, "Welcome to today's lesson.", 0, 1.8),
    step(1500, "interim", "seg-2", 0, "These captions come", 1.8, 2.9),
    step(1900, "final", "seg-2", 1, "These captions come from the local test gateway.", 1.8, 4.2),
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export class FakeGatewaySession {
  #sessionId: string | null = null;
  #scriptStarted = false;
  #closed = false;
  #audioFrames = 0;
  #audioBytes = 0;

  get audioFrames(): number {
    return this.#audioFrames;
  }

  get audioBytes(): number {
    return this.#audioBytes;
  }

  handleText(text: string): SessionOutput[] {
    if (this.#closed) return [];
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return this.#reject("Malformed JSON.");
    }
    if (
      !isRecord(json) ||
      json["type"] !== "stream.configure" ||
      json["protocolVersion"] !== FAKE_PROTOCOL_VERSION ||
      typeof json["sessionId"] !== "string" ||
      json["sessionId"].length === 0 ||
      typeof json["encoding"] !== "string" ||
      json["language"] !== "en"
    ) {
      return this.#reject("Unsupported or invalid stream.configure message.");
    }
    if (this.#sessionId !== null) return this.#reject("Stream is already configured.");
    this.#sessionId = json["sessionId"];
    return [{ kind: "send", message: { type: "stream.ready", sessionId: this.#sessionId } }];
  }

  handleBinary(byteLength: number): SessionOutput[] {
    if (this.#closed) return [];
    if (this.#sessionId === null) return this.#reject("Audio received before stream.configure.");
    this.#audioFrames += 1;
    this.#audioBytes += byteLength;
    if (this.#scriptStarted) return [];
    this.#scriptStarted = true;
    return captionScript(this.#sessionId).map((step) => ({
      kind: "schedule",
      delayMs: step.delayMs,
      message: { type: "transcript", event: step.event },
    }));
  }

  #reject(reason: string): SessionOutput[] {
    this.#closed = true;
    return [
      { kind: "send", message: { type: "stream.error", reason } },
      { kind: "close", code: 1008, reason: "policy violation" },
    ];
  }
}
