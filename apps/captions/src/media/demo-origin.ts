/**
 * Media observation and navigation run only on the local demo origins during development or the
 * one explicitly configured HTTPS origin in a judge build (C-9). No host permission is granted:
 * the toolbar's activeTab gesture authorizes the one-time observer injection.
 */
import { DEMO_MEDIA_ORIGINS } from "../config";

export { DEMO_MEDIA_ORIGINS };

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
