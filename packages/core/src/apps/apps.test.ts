import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { transferBundleSchema } from "../transfer/schemas";
import type { TransferBundleV1 } from "../transfer/types";
import { APP_DISPLAY_NAMES, APP_IDS, isAppId, type AppId } from "./apps";

// Compile-time checks (run by `tsc --noEmit`): the bundle schema and the bundle type are derived
// from the registry, so adding an ID to APP_IDS changes both without another edit.
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const schemaSourceAppIsAppId: Equal<z.infer<typeof transferBundleSchema>["sourceApp"], AppId> = true;
const bundleSourceAppIsAppId: Equal<TransferBundleV1["sourceApp"], AppId> = true;
const displayNamesCoverAppIds: Equal<keyof typeof APP_DISPLAY_NAMES, AppId> = true;

const timestamp = "2026-12-04T12:00:00.000Z";

function bundleFrom(sourceApp: unknown): unknown {
  return {
    format: "kiroween-accessibility-bundle",
    schemaVersion: 1,
    exportedAt: timestamp,
    sourceApp,
    document: {
      schemaVersion: 1,
      id: "document-1",
      title: "Lesson",
      createdAt: timestamp,
      updatedAt: timestamp,
      blocks: [{ id: "block-1", kind: "paragraph", text: "Text.", source: { sourceUrl: "https://example.test/", sourceType: "web-page" } }],
    },
    bookmarks: [],
  };
}

describe("application registry", () => {
  it("is the source of the type-level checks", () => {
    expect([schemaSourceAppIsAppId, bundleSourceAppIsAppId, displayNamesCoverAppIds]).toEqual([true, true, true]);
  });

  it("lists unique IDs, each with a non-empty display name", () => {
    expect(new Set(APP_IDS).size).toBe(APP_IDS.length);
    expect(Object.keys(APP_DISPLAY_NAMES).sort()).toEqual([...APP_IDS].sort());
    for (const id of APP_IDS) expect(APP_DISPLAY_NAMES[id].trim()).not.toBe("");
  });

  it("accepts every registered ID as a bundle source app", () => {
    for (const id of APP_IDS) {
      expect(transferBundleSchema.safeParse(bundleFrom(id)).success).toBe(true);
      expect(isAppId(id)).toBe(true);
    }
  });

  it("rejects any other source app (property)", () => {
    /** **Validates: Requirements SF-6** */
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.constantFrom(...APP_IDS).map((id) => id.toUpperCase()), fc.integer(), fc.constant(null)),
        (candidate) => {
          fc.pre(!(APP_IDS as readonly unknown[]).includes(candidate));
          expect(transferBundleSchema.safeParse(bundleFrom(candidate)).success).toBe(false);
          expect(isAppId(candidate)).toBe(false);
        },
      ),
    );
  });
});
