/**
 * The one registry of applications in the suite. Everything that names an application is
 * derived from `APP_IDS`: the `AppId` type, the transfer bundle's `sourceApp` schema
 * (`transfer/schemas.ts`), the per-app IndexedDB names in `@accessibility/browser` and the
 * display names applications show for each other. Adding an application starts here; see
 * docs/skeleton.md "Adding a third app".
 */
export const APP_IDS = ["reader", "captions"] as const;

export type AppId = (typeof APP_IDS)[number];

/** Name shown to users, for example "Imported from Captions". */
export const APP_DISPLAY_NAMES: Readonly<Record<AppId, string>> = Object.freeze({
  reader: "Reader",
  captions: "Captions",
});

const knownIds: ReadonlySet<string> = new Set(APP_IDS);

export function isAppId(value: unknown): value is AppId {
  return typeof value === "string" && knownIds.has(value);
}
