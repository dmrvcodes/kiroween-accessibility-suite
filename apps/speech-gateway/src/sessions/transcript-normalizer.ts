/**
 * Normalizes provider results into protocol transcript events (C-4).
 *
 * Utterances become segments `seg-1`, `seg-2`, …; revisions start at 0 and increase by one
 * per event of a segment. A final ends its segment, so nothing is emitted for it again and
 * the next result opens a new segment. Ranges are mapped to capture time.
 */
import type { TimeRange, TranscriptEvent } from "@accessibility/core/speech-protocol";
import type { ProviderTimeRange } from "../providers/speech-provider";

export interface ProviderResult {
  readonly type: "interim" | "final";
  readonly text: string;
  readonly range: ProviderTimeRange;
}

export type TranscriptNormalizer = (result: ProviderResult) => TranscriptEvent;

export function createTranscriptNormalizer(
  sessionId: string,
  toCaptureRange: (range: ProviderTimeRange) => TimeRange,
): TranscriptNormalizer {
  let segmentNumber = 1;
  let revision = 0;
  return (result) => {
    const event: TranscriptEvent = {
      type: result.type,
      sessionId,
      segmentId: `seg-${segmentNumber}`,
      revision,
      text: result.text,
      range: toCaptureRange(result.range),
    };
    if (result.type === "final") {
      segmentNumber += 1;
      revision = 0;
    } else {
      revision += 1;
    }
    return event;
  };
}
