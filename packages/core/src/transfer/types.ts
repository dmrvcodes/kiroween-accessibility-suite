import type { AppId } from "../apps/apps";
import type { Bookmark } from "../bookmarks/bookmark";
import type { AccessibleDocument } from "../documents/document";
import type { DomainError, Result } from "../documents/document.errors";
import type { AccessibilityPreferences } from "../preferences/preferences";

export type { AccessibleDocument, DocumentBlock, SourceReference } from "../documents/document";
export type {
  DomainError,
  ReferenceIntegrityError,
  UnsupportedSchemaError,
  ValidationError,
} from "../documents/document.errors";

export type { Bookmark } from "../bookmarks/bookmark";
export type { AccessibilityPreferences } from "../preferences/preferences";

/** Derived from the application registry (`apps/apps.ts`). */
export type { AppId } from "../apps/apps";

export interface ResumeTarget {
  readonly blockId: string;
}

export interface TransferBundleV1 {
  readonly format: "kiroween-accessibility-bundle";
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly sourceApp: AppId;
  readonly document: AccessibleDocument;
  readonly bookmarks: readonly Bookmark[];
  readonly preferences?: AccessibilityPreferences;
  readonly resumeTarget?: ResumeTarget;
}

export interface ExportTransferBundleInput {
  readonly exportedAt: string;
  readonly sourceApp: AppId;
  readonly document: AccessibleDocument;
  /** May contain app-wide bookmarks; only entries for document.id are exported. */
  readonly bookmarks: readonly Bookmark[];
  readonly preferences?: AccessibilityPreferences;
  readonly resumeTarget?: ResumeTarget;
}

export interface DocumentRepository {
  get(documentId: string): Promise<AccessibleDocument | undefined>;
  save(document: AccessibleDocument): Promise<void>;
  delete(documentId: string): Promise<void>;
}

export type TransferResult<T> = Result<T, DomainError>;

/** Parsed bundle is safe to hand to a persistence adapter for one atomic write. */
export type ImportResult = TransferResult<TransferBundleV1>;
