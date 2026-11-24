/**
 * Media protocol v1 (C-9): the content script on the demo page <-> service worker, over one
 * long-lived port per injected observer (`MEDIA_PORT_NAME`), plus the side panel's navigation
 * request and reply (in `runtime-messages.ts`).
 *
 * - Service worker -> content script: `media.observe {sessionId}` starts observation;
 *   `media.seek {sessionId, requestId, mediaSeconds}` asks for one user-requested navigation;
 *   `media.release {sessionId}` ends observation (the port is then disconnected).
 * - Content script -> service worker: `media.state` (one `MediaStateReport`) and
 *   `media.unavailable` carry a per-session `seq` checked with the shared sequence guard, because
 *   their order defines the epochs. `media.seek-result` answers one `media.seek` by `requestId`.
 *
 * A port disconnect (page navigated or closed, observer released) closes the open epoch.
 * Every message is validated at receipt; the content script also accepts only its own session.
 */
import { z } from "zod";
import { protocolVersionSchema, sequenceSchema, sessionIdSchema } from "@accessibility/core/speech-protocol";
import { MEDIA_CAUSES, type MediaStateReport } from "../media/time-mapping";

export const MEDIA_PORT_NAME = "captions-media" as const;

/** Media time in seconds: finite and non-negative. A day bounds obviously wrong values. */
const mediaSecondsSchema = z.number().finite().nonnegative().max(86_400);
const requestIdSchema = z.number().int().nonnegative();

export const mediaStateReportSchema = z.object({
  cause: z.enum(MEDIA_CAUSES),
  wallClockMs: z.number().finite().nonnegative(),
  mediaSeconds: mediaSecondsSchema,
  // HTML allows any finite rate; browsers clamp to about 0.0625-16. Zero or negative is "not advancing".
  playbackRate: z.number().finite().min(-16).max(16),
  playing: z.boolean(),
}) satisfies z.ZodType<MediaStateReport>;

export const MEDIA_UNAVAILABLE_REASONS = ["no_media_element", "multiple_media_elements"] as const;
export type MediaUnavailableReason = (typeof MEDIA_UNAVAILABLE_REASONS)[number];

export const SEEK_FAILURES = ["not_seekable", "no_media_element"] as const;
export type SeekFailure = (typeof SEEK_FAILURES)[number];

export const mediaCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("media.observe"), protocolVersion: protocolVersionSchema, sessionId: sessionIdSchema }),
  z.object({
    type: z.literal("media.seek"),
    protocolVersion: protocolVersionSchema,
    sessionId: sessionIdSchema,
    requestId: requestIdSchema,
    mediaSeconds: mediaSecondsSchema,
  }),
  z.object({ type: z.literal("media.release"), protocolVersion: protocolVersionSchema, sessionId: sessionIdSchema }),
]);
export type MediaCommand = z.infer<typeof mediaCommandSchema>;

const mediaEnvelope = { protocolVersion: protocolVersionSchema, sessionId: sessionIdSchema };

export const mediaEventSchema = z.discriminatedUnion("type", [
  z.object({ ...mediaEnvelope, type: z.literal("media.state"), seq: sequenceSchema, state: mediaStateReportSchema }),
  z.object({
    ...mediaEnvelope,
    type: z.literal("media.unavailable"),
    seq: sequenceSchema,
    reason: z.enum(MEDIA_UNAVAILABLE_REASONS),
  }),
  z.object({
    ...mediaEnvelope,
    type: z.literal("media.seek-result"),
    requestId: requestIdSchema,
    outcome: z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), mediaSeconds: mediaSecondsSchema }),
      z.object({ ok: z.literal(false), reason: z.enum(SEEK_FAILURES) }),
    ]),
  }),
]);
export type MediaEvent = z.infer<typeof mediaEventSchema>;
