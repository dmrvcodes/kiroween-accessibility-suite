import type { AccessibleDocument, BlockKind, DocumentBlock } from "../documents/document";

/**
 * Maximum excerpt length in UTF-16 code units, excluding any ellipsis a view adds for
 * `truncatedStart` / `truncatedEnd`.
 */
export const SEARCH_EXCERPT_MAX_LENGTH = 160;

/** Half-open `[start, end)` UTF-16 offsets into the original, unnormalized block text. */
export interface SearchRange {
  readonly start: number;
  readonly end: number;
}

/**
 * A bounded window of the original block text around the block's first match.
 * `text === block.text.slice(start, end)`. A view shows an ellipsis on a side whose flag is true.
 */
export interface SearchExcerpt {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly truncatedStart: boolean;
  readonly truncatedEnd: boolean;
  /** Match ranges clipped to the excerpt, relative to `excerpt.text`. */
  readonly highlights: readonly SearchRange[];
}

export interface SearchTimeRange {
  readonly startSeconds: number;
  readonly endSeconds: number;
}

export interface BlockSearchHit {
  readonly blockId: string;
  readonly blockIndex: number;
  readonly kind: BlockKind;
  /** Sorted, non-overlapping ranges into `block.text`, aligned to grapheme boundaries. */
  readonly ranges: readonly SearchRange[];
  readonly excerpt: SearchExcerpt;
  /** The block's source media range, present only when the block has one. */
  readonly timeRange?: SearchTimeRange;
}

export interface DocumentSearchResult {
  readonly documentId: string;
  /** The query in its normalized comparison form; empty when nothing was searched. */
  readonly query: string;
  /** Matching blocks in document order. */
  readonly hits: readonly BlockSearchHit[];
  /** True when at least one more matching block exists beyond `limit`. */
  readonly truncated: boolean;
}

export interface SearchOptions {
  /**
   * Gap blocks describe missing source content rather than captured text, so they are excluded
   * by default. Set to true to let a query such as "missing audio" find them.
   */
  readonly includeGaps?: boolean;
  /** Maximum number of hits. Must be a positive integer. */
  readonly limit?: number;
}

/**
 * Searches one document in memory (SF-5).
 *
 * Query and block text are compared in the form produced by {@link normalizeSearchText}: per
 * grapheme NFKC, locale-independent case folding, whitespace runs collapsed to one space and
 * leading/trailing whitespace dropped. Occurrences are found left to right without overlap.
 * Each occurrence is reported as the smallest run of whole original graphemes that contains it,
 * so a match that starts or ends inside a grapheme whose normalized form has several characters
 * (for example "f" inside the ligature "ﬁ") highlights that whole grapheme; occurrences that
 * expand to overlapping ranges are merged.
 *
 * A query that is empty after normalization returns an empty result without reading the blocks.
 */
export function searchDocument(document: AccessibleDocument, query: string, options: SearchOptions = {}): DocumentSearchResult {
  const limit = options.limit;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
    throw new RangeError("Search limit must be a positive integer");
  }
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) {
    return { documentId: document.id, query: "", hits: [], truncated: false };
  }
  const hits: BlockSearchHit[] = [];
  const blocks = document.blocks;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block === undefined || (block.kind === "gap" && options.includeGaps !== true)) {
      continue;
    }
    const hit = searchBlock(block, index, normalizedQuery);
    if (hit === undefined) {
      continue;
    }
    if (limit !== undefined && hits.length === limit) {
      return { documentId: document.id, query: normalizedQuery, hits, truncated: true };
    }
    hits.push(hit);
  }
  return { documentId: document.id, query: normalizedQuery, hits, truncated: false };
}

/**
 * The search comparison form of `value`. Each grapheme is normalized independently with
 * NFKC, then upper- and lower-cased (locale-independent; this folds "ß" to "ss" and final
 * sigma to "σ") and normalized with NFKC again. Whitespace graphemes collapse as in
 * `normalizeText`. Locale-specific rules such as Turkish dotless i are not applied.
 */
export function normalizeSearchText(value: string): string {
  return foldText(value).folded;
}

interface FoldedUnit {
  /** Original UTF-16 offsets of the grapheme run this unit covers. */
  readonly start: number;
  readonly end: number;
  readonly folded: string;
}

interface FoldedText {
  readonly folded: string;
  readonly units: readonly FoldedUnit[];
  /** For each UTF-16 offset in `folded`, the index of the unit that produced it. */
  readonly unitAt: readonly number[];
  readonly graphemes: readonly SearchRange[];
}

const graphemeSegmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
const whitespaceOnly = /^\s+$/u;

function segmentGraphemes(value: string): SearchRange[] {
  return Array.from(graphemeSegmenter.segment(value), ({ index, segment }) => ({ start: index, end: index + segment.length }));
}

function foldGrapheme(grapheme: string): string {
  return grapheme.normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC");
}

function foldText(value: string): FoldedText {
  const graphemes = segmentGraphemes(value);
  const units: FoldedUnit[] = [];
  let pendingSpace: { start: number; end: number } | undefined;
  for (const grapheme of graphemes) {
    const folded = foldGrapheme(value.slice(grapheme.start, grapheme.end));
    if (folded.length === 0) {
      continue;
    }
    if (whitespaceOnly.test(folded)) {
      pendingSpace = pendingSpace === undefined ? { ...grapheme } : { start: pendingSpace.start, end: grapheme.end };
      continue;
    }
    if (pendingSpace !== undefined && units.length > 0) {
      units.push({ ...pendingSpace, folded: " " });
    }
    pendingSpace = undefined;
    units.push({ start: grapheme.start, end: grapheme.end, folded });
  }
  let folded = "";
  const unitAt: number[] = [];
  units.forEach((unit, index) => {
    folded += unit.folded;
    for (let offset = 0; offset < unit.folded.length; offset += 1) {
      unitAt.push(index);
    }
  });
  return { folded, units, unitAt, graphemes };
}

function searchBlock(block: DocumentBlock, blockIndex: number, normalizedQuery: string): BlockSearchHit | undefined {
  const text = foldText(block.text);
  const ranges: SearchRange[] = [];
  let from = 0;
  for (;;) {
    const found = text.folded.indexOf(normalizedQuery, from);
    if (found < 0) {
      break;
    }
    const end = found + normalizedQuery.length;
    const firstUnit = text.units[text.unitAt[found] ?? -1];
    const lastUnit = text.units[text.unitAt[end - 1] ?? -1];
    if (firstUnit === undefined || lastUnit === undefined) {
      throw new Error("Search offset map is inconsistent");
    }
    const previous = ranges.at(-1);
    if (previous !== undefined && firstUnit.start < previous.end) {
      ranges[ranges.length - 1] = { start: previous.start, end: Math.max(previous.end, lastUnit.end) };
    } else {
      ranges.push({ start: firstUnit.start, end: lastUnit.end });
    }
    from = end;
  }
  const first = ranges[0];
  if (first === undefined) {
    return undefined;
  }
  const { startSeconds, endSeconds } = block.source;
  return {
    blockId: block.id,
    blockIndex,
    kind: block.kind,
    ranges,
    excerpt: buildExcerpt(block.text, text.graphemes, first, ranges),
    ...(startSeconds === undefined || endSeconds === undefined ? {} : { timeRange: { startSeconds, endSeconds } }),
  };
}

/**
 * Centers the first match in a window of at most {@link SEARCH_EXCERPT_MAX_LENGTH} code units,
 * snapped inward to grapheme boundaries and with edge whitespace removed. A first match longer
 * than the bound is shown from its start. If a single grapheme exceeds the bound, the window is
 * cut at a code point boundary so surrogate pairs are never split.
 */
function buildExcerpt(text: string, graphemes: readonly SearchRange[], match: SearchRange, ranges: readonly SearchRange[]): SearchExcerpt {
  const max = SEARCH_EXCERPT_MAX_LENGTH;
  let windowStart: number;
  let windowEnd: number;
  if (match.end - match.start >= max) {
    windowStart = match.start;
    windowEnd = match.start + max;
  } else {
    const before = Math.floor((max - (match.end - match.start)) / 2);
    windowStart = Math.max(0, match.start - before);
    windowEnd = Math.min(text.length, windowStart + max);
    windowStart = Math.max(0, windowEnd - max);
  }
  let start = graphemes.find((grapheme) => grapheme.start >= windowStart)?.start ?? match.start;
  let end = graphemes.findLast((grapheme) => grapheme.end <= windowEnd && grapheme.end > start)?.end ?? codePointCut(text, start, windowEnd);
  const isSpace = (grapheme: SearchRange): boolean => whitespaceOnly.test(text.slice(grapheme.start, grapheme.end));
  for (const grapheme of graphemes) {
    if (grapheme.start !== start || start >= match.start || !isSpace(grapheme)) continue;
    start = grapheme.end;
  }
  for (let index = graphemes.length - 1; index >= 0; index -= 1) {
    const grapheme = graphemes[index];
    if (grapheme === undefined || grapheme.end !== end || end <= match.end || !isSpace(grapheme)) continue;
    end = grapheme.start;
  }
  const highlights = ranges
    .filter((range) => range.start < end && range.end > start)
    .map((range) => ({ start: Math.max(range.start, start) - start, end: Math.min(range.end, end) - start }));
  return {
    text: text.slice(start, end),
    start,
    end,
    truncatedStart: text.slice(0, start).trim().length > 0,
    truncatedEnd: text.slice(end).trim().length > 0,
    highlights,
  };
}

/** The furthest code point boundary at or before `limit`, keeping at least one code point. */
function codePointCut(text: string, start: number, limit: number): number {
  let end = start;
  for (const codePoint of text.slice(start)) {
    if (end > start && end + codePoint.length > limit) break;
    end += codePoint.length;
  }
  return end;
}
