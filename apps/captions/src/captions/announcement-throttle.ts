/**
 * Pure throttle for polite screen-reader announcements (C-11, accessibility.md: "Do not
 * announce every interim caption update by default. Provide a deliberate mode").
 *
 * - At most one announcement per `intervalMs`. The first value is announced at once; later
 *   values inside the interval replace each other and only the latest is announced when the
 *   interval ends (`wakeAt`).
 * - `supersede` (a caption became final) drops any pending provisional text so it is never
 *   announced after its final, and restarts the interval so the final, announced by the
 *   transcript log, is not followed immediately by new provisional text.
 * - Empty text clears pending text and announces nothing. Repeating the last announced text is
 *   not announced again.
 */
export interface AnnouncementState {
  readonly lastAnnouncedAt: number | null;
  readonly lastText: string | null;
  readonly pending: string | null;
}

export type AnnouncementInput =
  | { readonly kind: "update"; readonly text: string; readonly at: number }
  | { readonly kind: "supersede"; readonly at: number }
  | { readonly kind: "tick"; readonly at: number };

export interface AnnouncementStep {
  readonly state: AnnouncementState;
  /** Text to place in the live region now, or `null`. */
  readonly announce: string | null;
  /** When to send the next `tick`, or `null` when nothing is pending. */
  readonly wakeAt: number | null;
}

export const INITIAL_ANNOUNCEMENT_STATE: AnnouncementState = { lastAnnouncedAt: null, lastText: null, pending: null };

export function reduceAnnouncement(state: AnnouncementState, input: AnnouncementInput, intervalMs: number): AnnouncementStep {
  switch (input.kind) {
    case "supersede":
      return { state: { ...state, lastAnnouncedAt: input.at, pending: null }, announce: null, wakeAt: null };
    case "update": {
      if (input.text === "") return idle({ ...state, pending: null });
      if (input.text === state.lastText) return idle({ ...state, pending: null });
      if (state.lastAnnouncedAt === null || input.at - state.lastAnnouncedAt >= intervalMs) {
        return announceNow(input.text, input.at);
      }
      return { state: { ...state, pending: input.text }, announce: null, wakeAt: state.lastAnnouncedAt + intervalMs };
    }
    case "tick": {
      if (state.pending === null) return idle(state);
      const due = state.lastAnnouncedAt === null ? input.at : state.lastAnnouncedAt + intervalMs;
      if (input.at >= due) return announceNow(state.pending, input.at);
      return { state, announce: null, wakeAt: due };
    }
  }
}

function announceNow(text: string, at: number): AnnouncementStep {
  return { state: { lastAnnouncedAt: at, lastText: text, pending: null }, announce: text, wakeAt: null };
}

function idle(state: AnnouncementState): AnnouncementStep {
  return { state, announce: null, wakeAt: null };
}
