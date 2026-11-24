/**
 * Reading position (R-4): the active block of one document. Pure and immutable, so the table of
 * contents, previous/next controls, search, speech (Task 6) and the resume target (Task 8) share
 * one model. `activeBlockId` is `null` until the user moves somewhere; "next" then starts at the
 * first block.
 */
import type { AccessibleDocument } from "@accessibility/core";

export interface ReadingPosition {
  readonly documentId: string;
  /** Block IDs in document order. */
  readonly blockIds: readonly string[];
  readonly activeBlockId: string | null;
}

export type StepDirection = "previous" | "next";

/** A position in `document`. An `activeBlockId` that is not in the document is ignored. */
export function createReadingPosition(document: AccessibleDocument, activeBlockId: string | null = null): ReadingPosition {
  const blockIds = Object.freeze(document.blocks.map((block) => block.id));
  return Object.freeze({
    documentId: document.id,
    blockIds,
    activeBlockId: activeBlockId !== null && blockIds.includes(activeBlockId) ? activeBlockId : null,
  });
}

/** Zero-based index of the active block, or `null` when no block is active. */
export function activeBlockIndex(position: ReadingPosition): number | null {
  if (position.activeBlockId === null) return null;
  const index = position.blockIds.indexOf(position.activeBlockId);
  return index < 0 ? null : index;
}

export function canStep(position: ReadingPosition, direction: StepDirection): boolean {
  const index = activeBlockIndex(position);
  if (direction === "previous") return index !== null && index > 0;
  return index === null ? position.blockIds.length > 0 : index < position.blockIds.length - 1;
}

/** The adjacent block, or the same position when `canStep` is false. */
export function stepPosition(position: ReadingPosition, direction: StepDirection): ReadingPosition {
  if (!canStep(position, direction)) return position;
  const index = activeBlockIndex(position);
  const next = index === null ? 0 : direction === "next" ? index + 1 : index - 1;
  return { ...position, activeBlockId: position.blockIds[next] ?? null };
}

/** Moves to `blockId`; an unknown block leaves the position unchanged. */
export function moveToBlock(position: ReadingPosition, blockId: string): ReadingPosition {
  if (!position.blockIds.includes(blockId) || position.activeBlockId === blockId) return position;
  return { ...position, activeBlockId: blockId };
}
