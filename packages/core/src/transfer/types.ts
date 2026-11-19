export type AppId = "reader" | "captions";

export interface SourceReference {
  readonly sourceUrl: string;
  readonly sourceType: "web-page" | "media" | "transcript";
  readonly startSeconds?: number;
  readonly endSeconds?: number;
}

export interface DocumentBlock {
  readonly id: string;
  readonly kind: "heading" | "paragraph" | "list-item" | "quote" | "caption";
  readonly text: string;
  readonly source: SourceReference;
}

export interface AccessibleDocument {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly blocks: readonly DocumentBlock[];
}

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

export interface ValidationError {
  readonly kind: "ValidationError";
  readonly code: "validation_error";
  readonly message: string;
  readonly path: readonly (string | number)[];
}

export interface UnsupportedSchemaError {
  readonly kind: "UnsupportedSchemaError";
  readonly code: "unsupported_schema";
  readonly message: string;
  readonly schemaVersion: number;
}

export interface ReferenceIntegrityError {
  readonly kind: "ReferenceIntegrityError";
  readonly code: "reference_integrity_error";
  readonly message: string;
  readonly path: readonly (string | number)[];
}

export type DomainError = ValidationError | UnsupportedSchemaError | ReferenceIntegrityError;

export type TransferResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: DomainError };

/** Parsed bundle is safe to hand to a persistence adapter for one atomic write. */
export type ImportResult = TransferResult<TransferBundleV1>;
