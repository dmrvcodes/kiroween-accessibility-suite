import { z } from "zod";

/**
 * Canonical comparison form for user-visible text: Unicode NFKC, any run of Unicode whitespace
 * collapsed to one space, and trimmed. Stored text is not rewritten; this form is used to
 * reject blank text and to decide whether block content changed.
 */
export function normalizeText(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

/** Non-blank identifier. Identifiers are opaque and compared exactly. */
export const identifierSchema = z.string().refine((value) => value.trim().length > 0, "Must not be blank");

/** Text that is non-empty after {@link normalizeText}. */
export const nonBlankTextSchema = z
  .string()
  .refine((value) => normalizeText(value).length > 0, "Must contain non-whitespace text");

/** ISO-8601 timestamp in UTC (`Z` designator), as produced by `Date.prototype.toISOString`. */
export const utcTimestampSchema = z.iso.datetime();

export const blockKinds = ["heading", "paragraph", "list-item", "quote", "caption", "gap"] as const;
export const sourceTypes = ["web-page", "media", "transcript"] as const;

/** Seconds relative to the referenced source: finite and non-negative. */
const secondsSchema = z.number().finite().nonnegative();

/**
 * Source URLs are restricted to http(s) because Reader may present them as navigable links;
 * `javascript:`, `data:` and similar schemes cannot enter the domain.
 */
const sourceUrlSchema = z.url({ protocol: /^https?$/, message: "Must be an http or https URL" });

export const sourceReferenceSchema = z
  .object({
    sourceUrl: sourceUrlSchema,
    sourceType: z.enum(sourceTypes),
    startSeconds: secondsSchema.optional(),
    endSeconds: secondsSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const hasStart = value.startSeconds !== undefined;
    const hasEnd = value.endSeconds !== undefined;

    // A range is either absent or complete; a lone bound cannot be mapped to media time.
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
    id: identifierSchema,
    kind: z.enum(blockKinds),
    text: nonBlankTextSchema,
    source: sourceReferenceSchema,
  })
  .strict()
  .superRefine((block, context) => {
    if (block.kind !== "gap") {
      return;
    }
    // A gap records known missing audio, so it must cover a non-empty time range.
    const { startSeconds, endSeconds } = block.source;
    if (startSeconds === undefined || endSeconds === undefined) {
      context.addIssue({
        code: "custom",
        message: "A gap block must have a source time range",
        path: ["source", "startSeconds"],
      });
    } else if (endSeconds <= startSeconds) {
      context.addIssue({
        code: "custom",
        message: "A gap block must cover a positive duration",
        path: ["source", "endSeconds"],
      });
    }
  });

export const documentSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: identifierSchema,
    title: nonBlankTextSchema,
    createdAt: utcTimestampSchema,
    updatedAt: utcTimestampSchema,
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

export type ParsedAccessibleDocument = z.infer<typeof documentSchema>;
