/**
 * Runtime validation for every message that crosses an extension or network boundary.
 * Task 2 adds protocol versioning and sequence numbers; this slice validates shape only.
 */
import { z } from "zod";
import type { CaptionFailure, SessionState, TerminalReason } from "../session/session-state";
import type { CaptionSegment, LiveTranscript, TimeRange, TranscriptEvent } from "../transcript/live-transcript";

const failureCodeSchema = z.enum([
  "capture_denied",
  "unsupported_tab",
  "capture_unavailable",
  "socket_failed",
  "startup_failed",
  "cleanup_failed",
]);

export const failureSchema = z.object({
  code: failureCodeSchema,
  diagnostic: z.string(),
}) satisfies z.ZodType<CaptionFailure>;

export const terminalReasonSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user_stop") }),
  z.object({ kind: z.literal("tab_closed") }),
  z.object({ kind: z.literal("capture_ended") }),
  z.object({ kind: z.literal("error"), failure: failureSchema }),
]) satisfies z.ZodType<TerminalReason>;

const sessionIdSchema = z.string().min(1);
const tabIdSchema = z.number().int().nonnegative();

export const sessionStateSchema = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("stopped"), reason: terminalReasonSchema.nullable() }),
  z.object({ phase: z.literal("requesting"), sessionId: sessionIdSchema, tabId: tabIdSchema }),
  z.object({ phase: z.literal("connecting"), sessionId: sessionIdSchema, tabId: tabIdSchema }),
  z.object({ phase: z.literal("streaming"), sessionId: sessionIdSchema, tabId: tabIdSchema }),
  z.object({
    phase: z.literal("stopping"),
    sessionId: sessionIdSchema,
    tabId: tabIdSchema,
    reason: terminalReasonSchema,
  }),
]) satisfies z.ZodType<SessionState>;

const timeRangeSchema = z.object({
  startSeconds: z.number().finite().nonnegative(),
  endSeconds: z.number().finite().nonnegative(),
}) satisfies z.ZodType<TimeRange>;

const captionSegmentSchema = z.object({
  segmentId: z.string().min(1),
  revision: z.number().int().nonnegative(),
  text: z.string(),
  range: timeRangeSchema,
}) satisfies z.ZodType<CaptionSegment>;

export const transcriptEventSchema = z.object({
  type: z.enum(["interim", "final"]),
  sessionId: sessionIdSchema,
  segmentId: z.string().min(1),
  revision: z.number().int().nonnegative(),
  text: z.string(),
  range: timeRangeSchema,
}) satisfies z.ZodType<TranscriptEvent>;

export const liveTranscriptSchema = z.object({
  sessionId: sessionIdSchema.nullable(),
  interim: z.array(captionSegmentSchema),
  finals: z.array(captionSegmentSchema),
}) satisfies z.ZodType<LiveTranscript>;

// ---- Side panel <-> service worker (long-lived port) --------------------------------------

export const PANEL_PORT_NAME = "captions-panel" as const;

export const panelCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("session.start"), tabId: tabIdSchema }),
  z.object({ type: z.literal("session.stop"), sessionId: sessionIdSchema }),
]);
export type PanelCommand = z.infer<typeof panelCommandSchema>;

export interface SessionSnapshot {
  readonly state: SessionState;
  readonly transcript: LiveTranscript;
}

export const snapshotSchema = z.object({
  state: sessionStateSchema,
  transcript: liveTranscriptSchema,
}) satisfies z.ZodType<SessionSnapshot>;

export interface PanelEvent {
  readonly type: "session.snapshot";
  readonly snapshot: SessionSnapshot;
}

export const panelEventSchema = z.object({
  type: z.literal("session.snapshot"),
  snapshot: snapshotSchema,
}) satisfies z.ZodType<PanelEvent>;

// ---- Service worker -> offscreen document (runtime.sendMessage with response) --------------

export const offscreenCommandSchema = z.discriminatedUnion("type", [
  z.object({
    target: z.literal("offscreen"),
    type: z.literal("offscreen.start"),
    sessionId: sessionIdSchema,
    streamId: z.string().min(1),
    gatewayUrl: z.string().min(1),
  }),
  z.object({
    target: z.literal("offscreen"),
    type: z.literal("offscreen.stop"),
    sessionId: sessionIdSchema,
  }),
]);
export type OffscreenCommand = z.infer<typeof offscreenCommandSchema>;

export const offscreenResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), failure: failureSchema }),
]);
export type OffscreenResponse = z.infer<typeof offscreenResponseSchema>;

// ---- Offscreen document -> service worker (runtime.sendMessage) ------------------------------

export const offscreenEventSchema = z.discriminatedUnion("type", [
  z.object({
    target: z.literal("background"),
    type: z.literal("offscreen.transcript"),
    sessionId: sessionIdSchema,
    event: transcriptEventSchema,
  }),
  // Sent periodically while a session is live. Extension messages reset the MV3 service-worker
  // idle timer, so the coordinator is not terminated during a quiet session, and a coordinator
  // that lost its state (restart) learns about the orphaned capture and releases it.
  z.object({
    target: z.literal("background"),
    type: z.literal("offscreen.heartbeat"),
    sessionId: sessionIdSchema,
  }),
  z.object({
    target: z.literal("background"),
    type: z.literal("offscreen.ended"),
    sessionId: sessionIdSchema,
    outcome: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("capture_ended") }),
      z.object({ kind: z.literal("error"), failure: failureSchema }),
    ]),
  }),
]);
export type OffscreenEvent = z.infer<typeof offscreenEventSchema>;

// ---- Gateway WebSocket protocol (fake gateway in this slice) ------------------------------------

export const GATEWAY_PROTOCOL_VERSION = 1 as const;

export interface StreamConfigureMessage {
  readonly type: "stream.configure";
  readonly protocolVersion: typeof GATEWAY_PROTOCOL_VERSION;
  readonly sessionId: string;
  readonly encoding: string;
  readonly language: "en";
}

export const gatewayServerMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stream.ready"), sessionId: sessionIdSchema }),
  z.object({ type: z.literal("stream.error"), reason: z.string() }),
  z.object({ type: z.literal("transcript"), event: transcriptEventSchema }),
]);
export type GatewayServerMessage = z.infer<typeof gatewayServerMessageSchema>;
