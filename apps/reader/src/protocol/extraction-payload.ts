/**
 * Validates the extraction script's reply in the service worker (R-2). The script runs in a page
 * Reader does not control, so its result is untrusted: unknown fields, HTML-carrying fields,
 * non-http(s) URLs and oversized content are rejected. Types come from `extraction/contract.ts`.
 */
import { z } from "zod";
import { BLOCK_LINKS_MAX, documentLinkSchema, normalizeText } from "@accessibility/core";
import {
  EXTRACTION_MODES,
  EXTRACTION_PROTOCOL_VERSION,
  PAGE_EXTRACTION_ERRORS,
  type PageExtractionResult,
} from "../extraction/contract";
import { MAX_BLOCK_TEXT_LENGTH, MAX_BLOCKS, MAX_TITLE_LENGTH, MAX_TOTAL_TEXT_LENGTH } from "../extraction/limits";

const httpUrlSchema = z.url({ protocol: /^https?$/ });
const blockTextSchema = z
  .string()
  .max(MAX_BLOCK_TEXT_LENGTH)
  .refine((value) => normalizeText(value).length > 0, "Must contain text");
const linksSchema = z.array(documentLinkSchema).max(BLOCK_LINKS_MAX).optional();

const extractedBlockSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("heading"), level: z.literal([1, 2, 3, 4, 5, 6]), text: blockTextSchema, links: linksSchema }),
  z.strictObject({ kind: z.enum(["paragraph", "list-item", "quote"]), text: blockTextSchema, links: linksSchema }),
]);

const candidateSchema = z.strictObject({
  mode: z.enum(EXTRACTION_MODES),
  title: z
    .string()
    .refine((value) => Array.from(value).length <= MAX_TITLE_LENGTH, "Title is too long")
    .refine((value) => normalizeText(value).length > 0, "Must contain text"),
  blocks: z
    .array(extractedBlockSchema)
    .min(1)
    .max(MAX_BLOCKS)
    .refine((blocks) => blocks.reduce((total, block) => total + block.text.length, 0) <= MAX_TOTAL_TEXT_LENGTH, "Too much text"),
});

export const pageExtractionResultSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("extracted"),
    protocolVersion: z.literal(EXTRACTION_PROTOCOL_VERSION),
    sourceUrl: httpUrlSchema,
    candidates: z
      .array(candidateSchema)
      .min(1)
      .max(EXTRACTION_MODES.length)
      .refine((candidates) => new Set(candidates.map((candidate) => candidate.mode)).size === candidates.length, "Duplicate mode"),
  }),
  z.strictObject({
    status: z.literal("failed"),
    protocolVersion: z.literal(EXTRACTION_PROTOCOL_VERSION),
    error: z.enum(PAGE_EXTRACTION_ERRORS),
  }),
]);

/** Returns the validated result, or `null` when the payload is not a valid extraction result. */
export function parsePageExtractionResult(raw: unknown): PageExtractionResult | null {
  const parsed = pageExtractionResultSchema.safeParse(raw);
  return parsed.success ? (parsed.data as PageExtractionResult) : null;
}
