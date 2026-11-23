import type { z } from "zod";
import { copyBookmark, validateBookmarkReferences } from "../bookmarks/bookmark";
import { copyDocument } from "../documents/document";
import {
  referenceIntegrityError,
  toSafePath,
  unsupportedSchemaError,
  validationError,
  type FieldPath,
} from "../documents/document.errors";
import { copyPreferences } from "../preferences/preferences";
import { transferBundleSchema } from "./schemas";
import type { ExportTransferBundleInput, ImportResult, TransferBundleV1, TransferResult } from "./types";

type ParsedTransferBundle = z.infer<typeof transferBundleSchema>;

/**
 * Creates a portable bundle from explicitly allowlisted domain fields. In particular, it does
 * not spread source objects, so browser-only metadata, credentials, and recording handles
 * cannot be copied into an export by accident.
 */
export function createTransferBundle(input: ExportTransferBundleInput): TransferResult<TransferBundleV1> {
  const bookmarks = input.bookmarks.filter((bookmark) => bookmark.documentId === input.document.id).map(copyBookmark);

  const candidate = {
    format: "kiroween-accessibility-bundle" as const,
    schemaVersion: 1 as const,
    exportedAt: input.exportedAt,
    sourceApp: input.sourceApp,
    document: copyDocument(input.document),
    bookmarks,
    ...(input.preferences === undefined ? {} : { preferences: copyPreferences(input.preferences) }),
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
    return { ok: false, error: unsupportedSchemaError(unsupportedSchema) };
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
  const bookmarkReferences = validateBookmarkReferences(
    copyDocument(bundle.document),
    bundle.bookmarks.map(copyBookmark),
    ["bookmarks"],
  );
  if (!bookmarkReferences.ok) {
    return bookmarkReferences;
  }

  const blockIds = new Set(bundle.document.blocks.map((block) => block.id));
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
    document: copyDocument(bundle.document),
    bookmarks: bundle.bookmarks.map(copyBookmark),
    ...(bundle.preferences === undefined ? {} : { preferences: copyPreferences(bundle.preferences) }),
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

function referenceError(path: FieldPath, message: string): ImportResult {
  return { ok: false, error: referenceIntegrityError(path, message) };
}
