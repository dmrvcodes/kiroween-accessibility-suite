/**
 * Maps sanitized content to plain-text blocks for the shared document model (R-1, R-2).
 *
 * - `h1`–`h6` become `heading` blocks with their level.
 * - `p`, `figcaption`, `dt`, `dd`, `caption`, `pre` and loose text between blocks become
 *   `paragraph` blocks; a table row becomes one paragraph with cells separated by " | ".
 * - `li` becomes a `list-item` (nested lists produce their own items after it).
 * - `blockquote` becomes one `quote` block, including its attribution.
 * - Links with visible text whose `href` resolves to an absolute http(s) URL are kept as block
 *   link metadata; other links keep only their text.
 * Whitespace is collapsed except in `pre`. Blocks without visible text are skipped.
 */
import { BLOCK_LINKS_MAX, LINK_HREF_MAX_LENGTH, LINK_TEXT_MAX_LENGTH, normalizeText, type HeadingLevel } from "@accessibility/core";
import type { ExtractedBlock, ExtractedLink } from "./contract";
import { MAX_BLOCK_TEXT_LENGTH, MAX_BLOCKS, MAX_TOTAL_TEXT_LENGTH } from "./limits";

export type MapResult =
  | { readonly ok: true; readonly blocks: readonly ExtractedBlock[] }
  | { readonly ok: false; readonly error: "content_too_large" };

const HEADING_LEVELS: Readonly<Record<string, HeadingLevel>> = { H1: 1, H2: 2, H3: 3, H4: 4, H5: 5, H6: 6 };
const PARAGRAPH_TAGS = new Set(["P", "FIGCAPTION", "DT", "DD", "CAPTION"]);
const CONTAINER_TAGS = new Set(["DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "FIGURE", "DL", "TABLE", "THEAD", "TBODY", "TFOOT", "UL", "OL"]);
const BLOCK_TAGS = new Set([...Object.keys(HEADING_LEVELS), ...PARAGRAPH_TAGS, ...CONTAINER_TAGS, "LI", "BLOCKQUOTE", "PRE", "TR"]);

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

class TooLarge extends Error {}

export function mapReadableContent(root: Node, baseUrl: string): MapResult {
  const blocks: ExtractedBlock[] = [];
  let totalLength = 0;

  const emit = (kind: ExtractedBlock["kind"], nodes: readonly Node[], options: { level?: HeadingLevel; preserveWhitespace?: boolean } = {}): void => {
    const { raw, links } = collectInline(nodes, baseUrl);
    const text = options.preserveWhitespace === true ? trimBlankLines(raw) : collapseWhitespace(raw);
    if (normalizeText(text).length === 0) return;
    if (text.length > MAX_BLOCK_TEXT_LENGTH || blocks.length >= MAX_BLOCKS) throw new TooLarge();
    totalLength += text.length;
    if (totalLength > MAX_TOTAL_TEXT_LENGTH) throw new TooLarge();
    const kept = links.slice(0, BLOCK_LINKS_MAX);
    const linkPart = kept.length === 0 ? {} : { links: kept };
    blocks.push(kind === "heading" ? { kind, level: options.level ?? 2, text, ...linkPart } : { kind, text, ...linkPart });
  };

  const mapChildren = (parent: Node): void => {
    let run: Node[] = [];
    const flush = (): void => {
      if (run.length > 0) emit("paragraph", run);
      run = [];
    };
    for (const child of Array.from(parent.childNodes)) {
      if (isBlockElement(child)) {
        flush();
        mapBlock(child);
      } else {
        run.push(child);
      }
    }
    flush();
  };

  const mapBlock = (element: Element): void => {
    const tag = element.tagName.toUpperCase();
    const level = HEADING_LEVELS[tag];
    if (level !== undefined) return emit("heading", [element], { level });
    if (PARAGRAPH_TAGS.has(tag)) return emit("paragraph", [element]);
    if (tag === "PRE") return emit("paragraph", [element], { preserveWhitespace: true });
    if (tag === "BLOCKQUOTE") return emit("quote", [element]);
    if (tag === "TR") return emitRow(element);
    if (tag === "LI") {
      const children = Array.from(element.childNodes);
      const nested = new Set<Node>(children.filter((child) => isElementWithTag(child, "UL") || isElementWithTag(child, "OL")));
      emit("list-item", children.filter((child) => !nested.has(child)));
      for (const list of nested) mapChildren(list);
      return;
    }
    mapChildren(element);
  };

  const emitRow = (row: Element): void => {
    const cells = Array.from(row.children).filter((cell) => isElementWithTag(cell, "TD") || isElementWithTag(cell, "TH"));
    const nodes: Node[] = [];
    cells.forEach((cell, index) => {
      if (index > 0) nodes.push(row.ownerDocument.createTextNode(" | "));
      nodes.push(cell);
    });
    emit("paragraph", nodes.length > 0 ? nodes : [row]);
  };

  try {
    mapChildren(root);
  } catch (error) {
    if (error instanceof TooLarge) return { ok: false, error: "content_too_large" };
    throw error;
  }
  return { ok: true, blocks };
}

function collectInline(nodes: readonly Node[], baseUrl: string): { raw: string; links: ExtractedLink[] } {
  let raw = "";
  const links: ExtractedLink[] = [];
  const visit = (node: Node): void => {
    if (node.nodeType === TEXT_NODE) {
      raw += node.nodeValue ?? "";
      return;
    }
    if (node.nodeType !== ELEMENT_NODE) return;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (tag === "BR") {
      raw += "\n";
      return;
    }
    // Block boundaries inside an inline run (for example paragraphs in a list item) stay separate words.
    const separate = BLOCK_TAGS.has(tag) || tag === "TD" || tag === "TH";
    if (separate) raw += " ";
    if (tag === "A") {
      const link = toLink(element, baseUrl);
      if (link !== null) links.push(link);
    }
    for (const child of Array.from(element.childNodes)) visit(child);
    if (separate) raw += " ";
  };
  for (const node of nodes) visit(node);
  return { raw, links };
}

function toLink(anchor: Element, baseUrl: string): ExtractedLink | null {
  const href = anchor.getAttribute("href");
  if (href === null) return null;
  const text = collapseWhitespace(anchor.textContent ?? "");
  if (normalizeText(text).length === 0 || text.length > LINK_TEXT_MAX_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(href, baseUrl);
  } catch {
    // An unparseable href keeps its text only.
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.href.length > LINK_HREF_MAX_LENGTH) return null;
  return { text, href: url.href };
}

function isBlockElement(node: Node): node is Element {
  return node.nodeType === ELEMENT_NODE && BLOCK_TAGS.has((node as Element).tagName.toUpperCase());
}

function isElementWithTag(node: Node, tag: string): node is Element {
  return node.nodeType === ELEMENT_NODE && (node as Element).tagName.toUpperCase() === tag;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function trimBlankLines(value: string): string {
  return value.replace(/^\s*\n/u, "").replace(/\s+$/u, "");
}
