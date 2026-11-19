/**
 * Minimal in-memory live transcript reduction (C-4).
 *
 * Task 8 replaces this with the full property-tested reducer and persistence.
 * Nothing here is persisted; interim text is never durable.
 */

export interface TimeRange {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

export type TranscriptEvent =
  | {
      readonly type: "interim";
      readonly sessionId: string;
      readonly segmentId: string;
      readonly revision: number;
      readonly text: string;
      readonly range: TimeRange;
    }
  | {
      readonly type: "final";
      readonly sessionId: string;
      readonly segmentId: string;
      readonly revision: number;
      readonly text: string;
      readonly range: TimeRange;
    };

export interface CaptionSegment {
  readonly segmentId: string;
  readonly revision: number;
  readonly text: string;
  readonly range: TimeRange;
}

export interface LiveTranscript {
  /** Session that owns this transcript, or null before any session. */
  readonly sessionId: string | null;
  /** Provisional segments in order of first arrival. */
  readonly interim: readonly CaptionSegment[];
  /** Finalized segments in order of finalization. */
  readonly finals: readonly CaptionSegment[];
}

export const EMPTY_TRANSCRIPT: LiveTranscript = { sessionId: null, interim: [], finals: [] };

export function newTranscript(sessionId: string): LiveTranscript {
  return { sessionId, interim: [], finals: [] };
}

/** Returns the same object when the event is ignored. */
export function reduceTranscript(state: LiveTranscript, event: TranscriptEvent): LiveTranscript {
  if (state.sessionId === null || state.sessionId !== event.sessionId) return state;
  if (state.finals.some((s) => s.segmentId === event.segmentId)) return state; // final is terminal

  const segment: CaptionSegment = {
    segmentId: event.segmentId,
    revision: event.revision,
    text: event.text,
    range: event.range,
  };
  const existing = state.interim.find((s) => s.segmentId === event.segmentId);
  if (existing !== undefined && event.revision < existing.revision) return state;

  if (event.type === "interim") {
    if (existing !== undefined && event.revision === existing.revision) return state;
    return {
      ...state,
      interim:
        existing === undefined
          ? [...state.interim, segment]
          : state.interim.map((s) => (s.segmentId === event.segmentId ? segment : s)),
    };
  }

  return {
    ...state,
    interim: state.interim.filter((s) => s.segmentId !== event.segmentId),
    finals: [...state.finals, segment],
  };
}
