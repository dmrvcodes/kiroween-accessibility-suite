import { z } from "zod";
import { APP_IDS } from "../apps/apps";
import { bookmarkSchema } from "../bookmarks/bookmark.schema";
import { documentSchema, identifierSchema, utcTimestampSchema } from "../documents/document.schema";
import { accessibilityPreferencesSchema } from "../preferences/preferences.schema";

// Document, bookmark and preference schemas are owned by their domain modules. The resume
// target is a transfer-only concept and stays here.

export const resumeTargetSchema = z.object({ blockId: identifierSchema }).strict();

export const transferBundleSchema = z
  .object({
    format: z.literal("kiroween-accessibility-bundle"),
    schemaVersion: z.literal(1),
    exportedAt: utcTimestampSchema,
    // Derived from the application registry, so a new app's bundles validate without an edit here.
    sourceApp: z.enum(APP_IDS),
    document: documentSchema,
    bookmarks: z.array(bookmarkSchema),
    preferences: accessibilityPreferencesSchema.optional(),
    resumeTarget: resumeTargetSchema.optional(),
  })
  .strict();
