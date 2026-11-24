/**
 * Extraction script. Not a persistent content script: the service worker injects it into the
 * active tab with `scripting.executeScript` only after the user chooses the Reader toolbar
 * button (activeTab grant). It runs in the isolated world, reads a clone of the page or the
 * selection, sanitizes and maps it, and returns plain-text blocks as the injection result.
 */
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { extractFromWindow } from "../src/extraction/extract-page";
import { EXTRACTION_PROTOCOL_VERSION, type PageExtractionResult } from "../src/extraction/contract";

export default defineUnlistedScript((): PageExtractionResult => {
  try {
    return extractFromWindow(window);
  } catch {
    // Unexpected page state. Only a typed code leaves the page; no content or error text.
    return { status: "failed", protocolVersion: EXTRACTION_PROTOCOL_VERSION, error: "extraction_failed" };
  }
});
