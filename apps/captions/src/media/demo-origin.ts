/**
 * The controlled demo origins (`apps/demo`, fixed port 5173). Media observation and navigation
 * run only on these origins (C-9, product MVP boundary: one verified HTML5 video adapter).
 * No browser globals, so the service worker, content script and tests share it.
 */
export const DEMO_MEDIA_ORIGINS: readonly string[] = ["http://127.0.0.1:5173", "http://localhost:5173"];

/** The one element the adapter observes. */
export const DEMO_MEDIA_SELECTOR = "[data-captions-demo-media]";

export function isDemoMediaUrl(url: string | undefined): boolean {
  if (url === undefined) return false;
  try {
    return DEMO_MEDIA_ORIGINS.includes(new URL(url).origin);
  } catch {
    return false; // not a URL, so not the demo page
  }
}
