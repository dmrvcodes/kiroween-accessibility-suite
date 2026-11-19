import type { z } from "zod";
import { transferBundleSchema } from "./schemas";
import type {
  ExportTransferBundleInput,
  ImportResult,
  TransferBundleV1,
  TransferResult,
  ValidationError,
} from "./types";

type PathSegment = string | number;
type ParsedTransferBundle = z.infer<typeof transferBundleSchema>;

/**
 * Creates a portable bundle from explicitly allowlisted domain fields. In particular, it does
 * not spread source objects, so browser-only metadata, credentials, and recording handles
 * cannot be copied into an export by accident.
 */
export function createTransferBundle(input: ExportTransferBundleInput): TransferResult<TransferBundleV1> {
  const bookmarks = input.bookmarks
    .filter((bookmark) => bookmark.documentId === input.document.id)
    .map((bookmark) => ({
      id: bookmark.id,
      documentId: bookmark.documentId,
      blockId: bookmark.blockId,
      createdAt: bookmark.createdAt,
      ...(bookmark.label === undefined ? {} : { label: bookmark.label }),
    }));

  const candidate = {
    format: "kiroween-accessibility-bundle" as const,
    schemaVersion: 1 as const,
    exportedAt: input.exportedAt,
    sourceApp: input.sourceApp,
    document: {
      schemaVersion: 1 as const,
      id: input.document.id,
      title: input.document.title,
      createdAt: input.document.createdAt,
      updatedAt: input.document.updatedAt,
      blocks: input.document.blocks.map((block) => ({
        id: block.id,
        kind: block.kind,
        text: block.text,
        source: {
          sourceUrl: block.source.sourceUrl,
          sourceType: block.source.sourceType,
          ...(block.source.startSeconds === undefined ? {} : { startSeconds: block.source.startSeconds }),
          ...(block.source.endSeconds === undefined ? {} : { endSeconds: block.source.endSeconds }),
        },
      })),
    },
    bookmarks,
    ...(input.preferences === undefined
      ? {}
      : {
          preferences: {
            fontScale: input.preferences.fontScale,
            lineHeight: input.preferences.lineHeight,
            theme: input.preferences.theme,
            reduceMotion: input.preferences.reduceMotion,
          },
        }),
    ...(input.resumeTarget === undefined ? {} : { resumeTarget: { blockId: input.resumeTarget.blockId } }),
  };

  return validateTransferBundle(candidate);
}

/** Serializes only an already validated bundle to JSON suitable for a UTF-8 Blob/download. */
export function serializeTransferBundle(bundle: TransferBundleV1): TransferResult<string> {
  const validated = validateTransferBundle(bundle);
  if (!validated.ok) {
    return validated;
  }

  return { ok: true, value: JSON.stringify(validated.value) };
}

/** Parses untrusted JSON before a persistence layer begins its atomic import transaction. */
export function deserializeTransferBundle(json: string): ImportResult {
  try {
    return validateTransferBundle(JSON.parse(json) as unknown);
  } catch {
    return { ok: false, error: validationError([], "The transfer bundle is not valid JSON") };
  }
}

/** Validates structure and all cross-record references without performing a write. */
export function validateTransferBundle(input: unknown): ImportResult {
  const unsupportedSchema = findUnsupportedSchema(input);
  if (unsupportedSchema !== undefined) {
    return {
      ok: false,
      error: {
        kind: "UnsupportedSchemaError",
        code: "unsupported_schema",
        message: `Schema version ${unsupportedSchema} is not supported`,
        schemaVersion: unsupportedSchema,
      },
    };
  }

  const parsed = transferBundleSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: validationError(toSafePath(issue?.path), issue?.message ?? "The transfer bundle is invalid"),
    };
  }

  return validateReferences(parsed.data);
}

function validateReferences(bundle: ParsedTransferBundle): ImportResult {
  const blockIds = new Set(bundle.document.blocks.map((block) => block.id));

  for (const [index, bookmark] of bundle.bookmarks.entries()) {
    if (bookmark.documentId !== bundle.document.id) {
      return referenceError(["bookmarks", index, "documentId"], "Bookmark must reference the exported document");
    }
    if (!blockIds.has(bookmark.blockId)) {
      return referenceError(["bookmarks", index, "blockId"], "Bookmark references a missing document block");
    }
  }

  if (bundle.resumeTarget !== undefined && !blockIds.has(bundle.resumeTarget.blockId)) {
    return referenceError(["resumeTarget", "blockId"], "Resume target references a missing document block");
  }

  return { ok: true, value: toTransferBundle(bundle) };
}

function toTransferBundle(bundle: ParsedTransferBundle): TransferBundleV1 {
  return {
    format: bundle.format,
    schemaVersion: bundle.schemaVersion,
    exportedAt: bundle.exportedAt,
    sourceApp: bundle.sourceApp,
    document: {
      schemaVersion: bundle.document.schemaVersion,
      id: bundle.document.id,
      title: bundle.document.title,
      createdAt: bundle.document.createdAt,
      updatedAt: bundle.document.updatedAt,
      blocks: bundle.document.blocks.map((block) => ({
        id: block.id,
        kind: block.kind,
        text: block.text,
        source: {
          sourceUrl: block.source.sourceUrl,
          sourceType: block.source.sourceType,
          ...(block.source.startSeconds === undefined ? {} : { startSeconds: block.source.startSeconds }),
          ...(block.source.endSeconds === undefined ? {} : { endSeconds: block.source.endSeconds }),
        },
      })),
    },
    bookmarks: bundle.bookmarks.map((bookmark) => ({
      id: bookmark.id,
      documentId: bookmark.documentId,
      blockId: bookmark.blockId,
      createdAt: bookmark.createdAt,
      ...(bookmark.label === undefined ? {} : { label: bookmark.label }),
    })),
    ...(bundle.preferences === undefined
      ? {}
      : {
          preferences: {
            fontScale: bundle.preferences.fontScale,
            lineHeight: bundle.preferences.lineHeight,
            theme: bundle.preferences.theme,
            reduceMotion: bundle.preferences.reduceMotion,
          },
        }),
    ...(bundle.resumeTarget === undefined ? {} : { resumeTarget: { blockId: bundle.resumeTarget.blockId } }),
  };
}

function findUnsupportedSchema(input: unknown): number | undefined {
  if (!isRecord(input) || typeof input.schemaVersion !== "number" || !Number.isInteger(input.schemaVersion)) {
    return undefined;
  }

  if (input.schemaVersion !== 1) {
    return input.schemaVersion;
  }

  if (isRecord(input.document) && typeof input.document.schemaVersion === "number" && input.document.schemaVersion !== 1) {
    return input.document.schemaVersion;
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validationError(path: readonly PathSegment[], message: string): ValidationError {
  return { kind: "ValidationError", code: "validation_error", message, path };
}

function toSafePath(path: readonly PropertyKey[] | undefined): readonly PathSegment[] {
  return path?.filter((segment): segment is PathSegment => typeof segment === "string" || typeof segment === "number") ?? [];
}

function referenceError(path: readonly PathSegment[], message: string): ImportResult {
  return {
    ok: false,
    error: { kind: "ReferenceIntegrityError", code: "reference_integrity_error", message, path },
  };
}
