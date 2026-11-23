import type { AccessibleDocument } from "../documents/document";
import type { DomainError, Result } from "../documents/document.errors";

export type { AccessibleDocument, DocumentBlock, SourceReference } from "../documents/document";
export type {
  DomainError,
  ReferenceIntegrityError,
  UnsupportedSchemaError,
  ValidationError,
} from "../documents/document.errors";

export type AppId = "reader" | "captions";

export interface Bookmark {
  readonly id: string;
  readonly documentId: string;
  readonly blockId: string;
  readonly createdAt: string;
  readonly label?: string;
}

export interface AccessibilityPreferences {
  readonly fontScale: number;
  readonly lineHeight: number;
  readonly theme: "light" | "dark" | "high-contrast";
  readonly reduceMotion: boolean;
}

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
