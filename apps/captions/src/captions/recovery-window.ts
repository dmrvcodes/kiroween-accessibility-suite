/**
 * Missed-moment recovery window (C-13). Pure and browser-free.
 *
 * Boundary decision: the activation boundary is the latest finalized capture end time (the
 * largest `range.endSeconds` of any finalized caption or gap) at the moment the user activates
 * Recover missed moment. The panel has no capture clock of its own, and audio after that point
 * is at most provisional, which recovery never shows. The window is the closed interval
 * `[boundary - windowSeconds, boundary]`; an entry is included when its capture range touches or
 * overlaps it (`start <= boundary && end >= boundary - windowSeconds`). Both ends are inclusive
 * so the result does not depend on floating-point rounding at an exact edge.
 *
 * The window is taken once, at activation (`openRecovery`), and never recomputed while open, so
 * later entries cannot enter it and its content cannot change or scroll.
 */
import type { TranscriptEntry, TranscriptView } from "../transcript/transcript-reducer";

export const RECOVERY_WINDOW_SECONDS = 45;

export interface RecoverySnapshot {
  readonly sessionId: string | null;
  /** Latest finalized capture end time at activation, in capture seconds. */
  readonly boundarySeconds: number;
  /** `max(0, boundary - window)`, for display. */
  readonly startSeconds: number;
  /** Finalized captions and gaps in the window, chronological. Never provisional text. */
  readonly entries: readonly TranscriptEntry[];
  /** IDs of every finalized entry known at activation; anything else is "newer". */
  readonly knownEntryIds: ReadonlySet<string>;
}

/** The latest finalized capture end time, or `null` when nothing is finalized yet. */
export function recoveryBoundary(entries: readonly TranscriptEntry[]): number | null {
  let boundary: number | null = null;
  for (const entry of entries) {
    if (boundary === null || entry.range.endSeconds > boundary) boundary = entry.range.endSeconds;
  }
  return boundary;
}

/**
 * Finalized captions and gaps whose capture range touches `[boundary - windowSeconds, boundary]`,
 * in chronological order (start, then end, gaps before captions with the same range, then ID).
 * The order of `entries` does not affect the result.
 */
export function selectRecoveryWindow(
  entries: readonly TranscriptEntry[],
  boundarySeconds: number,
  windowSeconds: number = RECOVERY_WINDOW_SECONDS,
): readonly TranscriptEntry[] {
  const lower = boundarySeconds - windowSeconds;
  return entries
    .filter((entry) => entry.range.startSeconds <= boundarySeconds && entry.range.endSeconds >= lower)
    .sort(compareEntries);
}

/** Snapshots the recovery window from the current view, or `null` when nothing is finalized. */
export function openRecovery(view: TranscriptView, windowSeconds: number = RECOVERY_WINDOW_SECONDS): RecoverySnapshot | null {
  const boundarySeconds = recoveryBoundary(view.entries);
  if (boundarySeconds === null) return null;
  return {
    sessionId: view.sessionId,
    boundarySeconds,
    startSeconds: Math.max(0, boundarySeconds - windowSeconds),
    entries: selectRecoveryWindow(view.entries, boundarySeconds, windowSeconds),
    knownEntryIds: new Set(view.entries.map((entry) => entry.id)),
  };
}

/**
 * Finalized caption blocks that became available after activation: captions in `current` that
 * were not known when the window was taken. Every caption ending after the boundary is counted,
 * and so is a delayed final that lands inside the window, because the frozen window does not
 * show it. Gaps are not counted; they are not caption blocks.
 */
export function countNewerCaptions(snapshot: RecoverySnapshot, current: readonly TranscriptEntry[]): number {
  let count = 0;
  for (const entry of current) {
    if (entry.kind === "caption" && !snapshot.knownEntryIds.has(entry.id)) count += 1;
  }
  return count;
}

export function newerCaptionsText(count: number): string {
  if (count === 0) return "No newer caption blocks yet.";
  return count === 1 ? "1 newer caption block is available." : `${String(count)} newer caption blocks are available.`;
}

function compareEntries(a: TranscriptEntry, b: TranscriptEntry): number {
  return (
    a.range.startSeconds - b.range.startSeconds ||
    a.range.endSeconds - b.range.endSeconds ||
    kindRank(a) - kindRank(b) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function kindRank(entry: TranscriptEntry): number {
  return entry.kind === "gap" ? 0 : 1;
}
