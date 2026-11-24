/**
 * Which tabs Reader may extract from (R-1). Browsers block scripts on their own pages and on the
 * extension stores, and core accepts only http(s) source URLs, so everything else is reported as
 * `unsupported_page` before injection is attempted. `file:` pages are unsupported even when the
 * user allowed file access, because a document's source must be an http(s) URL.
 */
const STORE_PAGES: readonly { readonly host: string; readonly pathPrefix: string }[] = [
  { host: "chromewebstore.google.com", pathPrefix: "/" },
  { host: "chrome.google.com", pathPrefix: "/webstore" },
  { host: "microsoftedge.microsoft.com", pathPrefix: "/addons" },
];

export function isSupportedPageUrl(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Not an absolute URL: nothing Reader could cite as a source.
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  return !STORE_PAGES.some((page) => url.hostname === page.host && url.pathname.startsWith(page.pathPrefix));
}

/** HTML documents only; the PDF viewer, images and plain-text views are unsupported. */
export function isSupportedContentType(contentType: string): boolean {
  return contentType === "text/html" || contentType === "application/xhtml+xml";
}
