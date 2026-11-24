import { issueToValidationError, unsupportedSchemaError, validationError, type DocumentResult } from "./document.errors";
import { blockKinds, documentSchema, normalizeText, sourceTypes, type ParsedAccessibleDocument } from "./document.schema";

export type BlockKind = (typeof blockKinds)[number];
export type SourceType = (typeof sourceTypes)[number];

export interface SourceReference {
  readonly sourceUrl: string;
  readonly sourceType: SourceType;
  /** Seconds from the start of the source. Present together with `endSeconds` or not at all. */
  readonly startSeconds?: number;
  readonly endSeconds?: number;
}

/** A source hyperlink inside a block: visible text and an absolute http(s) URL. */
export interface DocumentLink {
  readonly text: string;
  readonly href: string;
}

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * One ordered unit of an accessible document. `kind: "gap"` marks known missing source content
 * (for example dropped caption audio); its `text` is a human-readable description of the gap and
 * its source always carries a positive time range.
 *
 * Optional, additive schema-v1 fields: `level` (heading blocks only) keeps the source heading
 * hierarchy for a table of contents, and `links` keeps source hyperlinks found in the block.
 * Consumers that ignore them still render the block's plain text.
 */
export interface DocumentBlock {
  readonly id: string;
  readonly kind: BlockKind;
  readonly text: string;
  readonly source: SourceReference;
  readonly level?: HeadingLevel;
  readonly links?: readonly DocumentLink[];
}

export interface AccessibleDocument {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly title: string;
  /** ISO-8601 UTC timestamp. */
  readonly createdAt: string;
  /** ISO-8601 UTC timestamp. */
  readonly updatedAt: string;
  readonly blocks: readonly DocumentBlock[];
}

/** Supplies the current time to creation operations so they stay deterministic under test. */
export interface Clock {
  now(): Date;
}

/** Supplies new opaque identifiers to creation operations. */
export interface IdGenerator {
  next(): string;
}

export interface DocumentDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Block content supplied by an application. An explicit `id` is kept as is (for example a
 * Captions ID derived from session and segment); otherwise an ID is reused or generated.
 */
export interface BlockDraft {
  readonly id?: string;
  readonly kind: BlockKind;
  readonly text: string;
  readonly source: SourceReference;
  readonly level?: HeadingLevel;
  readonly links?: readonly DocumentLink[];
}

export interface CreateDocumentInput {
  readonly title: string;
  readonly blocks: readonly BlockDraft[];
}

export interface UpdateDocumentInput {
  readonly title?: string;
  readonly blocks: readonly BlockDraft[];
}

/** Validates untrusted input and returns a freshly constructed, allowlisted document. */
export function validateDocument(input: unknown): DocumentResult<AccessibleDocument> {
  if (isRecord(input) && typeof input.schemaVersion === "number" && Number.isInteger(input.schemaVersion) && input.schemaVersion !== 1) {
    return { ok: false, error: unsupportedSchemaError(input.schemaVersion) };
  }

  const parsed = documentSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: issueToValidationError(parsed.error.issues[0], "The document is invalid") };
  }

  return { ok: true, value: copyDocument(parsed.data) };
}

/** Creates a schema-v1 document with a generated ID and identical created/updated timestamps. */
export function createDocument(input: CreateDocumentInput, dependencies: DocumentDependencies): DocumentResult<AccessibleDocument> {
  const timestamp = currentTimestamp(dependencies.clock);
  if (!timestamp.ok) {
    return timestamp;
  }

  return validateDocument({
    schemaVersion: 1,
    id: dependencies.ids.next(),
    title: input.title,
    createdAt: timestamp.value,
    updatedAt: timestamp.value,
    blocks: input.blocks.map((draft) => copyBlock({ ...draft, id: draft.id ?? dependencies.ids.next() })),
  });
}

/**
 * Replaces the document's blocks with `input.blocks`, keeping the document ID and `createdAt`.
 *
 * A draft without an explicit ID reuses the ID of the first not-yet-claimed existing block that
 * is unchanged: same kind, same normalized text and an identical source reference. Bookmarks on
 * such blocks therefore stay resolvable (SF-1, SF-4). Any other draft receives a new ID.
 */
export function updateDocument(
  document: AccessibleDocument,
  input: UpdateDocumentInput,
  dependencies: DocumentDependencies,
): DocumentResult<AccessibleDocument> {
  const timestamp = currentTimestamp(dependencies.clock);
  if (!timestamp.ok) {
    return timestamp;
  }

  const claimed = new Set(input.blocks.flatMap((draft) => (draft.id === undefined ? [] : [draft.id])));
  const blocks = input.blocks.map((draft) => {
    if (draft.id !== undefined) {
      return copyBlock({ ...draft, id: draft.id });
    }
    const match = document.blocks.find((existing) => !claimed.has(existing.id) && isUnchangedBlock(existing, draft));
    const id = match?.id ?? dependencies.ids.next();
    claimed.add(id);
    return copyBlock({ ...draft, id });
  });

  return validateDocument({
    schemaVersion: 1,
    id: document.id,
    title: input.title ?? document.title,
    createdAt: document.createdAt,
    updatedAt: timestamp.value,
    blocks,
  });
}

/** Reconstructs a document from allowlisted fields so extra runtime properties never propagate. */
export function copyDocument(document: AccessibleDocument | ParsedAccessibleDocument): AccessibleDocument {
  return {
    schemaVersion: document.schemaVersion,
    id: document.id,
    title: document.title,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    blocks: document.blocks.map(copyBlock),
  };
}

function copyBlock(block: DocumentBlock | ParsedAccessibleDocument["blocks"][number]): DocumentBlock {
  return {
    id: block.id,
    kind: block.kind,
    text: block.text,
    source: {
      sourceUrl: block.source.sourceUrl,
      sourceType: block.source.sourceType,
      ...(block.source.startSeconds === undefined ? {} : { startSeconds: block.source.startSeconds }),
      ...(block.source.endSeconds === undefined ? {} : { endSeconds: block.source.endSeconds }),
    },
    ...(block.level === undefined ? {} : { level: block.level }),
    ...(block.links === undefined ? {} : { links: block.links.map((link) => ({ text: link.text, href: link.href })) }),
  };
}

function isUnchangedBlock(existing: DocumentBlock, draft: BlockDraft): boolean {
  return (
    existing.kind === draft.kind &&
    normalizeText(existing.text) === normalizeText(draft.text) &&
    existing.source.sourceUrl === draft.source.sourceUrl &&
    existing.source.sourceType === draft.source.sourceType &&
    existing.source.startSeconds === draft.source.startSeconds &&
    existing.source.endSeconds === draft.source.endSeconds &&
    existing.level === draft.level &&
    sameLinks(existing.links, draft.links)
  );
}

function sameLinks(left: readonly DocumentLink[] | undefined, right: readonly DocumentLink[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((link, index) => link.text === b[index]?.text && link.href === b[index]?.href);
}

function currentTimestamp(clock: Clock): DocumentResult<string> {
  const now = clock.now();
  if (!Number.isFinite(now.getTime())) {
    return { ok: false, error: validationError(["updatedAt"], "The clock returned an invalid time") };
  }
  return { ok: true, value: now.toISOString() };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
