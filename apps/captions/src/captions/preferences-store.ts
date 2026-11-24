/**
 * Port and `chrome.storage.local` adapter for caption preferences (C-6). Preferences are not
 * sensitive and must survive a browser restart, so they use local storage; Task 11 may move them
 * next to the transcript database behind the same port. Values are validated on every read.
 */
import type { KeyValueArea } from "../access/credential-store";
import { captionPreferencesSchema, parseCaptionPreferences, type CaptionPreferences } from "./preferences-model";

export const CAPTION_PREFERENCES_STORAGE_KEY = "captions.preferences";

export interface CaptionPreferencesRead {
  readonly value: CaptionPreferences;
  /** `true` when a stored value existed but was partly or wholly invalid and was repaired. */
  readonly repaired: boolean;
}

export interface CaptionPreferencesStore {
  load(): Promise<CaptionPreferencesRead>;
  save(preferences: CaptionPreferences): Promise<void>;
}

export function createCaptionPreferencesStore(area: Pick<KeyValueArea, "get" | "set">): CaptionPreferencesStore {
  return {
    async load() {
      const items = await area.get(CAPTION_PREFERENCES_STORAGE_KEY);
      const raw = items[CAPTION_PREFERENCES_STORAGE_KEY];
      const parsed = parseCaptionPreferences(raw);
      return { value: parsed.value, repaired: raw !== undefined && !parsed.valid };
    },
    async save(preferences) {
      await area.set({ [CAPTION_PREFERENCES_STORAGE_KEY]: captionPreferencesSchema.parse(preferences) });
    },
  };
}
