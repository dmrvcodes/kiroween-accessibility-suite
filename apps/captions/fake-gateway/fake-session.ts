/**
 * Deterministic fake gateway session speaking gateway protocol v1 (the real gateway is task 5).
 * See `src/protocol/gateway-messages.ts` for the contract.
 *
 * - Client sends `stream.configure`; the server answers `stream.ready` (seq 0).
 * - Each audio chunk is an `audio.frame` text header (seq 0, 1, 2, ...) followed by exactly one
 *   binary message of the declared size. After the first complete frame the server plays a
 *   fixed caption script (seg-1: two interims + final; seg-2: interim + final).
 * - Any violation (malformed JSON or shape, unsupported version, reconfiguration, other session,
 *   audio without a header, size mismatch, duplicate or decreasing seq) gets a typed
 *   `stream.end` and the socket is closed with 1008.
 * - Audio is counted and discarded, never stored.
 *
 * Runs directly under Node type stripping, so it uses only type imports from extension code and
 * validates by hand. `tests/fake-gateway.test.ts` checks every output against the extension schema.
 */
import type { ProtocolVersion } from "../src/protocol/common.ts";
import type { GatewayEndCode, GatewayServerMessage } from "../src/protocol/gateway-messages.ts";
import type { TranscriptEvent } from "../src/transcript/live-transcript.ts";

export const FAKE_PROTOCOL_VERSION: ProtocolVersion = 1;
/** Must equal MAX_GATEWAY_MESSAGE_BYTES (checked in tests). */
export const FAKE_MAX_MESSAGE_BYTES = 1024 * 1024;

export type SessionOutput =
  | { readonly kind: "send"; readonly message: GatewayServerMessage }
  | { readonly kind: "schedule"; readonly delayMs: number; readonly message: GatewayServerMessage }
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

function isSeq(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export class FakeGatewaySession {
  #sessionId: string | null = null;
  #scriptStarted = false;
  #closed = false;
  #audioFrames = 0;
  #audioBytes = 0;
  #nextServerSeq = 0;
  #lastAudioSeq: number | null = null;
  #pendingFrame: { readonly byteLength: number; readonly startSample: number; readonly sampleCount: number } | null = null;
  #lastEndSample: number | null = null;

  get audioFrames(): number {
    return this.#audioFrames;
  }

  get audioBytes(): number {
    return this.#audioBytes;
  }

  get closed(): boolean {
    return this.#closed;
  }

  handleText(text: string): SessionOutput[] {
    if (this.#closed) return [];
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      // The parse error itself carries no useful detail beyond "not JSON".
      return this.fail("malformed_message", "Malformed JSON.");
    }
    if (!isRecord(json)) return this.fail("malformed_message", "Message is not an object.");
    // Same classification as the extension's parseMessage: absent version is malformed.
    if (!("protocolVersion" in json)) return this.fail("malformed_message", "protocolVersion is missing.");
    if (json["protocolVersion"] !== FAKE_PROTOCOL_VERSION) {
      return this.fail("unsupported_version", `Only protocol version ${FAKE_PROTOCOL_VERSION} is supported.`);
    }
    switch (json["type"]) {
      case "stream.configure":
        return this.#configure(json);
      case "audio.frame":
        return this.#audioHeader(json);
      default:
        return this.fail("malformed_message", "Unknown message type.");
    }
  }

  handleBinary(byteLength: number): SessionOutput[] {
    if (this.#closed) return [];
    if (this.#sessionId === null) return this.fail("not_configured", "Audio received before stream.configure.");
    if (this.#pendingFrame === null) return this.fail("bad_sequence", "Audio received without an audio.frame header.");
    if (this.#pendingFrame.byteLength !== byteLength) return this.fail("bad_sequence", "Audio size does not match its header.");
    this.#lastEndSample = this.#pendingFrame.startSample + this.#pendingFrame.sampleCount;
    this.#pendingFrame = null;
    this.#audioFrames += 1;
    this.#audioBytes += byteLength;
    if (this.#scriptStarted) return [];
    this.#scriptStarted = true;
    const sessionId = this.#sessionId;
    return captionScript(sessionId).map((step) => ({
      kind: "schedule",
      delayMs: step.delayMs,
      message: { type: "transcript", protocolVersion: FAKE_PROTOCOL_VERSION, seq: this.#seq(), sessionId, event: step.event },
    }));
  }

  /** Ends the stream with a typed reason, e.g. for transport-level errors detected by the server. */
  fail(code: GatewayEndCode, message: string): SessionOutput[] {
    if (this.#closed) return [];
    this.#closed = true;
    return [
      {
        kind: "send",
        message: {
          type: "stream.end",
          protocolVersion: FAKE_PROTOCOL_VERSION,
          seq: this.#seq(),
          sessionId: this.#sessionId,
          reason: { code, message },
        },
      },
      { kind: "close", code: code === "frame_too_large" ? 1009 : 1008, reason: "policy violation" },
    ];
  }

  #configure(json: Record<string, unknown>): SessionOutput[] {
    if (this.#sessionId !== null) return this.fail("invalid_configuration", "Stream is already configured.");
    const sessionId = json["sessionId"];
    const encoding = json["encoding"];
    const sampleRateHz = json["sampleRateHz"];
    if (
      typeof sessionId !== "string" ||
      sessionId.length === 0 ||
      encoding !== "pcm_s16le" ||
      typeof sampleRateHz !== "number" ||
      !Number.isInteger(sampleRateHz) ||
      sampleRateHz <= 0 ||
      sampleRateHz > 384_000 ||
      json["channels"] !== 1 ||
      json["language"] !== "en"
    ) {
      return this.fail("invalid_configuration", "Unsupported or invalid stream.configure message.");
    }
    this.#sessionId = sessionId;
    return [
      { kind: "send", message: { type: "stream.ready", protocolVersion: FAKE_PROTOCOL_VERSION, seq: this.#seq(), sessionId } },
    ];
  }

  #audioHeader(json: Record<string, unknown>): SessionOutput[] {
    if (this.#sessionId === null) return this.fail("not_configured", "audio.frame received before stream.configure.");
    if (json["sessionId"] !== this.#sessionId) return this.fail("stale_session", "audio.frame names another session.");
    const seq = json["seq"];
    const byteLength = json["byteLength"];
    const startSample = json["startSample"];
    const sampleCount = json["sampleCount"];
    if (
      !isSeq(seq) ||
      !isSeq(startSample) ||
      typeof sampleCount !== "number" ||
      !Number.isInteger(sampleCount) ||
      sampleCount <= 0 ||
      typeof byteLength !== "number" ||
      !Number.isInteger(byteLength) ||
      byteLength <= 0 ||
      byteLength > FAKE_MAX_MESSAGE_BYTES ||
      byteLength !== sampleCount * 2
    ) {
      return this.fail("malformed_message", "Invalid audio.frame header.");
    }
    if (this.#pendingFrame !== null) return this.fail("bad_sequence", "audio.frame header without its audio.");
    if (this.#lastAudioSeq !== null && seq <= this.#lastAudioSeq) {
      return this.fail("bad_sequence", seq === this.#lastAudioSeq ? "Duplicate audio seq." : "Out-of-order audio seq.");
    }
    if (this.#lastEndSample !== null && startSample < this.#lastEndSample) {
      return this.fail("bad_sequence", "Audio capture timing overlaps an accepted frame.");
    }
    this.#lastAudioSeq = seq;
    this.#pendingFrame = { byteLength, startSample, sampleCount };
    return [];
  }

  #seq(): number {
    const seq = this.#nextServerSeq;
    this.#nextServerSeq += 1;
    return seq;
  }
}
