/**
 * What Reader speaks for each document block (R-5, R-8), pure.
 *
 * - Every kind with text is spoken, including caption blocks from a Captions import, with the
 *   same controls as article blocks.
 * - Gap blocks are not skipped: known missing content is spoken as "Missing content from 0:03 to
 *   0:05." (or "Missing content." without a time range), matching the visible text, so a listener
 *   is told about the gap instead of hearing a silent jump.
 * - Blocks without speakable text are left out; the controller skips them.
 */
import type { AccessibleDocument, DocumentBlock } from "@accessibility/core";
import { formatMediaTime } from "../reader/block-dom";
import { chunkText } from "./chunk-text";

export interface SpeakableBlock {
  readonly blockId: string;
  /** Utterances for this block, in order (see `chunkText`). Never empty. */
  readonly chunks: readonly string[];
}

export function gapSpeechText(block: DocumentBlock): string {
  const { startSeconds, endSeconds } = block.source;
  if (startSeconds === undefined || endSeconds === undefined) return "Missing content.";
  return `Missing content from ${formatMediaTime(startSeconds)} to ${formatMediaTime(endSeconds)}.`;
}

export function speakableBlocks(document: AccessibleDocument): readonly SpeakableBlock[] {
  const blocks: SpeakableBlock[] = [];
  for (const block of document.blocks) {
    const chunks = chunkText(block.kind === "gap" ? gapSpeechText(block) : block.text);
    if (chunks.length > 0) blocks.push(Object.freeze({ blockId: block.id, chunks }));
  }
  return Object.freeze(blocks);
}
