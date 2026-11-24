import type { DomainError, Result } from "@accessibility/core";

/** Repository operation that failed; safe to show in diagnostics. */
export type StorageOperation =
  | "open"
  | "get-document"
  | "list-documents"
  | "put-document"
  | "remove-document"
  | "put-bookmark"
  | "list-bookmarks"
  | "remove-bookmark"
  | "get-preferences"
  | "save-preferences"
  | "import-bundle"
  | "get-resume-target";

/** IndexedDB failed or aborted. Previously committed values remain readable (SF-3). */
export interface PersistenceError {
  readonly kind: "PersistenceError";
  readonly code: "persistence_error";
  readonly message: string;
  readonly operation: StorageOperation;
  /** Underlying error for local diagnostics only. Non-enumerable, so it is never serialized. */
  readonly cause?: unknown;
}

/** The browser refused the write because the origin's storage quota is exhausted. */
export interface StorageQuotaError {
  readonly kind: "StorageQuotaError";
  readonly code: "storage_quota_exceeded";
  readonly message: string;
  readonly operation: StorageOperation;
  /** Underlying error for local diagnostics only. Non-enumerable, so it is never serialized. */
  readonly cause?: unknown;
}

export type StorageError = PersistenceError | StorageQuotaError;

/** Every error a repository can return: core validation errors for invalid input or stored records, or a storage failure. */
export type RepositoryError = DomainError | StorageError;

export type RepositoryResult<T> = Result<T, RepositoryError>;

/** Converts a thrown IndexedDB/Dexie error into a typed storage error with a safe message. */
export function toStorageError(operation: StorageOperation, cause: unknown): StorageError {
  const error: StorageError = isQuotaExceeded(cause)
    ? {
        kind: "StorageQuotaError",
        code: "storage_quota_exceeded",
        message: "Local storage is full. Free browser storage and try again.",
        operation,
      }
    : {
        kind: "PersistenceError",
        code: "persistence_error",
        message: "Local storage could not complete the operation. Previously saved data is unchanged.",
        operation,
      };
  Object.defineProperty(error, "cause", { value: cause, enumerable: false });
  return error;
}

/**
 * Runs one repository operation and converts any thrown storage error into a result. Domain
 * failures are already results and pass through unchanged.
 */
export async function runStorageOperation<T>(
  operation: StorageOperation,
  run: () => Promise<RepositoryResult<T>>,
): Promise<RepositoryResult<T>> {
  try {
    return await run();
  } catch (cause) {
    return { ok: false, error: toStorageError(operation, cause) };
  }
}

/** Dexie wraps native errors; the quota error may be the error itself or an inner cause. */
function isQuotaExceeded(cause: unknown): boolean {
  let current: unknown = cause;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth += 1) {
    const candidate = current as { readonly name?: unknown; readonly inner?: unknown; readonly cause?: unknown };
    if (candidate.name === "QuotaExceededError") {
      return true;
    }
    current = candidate.inner ?? candidate.cause;
  }
  return false;
}
