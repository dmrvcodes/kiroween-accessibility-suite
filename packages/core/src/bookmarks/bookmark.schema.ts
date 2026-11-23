import { z } from "zod";
import { identifierSchema, normalizeText, utcTimestampSchema } from "../documents/document.schema";

/** Maximum bookmark label length in Unicode code points. */
export const BOOKMARK_LABEL_MAX_LENGTH = 200;

/**
 * A stored label is already trimmed, contains non-whitespace text and is at most
 * {@link BOOKMARK_LABEL_MAX_LENGTH} code points long. `createBookmark` trims user input first.
 */
export const bookmarkLabelSchema = z.string().superRefine((label, context) => {
  if (normalizeText(label).length === 0) {
    context.addIssue({ code: "custom", message: "Label must contain non-whitespace text" });
  } else if (label !== label.trim()) {
    context.addIssue({ code: "custom", message: "Label must not start or end with whitespace" });
  } else if ([...label].length > BOOKMARK_LABEL_MAX_LENGTH) {
    context.addIssue({ code: "custom", message: `Label must be at most ${BOOKMARK_LABEL_MAX_LENGTH} characters` });
  }
});

export const bookmarkSchema = z
  .object({
    id: identifierSchema,
    documentId: identifierSchema,
    blockId: identifierSchema,
    createdAt: utcTimestampSchema,
    label: bookmarkLabelSchema.optional(),
  })
  .strict();

export type ParsedBookmark = z.infer<typeof bookmarkSchema>;
