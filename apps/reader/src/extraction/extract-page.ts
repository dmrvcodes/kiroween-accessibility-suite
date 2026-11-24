/**
 * In-page extraction (R-1, R-2, R-10). Runs in the source tab's isolated world after the user
 * chose the Reader toolbar button, and returns plain data only.
 *
 * - Selection mode: each selected range is copied with `Range.cloneContents()` into a separate
 *   inert document. The selection itself is not changed.
 * - Article mode: Mozilla Readability processes `document.cloneNode(true)`; Readability changes
 *   only that clone.
 * Both candidates are sanitized with DOMPurify's allowlist and mapped to plain-text blocks. When
 * the user selected text and an article was also found, both are returned so the Reader page can
 * offer the choice.
 */
import { Readability } from "@mozilla/readability";
import { normalizeText } from "@accessibility/core";
import {
  EXTRACTION_PROTOCOL_VERSION,
  type ExtractedBlock,
  type ExtractionCandidate,
  type PageExtractionError,
  type PageExtractionResult,
} from "./contract";
import { MAX_TITLE_LENGTH } from "./limits";
import { mapReadableContent } from "./map-readable-content";
import { sanitizeContent, type DomWindow } from "./sanitize-content";
import { isSupportedContentType, isSupportedPageUrl } from "./supported-page";

type CandidateOutcome =
  | { readonly ok: true; readonly candidate: ExtractionCandidate }
  | { readonly ok: false; readonly error: PageExtractionError };

export function extractFromWindow(win: DomWindow): PageExtractionResult {
  const sourceUrl = win.location.href;
  const doc = win.document;
  if (!isSupportedPageUrl(sourceUrl) || !isSupportedContentType(doc.contentType)) return failed("unsupported_page");

  const outcomes: CandidateOutcome[] = [];
  const selection = selectionRoot(win);
  if (selection !== null) {
    outcomes.push(toCandidate(win, "selection", `Selection from ${pageTitle(doc, sourceUrl)}`, selection, sourceUrl));
  }
  outcomes.push(articleCandidate(win, sourceUrl));

  const candidates = outcomes.flatMap((outcome) => (outcome.ok ? [outcome.candidate] : []));
  if (candidates.length > 0) {
    return { status: "extracted", protocolVersion: EXTRACTION_PROTOCOL_VERSION, sourceUrl, candidates };
  }
  return failed(mostRelevantError(outcomes.flatMap((outcome) => (outcome.ok ? [] : [outcome.error]))));
}

/** Copies the current non-empty selection into a detached container, or returns `null`. */
function selectionRoot(win: DomWindow): Element | null {
  const selection = win.getSelection();
  if (selection === null || selection.rangeCount === 0 || normalizeText(selection.toString()).length === 0) return null;
  const inert = win.document.implementation.createHTMLDocument("");
  const container = inert.createElement("div");
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const part = inert.createElement("div");
    part.append(inert.importNode(selection.getRangeAt(index).cloneContents(), true));
    container.append(part);
  }
  return container;
}

function articleCandidate(win: DomWindow, sourceUrl: string): CandidateOutcome {
  let article: ReturnType<Readability<Node>["parse"]>;
  try {
    const clone = win.document.cloneNode(true) as Document;
    article = new Readability<Node>(clone, { serializer: (node) => node }).parse();
  } catch {
    // Readability failed on this page's markup; reported as a typed failure, never with page content.
    return { ok: false, error: "extraction_failed" };
  }
  const content = article?.content;
  if (article === null || content === null || content === undefined) return { ok: false, error: "no_readable_content" };
  const title = articleTitle(win.document, clean(article.title)) || pageTitle(win.document, sourceUrl);
  const outcome = toCandidate(win, "article", title, content, sourceUrl);
  if (!outcome.ok) return outcome;
  return { ok: true, candidate: { ...outcome.candidate, blocks: withTitleHeading(outcome.candidate.blocks, outcome.candidate.title) } };
}

function toCandidate(win: DomWindow, mode: ExtractionCandidate["mode"], title: string, root: Node, sourceUrl: string): CandidateOutcome {
  let sanitized: DocumentFragment;
  try {
    sanitized = sanitizeContent(win, root);
  } catch {
    // Sanitization is the safety gate: without it nothing is returned.
    return { ok: false, error: "sanitization_failed" };
  }
  let mapped: ReturnType<typeof mapReadableContent>;
  try {
    mapped = mapReadableContent(sanitized, sourceUrl);
  } catch {
    // Unexpected DOM shape; reported as a typed failure.
    return { ok: false, error: "extraction_failed" };
  }
  if (!mapped.ok) return { ok: false, error: mapped.error };
  if (mapped.blocks.length === 0) return { ok: false, error: "no_readable_content" };
  return { ok: true, candidate: { mode, title: shorten(title), blocks: mapped.blocks } };
}

/**
 * Readability removes an `h1` that repeats the title and renames other `h1`s to `h2`, so the
 * article title becomes the level-1 heading: either the first heading when it repeats the
 * title, or a new first block.
 */
function withTitleHeading(blocks: readonly ExtractedBlock[], title: string): readonly ExtractedBlock[] {
  const [first, ...rest] = blocks;
  if (first?.kind === "heading" && normalizeText(first.text) === normalizeText(title)) return [{ ...first, level: 1 }, ...rest];
  return [{ kind: "heading", level: 1, text: shorten(title) }, ...blocks];
}

/**
 * Readability may keep a site suffix in the title ("Lesson – Example Site"). When the page's
 * first `h1` is part of that title, the `h1` is the article's own title. Reads the page only.
 */
function articleTitle(doc: Document, readabilityTitle: string): string {
  const heading = clean(doc.querySelector("h1")?.textContent);
  if (heading.length > 0 && normalizeText(readabilityTitle).includes(normalizeText(heading))) return heading;
  return readabilityTitle;
}

function pageTitle(doc: Document, sourceUrl: string): string {
  return clean(doc.title) || new URL(sourceUrl).hostname;
}

function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/gu, " ").trim();
}

function shorten(title: string): string {
  const chars = Array.from(title);
  return chars.length <= MAX_TITLE_LENGTH ? title : `${chars.slice(0, MAX_TITLE_LENGTH - 1).join("")}…`;
}

/** The most specific reason when no candidate succeeded. */
function mostRelevantError(errors: readonly PageExtractionError[]): PageExtractionError {
  const order: readonly PageExtractionError[] = ["sanitization_failed", "content_too_large", "extraction_failed", "unsupported_page"];
  return order.find((error) => errors.includes(error)) ?? "no_readable_content";
}

function failed(error: PageExtractionError): PageExtractionResult {
  return { status: "failed", protocolVersion: EXTRACTION_PROTOCOL_VERSION, error };
}
