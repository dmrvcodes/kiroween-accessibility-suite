import {
  copyPreferences,
  defaultPreferences,
  updatePreferences,
  validatePreferences,
  type AccessibilityPreferences,
  type PreferencesPatch,
  type ValidationError,
} from "@accessibility/core";
import { DEFAULT_PROFILE_ID, type ApplicationDatabase, type PreferencesRecord } from "./database";
import { runStorageOperation, type RepositoryResult } from "./storage.errors";

export interface PreferenceRepository {
  /** The saved default profile, or the core defaults when nothing has been saved. */
  get(): Promise<RepositoryResult<AccessibilityPreferences>>;
  /** Validates and stores a complete profile. An invalid profile leaves the saved one unchanged. */
  save(preferences: AccessibilityPreferences): Promise<RepositoryResult<AccessibilityPreferences>>;
  /**
   * Applies a patch to the saved profile in one transaction. An unknown or out-of-range field
   * rejects the whole update and the prior profile stays saved (SF-7).
   */
  update(patch: PreferencesPatch): Promise<RepositoryResult<AccessibilityPreferences>>;
}

export function createDexiePreferenceRepository(database: ApplicationDatabase): PreferenceRepository {
  return {
    get: () => runStorageOperation("get-preferences", () => readPreferences(database)),
    save: (preferences) =>
      runStorageOperation("save-preferences", async () => {
        const validated = validatePreferences(preferences);
        if (!validated.ok) {
          return validated;
        }
        await database.preferences.put(toPreferencesRecord(validated.value));
        return validated;
      }),
    update: (patch) =>
      runStorageOperation("save-preferences", () =>
        database.dexie.transaction("rw", database.preferences, async () => {
          const current = await readPreferences(database);
          if (!current.ok) {
            return current;
          }
          const updated = updatePreferences(current.value, patch);
          if (!updated.ok) {
            return updated;
          }
          await database.preferences.put(toPreferencesRecord(updated.value));
          return updated;
        }),
      ),
  };
}

/** Builds the stored record from allowlisted fields only, never from the caller's object. */
export function toPreferencesRecord(preferences: AccessibilityPreferences): PreferencesRecord {
  return { profileId: DEFAULT_PROFILE_ID, preferences: copyPreferences(preferences) };
}

async function readPreferences(database: ApplicationDatabase): Promise<RepositoryResult<AccessibilityPreferences>> {
  const record: unknown = await database.preferences.get(DEFAULT_PROFILE_ID);
  if (record === undefined) {
    return { ok: true, value: copyPreferences(defaultPreferences) };
  }
  if (!isRecord(record) || Object.keys(record).some((key) => key !== "profileId" && key !== "preferences")) {
    return { ok: false, error: storedRecordError([], "The stored preference profile is invalid") };
  }
  const validated = validatePreferences(record.preferences);
  return validated.ok
    ? validated
    : { ok: false, error: storedRecordError(["preferences", ...validated.error.path], validated.error.message) };
}

function storedRecordError(path: ValidationError["path"], message: string): ValidationError {
  return { kind: "ValidationError", code: "validation_error", message, path };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
