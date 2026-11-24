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
 *
 * Determinism (Task 11): the selection depends only on each item's ID, kind and capture range,
 * never on input order or on where the items came from. `recoveryItemsFromDocument` maps a saved
 * transcript document to the same items, so the live view and the persisted document give the
 * same window for the same boundary, explicit gaps included. Ties at an identical range order
 * gaps first, then by ID.
 */
import type { AccessibleDocument } from "@accessibility/core";
import type { TimeRange, TranscriptEntry, TranscriptView } from "../transcript/transcript-reducer";

/** What recovery needs from a finalized caption or gap, whichever source it comes from. */
export interface RecoveryItem {
  readonly id: string;
  readonly kind: "caption" | "gap";
  readonly range: TimeRange;
}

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
export function recoveryBoundary(entries: readonly RecoveryItem[]): number | null {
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
export function selectRecoveryWindow<T extends RecoveryItem>(
  entries: readonly T[],
  boundarySeconds: number,
  windowSeconds: number = RECOVERY_WINDOW_SECONDS,
): readonly T[] {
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

/**
 * Caption and gap blocks of a saved transcript as recovery items, in document order. Blocks
 * without a capture range cannot be placed in time and are left out.
 */
export function recoveryItemsFromDocument(document: AccessibleDocument): readonly RecoveryItem[] {
  const items: RecoveryItem[] = [];
  for (const block of document.blocks) {
    const { startSeconds, endSeconds } = block.source;
    if ((block.kind !== "caption" && block.kind !== "gap") || startSeconds === undefined || endSeconds === undefined) continue;
    items.push({ id: block.id, kind: block.kind, range: { startSeconds, endSeconds } });
  }
  return items;
}

function compareEntries(a: RecoveryItem, b: RecoveryItem): number {
  return (
    a.range.startSeconds - b.range.startSeconds ||
    a.range.endSeconds - b.range.endSeconds ||
    kindRank(a) - kindRank(b) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function kindRank(entry: RecoveryItem): number {
  return entry.kind === "gap" ? 0 : 1;
}
