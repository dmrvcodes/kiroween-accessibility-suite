/**
 * Contract between the injected extraction script (runs in the source tab's isolated world) and
 * the service worker (R-1, R-2, R-10).
 *
 * The script sanitizes and maps content inside the page and returns only plain-text blocks with
 * safe link metadata. No HTML crosses this boundary, so Reader never renders source markup.
 * This module has no runtime dependencies so the injected script stays small; the Zod schema
 * that validates the payload lives in `protocol/extraction-payload.ts`.
 */
import type { HeadingLevel } from "@accessibility/core";

export const EXTRACTION_PROTOCOL_VERSION = 1 as const;

export const EXTRACTION_MODES = ["selection", "article"] as const;
export type ExtractionMode = (typeof EXTRACTION_MODES)[number];

/** Failures the injected script can report about the page it runs in. */
export const PAGE_EXTRACTION_ERRORS = [
  "unsupported_page",
  "no_readable_content",
  "content_too_large",
  "sanitization_failed",
  "extraction_failed",
] as const;
export type PageExtractionError = (typeof PAGE_EXTRACTION_ERRORS)[number];

/** Every extraction failure Reader can show: page failures plus service-worker-side ones. */
export const EXTRACTION_ERRORS = [
  ...PAGE_EXTRACTION_ERRORS,
  /** The browser refused to run the extraction script in the tab. */
  "injection_failed",
  /** The script's reply failed validation or could not be mapped into a document. */
  "invalid_payload",
] as const;
export type ExtractionError = (typeof EXTRACTION_ERRORS)[number];

export interface ExtractedLink {
  readonly text: string;
  /** Absolute http(s) URL. */
  readonly href: string;
}

export type ExtractedBlock =
  | { readonly kind: "heading"; readonly level: HeadingLevel; readonly text: string; readonly links?: readonly ExtractedLink[] }
  | { readonly kind: "paragraph" | "list-item" | "quote"; readonly text: string; readonly links?: readonly ExtractedLink[] };

export interface ExtractionCandidate {
  readonly mode: ExtractionMode;
  readonly title: string;
  readonly blocks: readonly ExtractedBlock[];
}

export type PageExtractionResult =
  | {
      readonly status: "extracted";
      readonly protocolVersion: typeof EXTRACTION_PROTOCOL_VERSION;
      /** The page URL (http or https) that becomes every block's `sourceUrl`. */
      readonly sourceUrl: string;
      /** Selection first when present, then the article. At most one per mode. */
      readonly candidates: readonly ExtractionCandidate[];
    }
  | {
      readonly status: "failed";
      readonly protocolVersion: typeof EXTRACTION_PROTOCOL_VERSION;
      readonly error: PageExtractionError;
    };
