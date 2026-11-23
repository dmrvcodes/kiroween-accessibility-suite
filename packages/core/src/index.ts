export {
  copyDocument,
  createDocument,
  updateDocument,
  validateDocument,
} from "./documents/document";
export type {
  AccessibleDocument,
  BlockDraft,
  BlockKind,
  Clock,
  CreateDocumentInput,
  DocumentBlock,
  DocumentDependencies,
  IdGenerator,
  SourceReference,
  SourceType,
  UpdateDocumentInput,
} from "./documents/document";
export {
  blockKinds,
  documentBlockSchema,
  documentSchema,
  normalizeText,
  sourceReferenceSchema,
  sourceTypes,
} from "./documents/document.schema";
export type {
  DocumentError,
  DocumentResult,
  DomainError,
  FieldPath,
  ReferenceIntegrityError,
  Result,
  UnsupportedSchemaError,
  ValidationError,
} from "./documents/document.errors";
export {
  accessibilityPreferencesSchema,
  bookmarkSchema,
  transferBundleSchema,
} from "./transfer/schemas";
export {
  createTransferBundle,
  deserializeTransferBundle,
  serializeTransferBundle,
  validateTransferBundle,
} from "./transfer/transfer-bundle";
export type {
  AccessibilityPreferences,
  AppId,
  Bookmark,
  DocumentRepository,
  ExportTransferBundleInput,
  ImportResult,
  ResumeTarget,
  TransferBundleV1,
  TransferResult,
} from "./transfer/types";
