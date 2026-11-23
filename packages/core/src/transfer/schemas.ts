import { z } from "zod";
import {
  documentSchema,
  identifierSchema,
  nonBlankTextSchema,
  utcTimestampSchema,
} from "../documents/document.schema";

// Document, block and source schemas are owned by `documents/document.schema.ts`.

export const bookmarkSchema = z
  .object({
    id: identifierSchema,
    documentId: identifierSchema,
    blockId: identifierSchema,
    createdAt: utcTimestampSchema,
    label: nonBlankTextSchema.optional(),
  })
  .strict();

export const accessibilityPreferencesSchema = z
  .object({
    fontScale: z.number().finite().min(0.8).max(2),
    lineHeight: z.number().finite().min(1).max(3),
    theme: z.enum(["light", "dark", "high-contrast"]),
    reduceMotion: z.boolean(),
  })
  .strict();

export const resumeTargetSchema = z.object({ blockId: identifierSchema }).strict();

export const transferBundleSchema = z
  .object({
    format: z.literal("kiroween-accessibility-bundle"),
    schemaVersion: z.literal(1),
    exportedAt: utcTimestampSchema,
    sourceApp: z.enum(["reader", "captions"]),
    document: documentSchema,
    bookmarks: z.array(bookmarkSchema),
    preferences: accessibilityPreferencesSchema.optional(),
    resumeTarget: resumeTargetSchema.optional(),
  })
  .strict();
