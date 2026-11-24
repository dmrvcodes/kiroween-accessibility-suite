/**
 * Splits block text into utterance-sized chunks (pure). Chrome stops some utterances after about
 * 15 seconds, so a long block is read as several utterances that all belong to the same block.
 *
 * - The input is normalized with core `normalizeText` (NFKC, single spaces, trimmed).
 * - Chunks break at sentence ends where possible, otherwise at word boundaries.
 * - `chunks.join(" ") === normalizeText(text)`; every chunk is at most `limit` characters unless it
 *   is a single word longer than `limit`, which is never split.
 */
import { normalizeText } from "@accessibility/core";

/** About 12–15 seconds of speech at normal rate. */
export const MAX_UTTERANCE_LENGTH = 200;

// A sentence ends with . ! ? or … optionally followed by closing quotes or brackets, then a space.
const SENTENCE_BOUNDARY = /(?<=[.!?…]["'”’)\]]*) /u;

export function chunkText(text: string, limit: number = MAX_UTTERANCE_LENGTH): readonly string[] {
  const normalized = normalizeText(text);
  if (normalized === "") return [];
  const chunks: string[] = [];
  let current = "";
  const push = (piece: string): void => {
    if (current === "") current = piece;
    else if (current.length + 1 + piece.length <= limit) current = `${current} ${piece}`;
    else {
      chunks.push(current);
      current = piece;
    }
  };
  for (const sentence of normalized.split(SENTENCE_BOUNDARY)) {
    if (sentence.length <= limit) {
      push(sentence);
      continue;
    }
    // A sentence longer than the limit starts its own chunk and is packed word by word.
    if (current !== "") chunks.push(current);
    current = "";
    for (const word of sentence.split(" ")) push(word);
  }
  if (current !== "") chunks.push(current);
  return Object.freeze(chunks);
}
