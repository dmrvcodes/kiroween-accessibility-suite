/**
 * DOM helpers shared by the reading surface and later Reader features (table of contents,
 * bookmarks, speech highlight).
 */

/**
 * Stable element ID for a document block: `block-` followed by the block ID with every character
 * outside `[A-Za-z0-9-]` written as `_<hex code point>_`. The mapping is injective, so two blocks
 * never share an element ID, and the result is a valid fragment and CSS identifier without
 * escaping (for example `article:1` becomes `block-article_3a_1`).
 */
export function blockElementId(blockId: string): string {
  return `block-${blockId.replace(/[^A-Za-z0-9-]/gu, (character) => `_${(character.codePointAt(0) ?? 0).toString(16)}_`)}`;
}

/** Media time as `m:ss` or `h:mm:ss`, rounded down to whole seconds. */
export function formatMediaTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}

/** True when the user (Reader preference or system setting) asked for reduced motion. */
export function prefersReducedMotion(root: HTMLElement = document.documentElement): boolean {
  if (root.getAttribute("data-reduce-motion") === "true") return true;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Scrolls a block's element into view (smoothly unless motion is reduced) and optionally focuses
 * it. Block elements have `tabindex="-1"`, so focus never enters the tab order. Returns false when
 * the block is not rendered.
 */
export function revealBlock(blockId: string, options: { readonly focus: boolean }): boolean {
  const element = document.getElementById(blockElementId(blockId));
  if (element === null) return false;
  // jsdom does not implement scrollIntoView.
  if (typeof element.scrollIntoView === "function") {
    element.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }
  if (options.focus) element.focus({ preventScroll: true });
  return true;
}
