/**
 * Service-worker side of extraction (R-1, R-2, R-10): checks the tab, injects the extraction
 * script through an injected port, validates the untrusted reply and builds shared documents.
 * Every failure becomes a typed `ReaderContent` failure; this function does not reject.
 */
import { createDocument, type Clock } from "@accessibility/core";
import type { ExtractionError } from "../extraction/contract";
import { isSupportedPageUrl } from "../extraction/supported-page";
import { parsePageExtractionResult } from "../protocol/extraction-payload";
import type { DocumentChoice, ReaderContent } from "../protocol/runtime-messages";

/** Long enough for a large article on a slow machine; the Reader tab opens with a typed error after it. */
export const EXTRACTION_TIMEOUT_MS = 15_000;

export interface TabInfo {
  readonly id?: number | undefined;
  readonly url?: string | undefined;
}

export interface ExtractTabDependencies {
  /** Runs the extraction script in the tab's main frame and returns its result value. */
  readonly runExtraction: (tabId: number) => Promise<unknown>;
  readonly newDocumentId: () => string;
  readonly clock: Clock;
  readonly timeoutMs?: number;
  /** Local diagnostics for failures; receives no page content. */
  readonly report: (error: unknown) => void;
}

export async function extractTab(tab: TabInfo, dependencies: ExtractTabDependencies): Promise<ReaderContent> {
  // Without an activeTab grant the browser hides the URL, so an unknown URL is unsupported too.
  if (tab.id === undefined || !isSupportedPageUrl(tab.url)) return failed("unsupported_page");

  let raw: unknown;
  try {
    raw = await withTimeout(dependencies.runExtraction(tab.id), dependencies.timeoutMs ?? EXTRACTION_TIMEOUT_MS);
  } catch (error) {
    dependencies.report(error);
    return failed(error instanceof ExtractionTimeout ? "extraction_failed" : "injection_failed");
  }

  const result = parsePageExtractionResult(raw);
  if (result === null) return failed("invalid_payload");
  if (result.status === "failed") return failed(result.error);

  const choices: DocumentChoice[] = [];
  for (const candidate of result.candidates) {
    const documentId = dependencies.newDocumentId();
    const created = createDocument(
      {
        title: candidate.title,
        // Initial block IDs come from the document ID and source order (Reader design, step 6).
        blocks: candidate.blocks.map((block, index) => ({
          ...block,
          id: `${documentId}:${index + 1}`,
          source: { sourceUrl: result.sourceUrl, sourceType: "web-page" as const },
        })),
      },
      { clock: dependencies.clock, ids: { next: () => documentId } },
    );
    if (!created.ok) {
      dependencies.report(new Error(`Extracted content failed document validation (${created.error.code}).`));
      return failed("invalid_payload");
    }
    choices.push({ mode: candidate.mode, document: created.value });
  }
  return { status: "ready", choices };
}

class ExtractionTimeout extends Error {
  override readonly name = "ExtractionTimeout";
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ExtractionTimeout(`Extraction did not finish within ${timeoutMs} ms.`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function failed(error: ExtractionError): ReaderContent {
  return { status: "failed", error };
}
