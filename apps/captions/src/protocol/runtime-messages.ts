/**
 * Extension runtime protocol v1 (C-2, C-4).
 *
 * Boundaries
 * - Side panel -> service worker (named port): `panel.initialize`, `session.start`, `session.stop`,
 *   `access.submit`, for saved transcripts (Task 11) `archive.open`, `bookmark.create`, `bookmark.remove`, and
 *   for source navigation (Task 12) `media.navigate {requestId, sessionId, blockId}`.
 * - Service worker -> side panel (same port): `session.snapshot`, `access.snapshot`,
 *   `archive.snapshot` (saved-session list and save status, broadcast), and the replies
 *   `archive.transcript` / `archive.failed` / `media.navigation` (only to the requesting port).
 *   Export to Reader (Task 13): `export.create {requestId, documentId, resumeBlockId?}` is
 *   answered with `export.ready {fileName, json, resume}` or `export.failed {failure}` to the
 *   requesting port only. The full document is
 *   sent only in `archive.transcript`; search runs in the panel on that document, so the protocol
 *   has no search message.
 * - Service worker -> offscreen document (`runtime.sendMessage` with response):
 *   `offscreen.start`, `offscreen.stop`, answered by an `OffscreenResponse`.
 * - Offscreen document -> service worker (`runtime.sendMessage`): `offscreen.transcript`,
 *   `offscreen.heartbeat`, `offscreen.audio-gap`, `offscreen.connection-lost`,
 *   `offscreen.connection-restored`, `offscreen.capture-clock` (Task 12), `offscreen.ended`. These carry a per-session `seq` checked with
 *   `sequence-guard.ts`, because they change session state and their order matters.
 *
 * Panel intents and offscreen commands carry no `seq`: they are idempotent, keyed by session
 * ID and checked against the current session by their receiver. Snapshots carry no `seq`:
 * each one is a complete state, a port delivers in order, and a new port is opened after a
 * service-worker restart.
 */
import { z } from "zod";
import { ACCESS_FAILURE_CODES, type AccessView } from "../access/access-state";
import type { AudioGap } from "../audio/bounded-audio-queue";
import type { CaptionFailure, SessionState } from "../session/session-state";
import {
  MAX_INTERIM_SEGMENTS,
  MAX_VIEW_ENTRIES,
  type CaptionSegment,
  type TranscriptEntry,
  type TranscriptView,
} from "../transcript/transcript-reducer";
import {
  TRANSCRIPT_GAP_REASONS,
  protocolVersionSchema,
  segmentIdSchema,
  sequenceSchema,
  sessionIdSchema,
  timeRangeSchema,
  transcriptEventSchema,
  MAX_ACCESS_CODE_LENGTH,
  MAX_STREAM_CREDENTIAL_LENGTH,
  type ProtocolVersion,
} from "@accessibility/core/speech-protocol";
import {
  BOOKMARK_LABEL_MAX_LENGTH,
  bookmarkSchema,
  copyBookmark,
  copyDocument,
  deserializeTransferBundle,
  documentSchema,
} from "@accessibility/core";
import {
  EXPORT_FILE_NAME_PATTERN,
  MAX_EXPORT_BYTES,
  RESUME_OUTCOMES,
  utf8ByteLength,
  type ResumeOutcome,
} from "../transcript/transcript-export";
import {
  EXPORT_FAILURES,
  type ExportFailure,
  ARCHIVE_FAILURES,
  ARCHIVE_ISSUES,
  ARCHIVE_OPERATIONS,
  MAX_LISTED_SESSIONS,
  SAVED_SESSION_STATUSES,
  type ArchiveFailure,
  type ArchiveOperation,
  type ArchiveView,
  type OpenedTranscript,
  type SavedSessionSummary,
} from "../transcript/archive-view";
import { failureSchema, terminalReasonSchema } from "./common";
import { MEDIA_STATUSES, type MediaView } from "../media/media-session";
import { UNMAPPED_REASONS, type MediaMapping } from "../media/time-mapping";

/** Media seconds as carried to the panel: finite and non-negative. */
const mediaSecondsSchema = z.number().finite().nonnegative();

export const mediaMappingSchema = z.discriminatedUnion("status", [
  z
    .object({ status: z.literal("mapped"), startSeconds: mediaSecondsSchema, endSeconds: mediaSecondsSchema })
    .refine((mapping) => mapping.endSeconds >= mapping.startSeconds, { message: "media range is reversed" }),
  z.object({ status: z.literal("unmapped"), reason: z.enum(UNMAPPED_REASONS) }),
]) satisfies z.ZodType<MediaMapping>;

export const mediaViewSchema = z.object({ status: z.enum(MEDIA_STATUSES) }) satisfies z.ZodType<MediaView>;

/** Why a source navigation request did not move the video (C-9). */
export const NAVIGATION_FAILURES = [
  "not_observing",
  "unknown_block",
  "unmapped",
  "not_seekable",
  "no_media_element",
  "no_response",
] as const;
export type NavigationFailure = (typeof NAVIGATION_FAILURES)[number];

export type NavigationOutcome =
  | { readonly kind: "moved"; readonly mediaSeconds: number }
  | { readonly kind: "failed"; readonly reason: NavigationFailure };

const navigationOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("moved"), mediaSeconds: mediaSecondsSchema }),
  z.object({ kind: z.literal("failed"), reason: z.enum(NAVIGATION_FAILURES) }),
]) satisfies z.ZodType<NavigationOutcome>;

const tabIdSchema = z.number().int().nonnegative();
const requestIdSchema = z.number().int().nonnegative();
/** Document, block and bookmark IDs: opaque, bounded. */
const documentIdSchema = z.string().min(1).max(512);

export const sessionStateSchema = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("stopped"), reason: terminalReasonSchema.nullable() }),
  // `waking`: Start is waiting for the caption service to start after a quiet period (Task 15.c).
  z.object({ phase: z.literal("requesting"), sessionId: sessionIdSchema, tabId: tabIdSchema, waking: z.boolean().optional() }),
  z.object({ phase: z.literal("connecting"), sessionId: sessionIdSchema, tabId: tabIdSchema }),
  z.object({ phase: z.literal("streaming"), sessionId: sessionIdSchema, tabId: tabIdSchema }),
  z.object({ phase: z.literal("reconnecting"), sessionId: sessionIdSchema, tabId: tabIdSchema }),
  z.object({
    phase: z.literal("stopping"),
    sessionId: sessionIdSchema,
    tabId: tabIdSchema,
    reason: terminalReasonSchema,
  }),
  z.object({
    phase: z.literal("failed"),
    sessionId: sessionIdSchema,
    tabId: tabIdSchema,
    reason: z.object({ kind: z.literal("error"), failure: failureSchema }),
  }),
]) satisfies z.ZodType<SessionState>;

const revisionSchema = z.number().int().nonnegative();

const captionSegmentSchema = z.object({
  segmentId: segmentIdSchema,
  revision: revisionSchema,
  text: z.string(),
  range: timeRangeSchema,
}) satisfies z.ZodType<CaptionSegment>;

const transcriptEntrySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("caption"),
    id: z.string().min(1),
    segmentId: segmentIdSchema,
    revision: revisionSchema,
    text: z.string(),
    range: timeRangeSchema,
    media: mediaMappingSchema.optional(),
  }),
  z.object({
    kind: z.literal("gap"),
    id: z.string().min(1),
    text: z.string(),
    range: timeRangeSchema,
    reasons: z.array(z.enum(TRANSCRIPT_GAP_REASONS)),
  }),
]) satisfies z.ZodType<TranscriptEntry>;

export const transcriptViewSchema = z.object({
  sessionId: sessionIdSchema.nullable(),
  interim: z.array(captionSegmentSchema).max(MAX_INTERIM_SEGMENTS),
  entries: z.array(transcriptEntrySchema).max(MAX_VIEW_ENTRIES),
  omittedEntryCount: z.number().int().nonnegative(),
}) satisfies z.ZodType<TranscriptView>;

// ---- Side panel <-> service worker (long-lived port) --------------------------------------

export const PANEL_PORT_NAME = "captions-panel" as const;

export const panelCommandSchema = z.discriminatedUnion("type", [
  // Sent only after the panel has installed its message listener. The worker answers with fresh
  // session, access and archive snapshots, avoiding reliance on an unsolicited connect-time post.
  // `reason`: `open` starts a panel view; `reconnect` restores the port after the service worker
  // stopped. Only `open` sends the gateway pre-warm (Task 15.c).
  z.object({
    type: z.literal("panel.initialize"),
    protocolVersion: protocolVersionSchema,
    reason: z.enum(["open", "reconnect"]),
  }),
  z.object({ type: z.literal("session.start"), protocolVersion: protocolVersionSchema, tabId: tabIdSchema }),
  z.object({ type: z.literal("session.stop"), protocolVersion: protocolVersionSchema, sessionId: sessionIdSchema }),
  // The access code goes to the service worker once, is exchanged and is then dropped.
  z.object({
    type: z.literal("access.submit"),
    protocolVersion: protocolVersionSchema,
    accessCode: z.string().trim().min(1).max(MAX_ACCESS_CODE_LENGTH),
  }),
  // Saved transcripts (Task 11). Each request carries a panel-chosen `requestId` that the
  // response echoes, so the panel can drop a response to a request it has superseded.
  z.object({
    type: z.literal("archive.open"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    documentId: documentIdSchema,
  }),
  z.object({
    type: z.literal("bookmark.create"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    documentId: documentIdSchema,
    blockId: documentIdSchema,
    // Checked again by core `createBookmark` (trimmed, non-blank, at most 200 code points).
    label: z.string().max(BOOKMARK_LABEL_MAX_LENGTH * 4).optional(),
  }),
  z.object({
    type: z.literal("bookmark.remove"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    documentId: documentIdSchema,
    bookmarkId: documentIdSchema,
  }),
  // Export to Reader (Task 13). The service worker builds the bundle from its own document; the
  // panel names only the document and, from the recovery view, the selected caption block.
  z.object({
    type: z.literal("export.create"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    documentId: documentIdSchema,
    resumeBlockId: documentIdSchema.optional(),
  }),
  // Source navigation (Task 12): move the demo video to the mapped start of a finalized caption.
  // The service worker maps the block itself; the panel never supplies a media time.
  z.object({
    type: z.literal("media.navigate"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    sessionId: sessionIdSchema,
    blockId: documentIdSchema,
  }),
]);
export type PanelCommand = z.infer<typeof panelCommandSchema>;

export interface SessionSnapshot {
  readonly state: SessionState;
  readonly transcript: TranscriptView;
  /** Media observation of the session (Task 12); absent or `none` when there is no supported video. */
  readonly media?: MediaView | undefined;
}

export const snapshotSchema = z.object({
  state: sessionStateSchema,
  transcript: transcriptViewSchema,
  media: mediaViewSchema.optional(),
}) satisfies z.ZodType<SessionSnapshot>;

export const accessViewSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none"), reason: z.enum(ACCESS_FAILURE_CODES).nullable() }),
  // `waking`: the caption service is starting after a quiet period (Task 15.c).
  z.object({ status: z.literal("exchanging"), waking: z.boolean().optional() }),
  z.object({ status: z.literal("ready"), expiresAt: z.number().int().positive() }),
]) satisfies z.ZodType<AccessView>;

const savedSessionSummarySchema = z.object({
  documentId: documentIdSchema,
  title: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  captionCount: z.number().int().nonnegative(),
  gapCount: z.number().int().nonnegative(),
  lastEndSeconds: z.number().finite().nonnegative(),
  status: z.enum(SAVED_SESSION_STATUSES),
}) satisfies z.ZodType<SavedSessionSummary>;

export const archiveViewSchema = z.object({
  sessions: z.array(savedSessionSummarySchema).max(MAX_LISTED_SESSIONS),
  omittedSessionCount: z.number().int().nonnegative(),
  saveIssue: z.enum(ARCHIVE_ISSUES).nullable(),
  listIssue: z.enum(ARCHIVE_ISSUES).nullable(),
}) satisfies z.ZodType<ArchiveView>;

/** Full document and bookmarks, validated with the shared core schemas and rebuilt as allowlisted copies. */
export const openedTranscriptSchema = z.object({
  document: documentSchema.transform((document) => copyDocument(document)),
  bookmarks: z.array(bookmarkSchema.transform((bookmark) => copyBookmark(bookmark))),
  status: z.enum(SAVED_SESSION_STATUSES),
});

export type PanelEvent =
  | { readonly type: "session.snapshot"; readonly protocolVersion: ProtocolVersion; readonly snapshot: SessionSnapshot }
  | { readonly type: "access.snapshot"; readonly protocolVersion: ProtocolVersion; readonly access: AccessView }
  | { readonly type: "archive.snapshot"; readonly protocolVersion: ProtocolVersion; readonly archive: ArchiveView }
  | {
      readonly type: "archive.transcript";
      readonly protocolVersion: ProtocolVersion;
      readonly requestId: number;
      readonly operation: ArchiveOperation;
      readonly transcript: OpenedTranscript;
    }
  | {
      readonly type: "archive.failed";
      readonly protocolVersion: ProtocolVersion;
      readonly requestId: number;
      readonly operation: ArchiveOperation;
      readonly documentId: string;
      readonly failure: ArchiveFailure;
    }
  | {
      readonly type: "media.navigation";
      readonly protocolVersion: ProtocolVersion;
      readonly requestId: number;
      readonly blockId: string;
      readonly outcome: NavigationOutcome;
    }
  | ExportReadyEvent
  | {
      readonly type: "export.failed";
      readonly protocolVersion: ProtocolVersion;
      readonly requestId: number;
      readonly documentId: string;
      readonly failure: ExportFailure;
    };

/** A serialized transfer bundle ready to be saved as a file by the panel (Task 13). */
export interface ExportReadyEvent {
  readonly type: "export.ready";
  readonly protocolVersion: ProtocolVersion;
  readonly requestId: number;
  readonly documentId: string;
  readonly fileName: string;
  /** UTF-8 JSON of a core transfer bundle, at most `MAX_EXPORT_BYTES` bytes. */
  readonly json: string;
  readonly resume: ResumeOutcome;
}

/**
 * The bundle JSON is validated again at receipt: it must be a valid core transfer bundle from
 * Captions for the named document, within Reader's size limit, and carry a resume target exactly
 * when `resume` is `included`. The panel never saves a file it could not import into Reader.
 */
const exportReadySchema = z
  .object({
    type: z.literal("export.ready"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    documentId: documentIdSchema,
    fileName: z.string().regex(EXPORT_FILE_NAME_PATTERN),
    // UTF-16 length never exceeds the UTF-8 byte length, so this bound is checked before encoding.
    json: z.string().min(1).max(MAX_EXPORT_BYTES),
    resume: z.enum(RESUME_OUTCOMES),
  })
  .superRefine((event, context) => {
    if (utf8ByteLength(event.json) > MAX_EXPORT_BYTES) {
      context.addIssue({ code: "custom", message: "bundle is too large", path: ["json"] });
      return;
    }
    const bundle = deserializeTransferBundle(event.json);
    if (!bundle.ok) {
      context.addIssue({ code: "custom", message: "bundle is invalid", path: ["json"] });
      return;
    }
    if (bundle.value.sourceApp !== "captions" || bundle.value.document.id !== event.documentId) {
      context.addIssue({ code: "custom", message: "bundle belongs to another document", path: ["json"] });
    }
    if ((bundle.value.resumeTarget !== undefined) !== (event.resume === "included")) {
      context.addIssue({ code: "custom", message: "resume outcome does not match the bundle", path: ["resume"] });
    }
  }) satisfies z.ZodType<ExportReadyEvent>;

export const panelEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("session.snapshot"), protocolVersion: protocolVersionSchema, snapshot: snapshotSchema }),
  z.object({ type: z.literal("access.snapshot"), protocolVersion: protocolVersionSchema, access: accessViewSchema }),
  z.object({ type: z.literal("archive.snapshot"), protocolVersion: protocolVersionSchema, archive: archiveViewSchema }),
  z
    .object({
      type: z.literal("archive.transcript"),
      protocolVersion: protocolVersionSchema,
      requestId: requestIdSchema,
      operation: z.enum(ARCHIVE_OPERATIONS),
      transcript: openedTranscriptSchema,
    })
    .refine(
      (event) => event.transcript.bookmarks.every((bookmark) => bookmark.documentId === event.transcript.document.id),
      { message: "bookmark belongs to another document", path: ["transcript", "bookmarks"] },
    ),
  z.object({
    type: z.literal("archive.failed"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    operation: z.enum(ARCHIVE_OPERATIONS),
    documentId: documentIdSchema,
    failure: z.enum(ARCHIVE_FAILURES),
  }),
  z.object({
    type: z.literal("media.navigation"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    blockId: documentIdSchema,
    outcome: navigationOutcomeSchema,
  }),
  exportReadySchema,
  z.object({
    type: z.literal("export.failed"),
    protocolVersion: protocolVersionSchema,
    requestId: requestIdSchema,
    documentId: documentIdSchema,
    failure: z.enum(EXPORT_FAILURES),
  }),
]) satisfies z.ZodType<PanelEvent>;

// ---- Service worker -> offscreen document ------------------------------------------------

export const offscreenCommandSchema = z.discriminatedUnion("type", [
  z.object({
    target: z.literal("offscreen"),
    type: z.literal("offscreen.start"),
    protocolVersion: protocolVersionSchema,
    sessionId: sessionIdSchema,
    streamId: z.string().min(1),
    gatewayUrl: z.string().min(1),
    credential: z.string().min(1).max(MAX_STREAM_CREDENTIAL_LENGTH),
  }),
  z.object({
    target: z.literal("offscreen"),
    type: z.literal("offscreen.stop"),
    protocolVersion: protocolVersionSchema,
    sessionId: sessionIdSchema,
  }),
]);
export type OffscreenCommand = z.infer<typeof offscreenCommandSchema>;

/** Outcome of an offscreen command, without the wire envelope. Used by the coordinator and controller. */
export type OffscreenResult = { readonly ok: true } | { readonly ok: false; readonly failure: CaptionFailure };

export const offscreenResponseSchema = z.discriminatedUnion("ok", [
  z.object({ protocolVersion: protocolVersionSchema, ok: z.literal(true) }),
  z.object({ protocolVersion: protocolVersionSchema, ok: z.literal(false), failure: failureSchema }),
]);
export type OffscreenResponse = z.infer<typeof offscreenResponseSchema>;

// ---- Offscreen document -> service worker -------------------------------------------------

const offscreenEnvelope = {
  target: z.literal("background"),
  protocolVersion: protocolVersionSchema,
  sessionId: sessionIdSchema,
  seq: sequenceSchema,
};

export const offscreenEventSchema = z.discriminatedUnion("type", [
  z
    .object({ ...offscreenEnvelope, type: z.literal("offscreen.transcript"), event: transcriptEventSchema })
    .refine((message) => message.event.sessionId === message.sessionId, {
      message: "transcript event belongs to another session",
      path: ["event", "sessionId"],
    }),
  // Sent periodically while a session is live. Extension messages reset the MV3 service-worker
  // idle timer, so the coordinator is not terminated during a quiet session, and a coordinator
  // that lost its state (restart) learns about the orphaned capture and releases it.
  z.object({ ...offscreenEnvelope, type: z.literal("offscreen.heartbeat") }),
  z.object({
    ...offscreenEnvelope,
    type: z.literal("offscreen.audio-gap"),
    gap: z
      .object({
        reason: z.enum(["buffer_overflow", "connection_lost"]),
        startSeconds: z.number().finite().nonnegative(),
        endSeconds: z.number().finite().nonnegative(),
        firstSeq: sequenceSchema.optional(),
        lastSeq: sequenceSchema.optional(),
      })
      .refine(
        (gap) =>
          gap.endSeconds >= gap.startSeconds &&
          (gap.firstSeq === undefined) === (gap.lastSeq === undefined) &&
          (gap.firstSeq === undefined || gap.lastSeq === undefined || gap.lastSeq >= gap.firstSeq),
        { message: "gap range is invalid" },
      ) satisfies z.ZodType<AudioGap>,
  }),
  // The gateway stream was lost with a retryable reason; capture continues and a bounded
  // reconnect runs in the offscreen document (Task 10). Provisional text of the lost stream
  // will never be finalized.
  z.object({ ...offscreenEnvelope, type: z.literal("offscreen.connection-lost"), attempt: z.number().int().nonnegative() }),
  // A new gateway stream is ready; buffered audio within the replay window is being resent.
  z.object({ ...offscreenEnvelope, type: z.literal("offscreen.connection-restored") }),
  // Wall-clock time (`Date.now()` in the offscreen document) of capture second 0 (Task 12). Sent
  // with the first captured frame and again when a later frame gives an earlier (better) estimate.
  z.object({
    ...offscreenEnvelope,
    type: z.literal("offscreen.capture-clock"),
    captureOriginEpochMs: z.number().finite().nonnegative(),
  }),
  z.object({
    ...offscreenEnvelope,
    type: z.literal("offscreen.ended"),
    outcome: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("capture_ended") }),
      z.object({ kind: z.literal("error"), failure: failureSchema }),
    ]),
  }),
]);
export type OffscreenEvent = z.infer<typeof offscreenEventSchema>;

/** An offscreen event without the envelope fields the sender fills in. */
export type OffscreenEventBody = DistributiveOmit<OffscreenEvent, "target" | "protocolVersion" | "sessionId" | "seq">;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
