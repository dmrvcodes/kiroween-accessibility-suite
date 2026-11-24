/**
 * Sanitizes extracted content with DOMPurify and an explicit allowlist (R-2).
 *
 * Runs inside the injected extraction script on content that is already a detached clone, so
 * the live page is never touched. The result is a fragment in DOMPurify's own inert document;
 * it is only read by the mapper and is never inserted into any page. Reader receives plain text.
 */
import createDOMPurify, { type Config } from "dompurify";

/** Semantic text elements kept for mapping. Everything else is removed (its text may remain). */
export const ALLOWED_TAGS = [
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "br", "pre", "blockquote", "figure", "figcaption",
  "ul", "ol", "li", "dl", "dt", "dd",
  "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td",
  "a", "strong", "em", "b", "i", "u", "s", "mark", "small", "sub", "sup", "code", "cite", "q", "abbr", "time", "span",
  "div", "section", "article", "main", "header", "footer",
] as const;

/** Only link targets survive; no styles, classes, IDs, event handlers, data-* or ARIA. */
export const ALLOWED_ATTR = ["href"] as const;

/**
 * `href` may be http(s) or relative (resolved against the page URL by the mapper, which drops
 * any result that is not http(s)). Every other scheme, including `javascript:`, `data:`,
 * `vbscript:` and `blob:`, is removed. DOMPurify strips whitespace and control characters before
 * testing, so obfuscations such as `java\tscript:` are also removed.
 */
export const ALLOWED_URI_REGEXP = /^(?:https?:|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** Form controls are dropped with their text, in addition to DOMPurify's defaults (script, style, template, svg, math, iframe…). */
const FORBID_CONTENTS = ["button", "select", "option", "optgroup", "datalist", "textarea", "output"];

const CONFIG = {
  ALLOWED_TAGS: [...ALLOWED_TAGS],
  ALLOWED_ATTR: [...ALLOWED_ATTR],
  ALLOWED_URI_REGEXP,
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  ADD_FORBID_CONTENTS: FORBID_CONTENTS,
  KEEP_CONTENT: true,
  WHOLE_DOCUMENT: false,
  RETURN_DOM_FRAGMENT: true,
} satisfies Config;

/**
 * Removes content the author hid from every reader (`hidden`, `aria-hidden="true"`). The input
 * must be a detached clone owned by the caller: it is changed in place.
 */
export function removeHiddenContent(root: ParentNode): void {
  for (const element of Array.from(root.querySelectorAll('[hidden], [aria-hidden="true"]'))) element.remove();
}

/** A window with its DOM constructors, as DOMPurify needs. */
export type DomWindow = Window & typeof globalThis;

/** Sanitizes a detached clone. `purifyWindow` supplies the DOM implementation DOMPurify parses with. */
export function sanitizeContent(purifyWindow: DomWindow, detachedRoot: Node): DocumentFragment {
  if (isParentNode(detachedRoot)) removeHiddenContent(detachedRoot);
  const purify = createDOMPurify(purifyWindow);
  if (!purify.isSupported) throw new Error("DOMPurify is not supported in this environment.");
  return purify.sanitize(detachedRoot, CONFIG);
}

function isParentNode(node: Node): node is Node & ParentNode {
  return "querySelectorAll" in node;
}
