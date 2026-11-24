/**
 * Source time of a block as text (R-8, SF-10). Captions writes two time bases: `transcript`
 * blocks carry capture time (seconds since the Captions recording started) and `media` blocks
 * carry the position in the source video. Reader names the base so the numbers are not confused.
 */
import type { DocumentBlock, SourceType } from "@accessibility/core";
import { formatMediaTime } from "./block-dom";

export interface SourceTime {
  /** "Video time", "Recording time" or "Source time". */
  readonly label: string;
  readonly startSeconds: number;
  readonly endSeconds: number;
}

const LABELS: Readonly<Record<SourceType, string>> = {
  media: "Video time",
  transcript: "Recording time",
  "web-page": "Source time",
};

export function sourceTime(block: DocumentBlock): SourceTime | null {
  const { startSeconds, endSeconds, sourceType } = block.source;
  if (startSeconds === undefined || endSeconds === undefined) return null;
  return { label: LABELS[sourceType], startSeconds, endSeconds };
}

/** "Recording time 0:12 to 0:15". */
export function sourceTimeText(time: SourceTime): string {
  return `${time.label} ${formatMediaTime(time.startSeconds)} to ${formatMediaTime(time.endSeconds)}`;
}

/** ISO 8601 duration for `<time dateTime>`, for example `PT12.5S`. */
export function isoDuration(seconds: number): string {
  const rounded = Math.round(Math.max(0, seconds) * 1000) / 1000;
  return `PT${rounded}S`;
}
