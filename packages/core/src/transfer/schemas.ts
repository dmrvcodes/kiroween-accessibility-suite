import { z } from "zod";

const nonBlankString = z.string().refine((value) => value.trim().length > 0, "Must not be blank");
const nonBlankNormalizedString = z.string().refine(
  (value) => value.normalize("NFKC").trim().length > 0,
  "Must contain non-whitespace text",
);
const isoTimestampSchema = z.iso.datetime({ offset: true });

export const sourceReferenceSchema = z
  .object({
    sourceUrl: z.url(),
    sourceType: z.enum(["web-page", "media", "transcript"]),
    startSeconds: z.number().finite().nonnegative().optional(),
    endSeconds: z.number().finite().nonnegative().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const hasStart = value.startSeconds !== undefined;
    const hasEnd = value.endSeconds !== undefined;

    if (hasStart !== hasEnd) {
      context.addIssue({
        code: "custom",
        message: "startSeconds and endSeconds must be provided together",
        path: hasStart ? ["endSeconds"] : ["startSeconds"],
      });
      return;
    }

    const { startSeconds, endSeconds } = value;
    if (startSeconds !== undefined && endSeconds !== undefined && startSeconds > endSeconds) {
      context.addIssue({
        code: "custom",
        message: "startSeconds must not be greater than endSeconds",
        path: ["endSeconds"],
      });
    }
  });

export const documentBlockSchema = z
  .object({
    id: nonBlankString,
    kind: z.enum(["heading", "paragraph", "list-item", "quote", "caption"]),
    text: nonBlankNormalizedString,
    source: sourceReferenceSchema,
  })
  .strict();

export const documentSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: nonBlankString,
    title: nonBlankNormalizedString,
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
    blocks: z.array(documentBlockSchema),
  })
  .strict()
  .superRefine((document, context) => {
    const seenBlockIds = new Set<string>();
    document.blocks.forEach((block, index) => {
      if (seenBlockIds.has(block.id)) {
        context.addIssue({
          code: "custom",
          message: "Block identifiers must be unique",
          path: ["blocks", index, "id"],
        });
      }
      seenBlockIds.add(block.id);
    });
  });

export const bookmarkSchema = z
  .object({
    id: nonBlankString,
    documentId: nonBlankString,
    blockId: nonBlankString,
    createdAt: isoTimestampSchema,
    label: nonBlankNormalizedString.optional(),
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

export const resumeTargetSchema = z.object({ blockId: nonBlankString }).strict();

export const transferBundleSchema = z
  .object({
    format: z.literal("kiroween-accessibility-bundle"),
    schemaVersion: z.literal(1),
    exportedAt: isoTimestampSchema,
    sourceApp: z.enum(["reader", "captions"]),
    document: documentSchema,
    bookmarks: z.array(bookmarkSchema),
    preferences: accessibilityPreferencesSchema.optional(),
    resumeTarget: resumeTargetSchema.optional(),
  })
  .strict();
