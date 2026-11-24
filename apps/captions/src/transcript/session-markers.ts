/**
 * Which saved transcript belongs to a capture session that has not ended yet (C-7 restore).
 *
 * The shared document model has no lifecycle field, so the archive records the active document
 * ID here when its first save succeeds and clears it when the session ends. A marker still set
 * when the service worker starts means the worker stopped (browser or extension restart) during
 * capture: that capture is gone, and the document moves to `interrupted`. Only document IDs are
 * stored, never transcript text. Values are validated on every read.
 */
import { z } from "zod";
import type { KeyValueArea } from "../access/credential-store";

export const SESSION_MARKERS_STORAGE_KEY = "captions.transcriptSessions";
/** Interrupted IDs kept; older ones are pruned (their documents stay saved as completed). */
export const MAX_INTERRUPTED_MARKERS = 100;

export interface SessionMarkers {
  readonly active: string | null;
  readonly interrupted: readonly string[];
}

export const EMPTY_SESSION_MARKERS: SessionMarkers = { active: null, interrupted: [] };

const markersSchema = z
  .object({
    active: z.string().min(1).max(512).nullable(),
    interrupted: z.array(z.string().min(1).max(512)).max(MAX_INTERRUPTED_MARKERS),
  })
  .strict();

export interface SessionMarkerStore {
  /** Invalid stored values read as empty markers and are reported as `repaired`. */
  read(): Promise<{ readonly markers: SessionMarkers; readonly repaired: boolean }>;
  write(markers: SessionMarkers): Promise<void>;
}

export function createSessionMarkerStore(area: Pick<KeyValueArea, "get" | "set">): SessionMarkerStore {
  return {
    async read() {
      const items = await area.get(SESSION_MARKERS_STORAGE_KEY);
      const raw = items[SESSION_MARKERS_STORAGE_KEY];
      if (raw === undefined) return { markers: EMPTY_SESSION_MARKERS, repaired: false };
      const parsed = markersSchema.safeParse(raw);
      return parsed.success
        ? { markers: { active: parsed.data.active, interrupted: [...parsed.data.interrupted] }, repaired: false }
        : { markers: EMPTY_SESSION_MARKERS, repaired: true };
    },
    async write(markers) {
      const value = markersSchema.parse({
        active: markers.active,
        interrupted: markers.interrupted.slice(-MAX_INTERRUPTED_MARKERS),
      });
      await area.set({ [SESSION_MARKERS_STORAGE_KEY]: value });
    },
  };
}
