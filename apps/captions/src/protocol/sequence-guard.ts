/**
 * Pure per-stream sequence check (protocol v1).
 *
 * Senders number each message of one stream (one session, one direction) 0, 1, 2, ...
 * A receiver accepts a message only if its `seq` is greater than the last accepted `seq`.
 * - `seq === last` is a `duplicate`.
 * - `seq < last` is `out_of_order` (an older message arrived after a newer one, or a replay).
 * - Gaps (`seq > last + 1`) are accepted: a lost runtime message must not wedge the session,
 *   and Task 4 may drop audio frames and report a transcript gap instead.
 * A rejected message leaves the state unchanged; callers must not apply it.
 */

export interface SequenceState {
  /** Last accepted sequence number, or null before the first message. */
  readonly last: number | null;
}

export type SequenceRejection = "duplicate" | "out_of_order";

export type SequenceVerdict =
  | { readonly accepted: true; readonly state: SequenceState }
  | { readonly accepted: false; readonly rejection: SequenceRejection; readonly state: SequenceState };

export const INITIAL_SEQUENCE: SequenceState = { last: null };

export function acceptSequence(state: SequenceState, seq: number): SequenceVerdict {
  if (state.last === null || seq > state.last) return { accepted: true, state: { last: seq } };
  return { accepted: false, rejection: seq === state.last ? "duplicate" : "out_of_order", state };
}

/** Mutable wrapper for receivers that own one stream. */
export interface SequenceGuard {
  /** Returns null when accepted (and records `seq`), otherwise the rejection; state is unchanged on rejection. */
  check(seq: number): SequenceRejection | null;
  readonly last: number | null;
}

export function createSequenceGuard(): SequenceGuard {
  let state = INITIAL_SEQUENCE;
  return {
    check(seq) {
      const verdict = acceptSequence(state, seq);
      if (!verdict.accepted) return verdict.rejection;
      state = verdict.state;
      return null;
    },
    get last() {
      return state.last;
    },
  };
}

/** Sender side: yields 0, 1, 2, ... */
export function createSequenceCounter(): () => number {
  let next = 0;
  return () => {
    const seq = next;
    next += 1;
    return seq;
  };
}
