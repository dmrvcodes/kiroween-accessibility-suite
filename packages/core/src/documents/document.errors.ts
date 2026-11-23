/** A safe, serializable location inside a validated payload. Never contains payload values. */
export type FieldPath = readonly (string | number)[];

export interface ValidationError {
  readonly kind: "ValidationError";
  readonly code: "validation_error";
  readonly message: string;
  readonly path: FieldPath;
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
  readonly path: FieldPath;
}

export type DomainError = ValidationError | UnsupportedSchemaError | ReferenceIntegrityError;

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

/** Errors produced by document validation and creation operations. */
export type DocumentError = ValidationError | UnsupportedSchemaError;

export type DocumentResult<T> = Result<T, DocumentError>;

export function validationError(path: FieldPath, message: string): ValidationError {
  return { kind: "ValidationError", code: "validation_error", message, path };
}

export function unsupportedSchemaError(schemaVersion: number): UnsupportedSchemaError {
  return {
    kind: "UnsupportedSchemaError",
    code: "unsupported_schema",
    message: `Schema version ${schemaVersion} is not supported`,
    schemaVersion,
  };
}

export function referenceIntegrityError(path: FieldPath, message: string): ReferenceIntegrityError {
  return { kind: "ReferenceIntegrityError", code: "reference_integrity_error", message, path };
}

/** The subset of a schema issue needed to build a safe `ValidationError`. */
export interface SchemaIssue {
  readonly code?: string;
  readonly path: readonly PropertyKey[];
  readonly message: string;
}
/**
 * Converts the first schema issue to a `ValidationError` with a safe path and message.
 * Unknown-field messages would quote payload-controlled key names, so they use a fixed message.
 */
export function issueToValidationError(issue: SchemaIssue | undefined, fallback: string): ValidationError {
  if (issue === undefined) {
    return validationError([], fallback);
  }
  const message = issue.code === "unrecognized_keys" ? "The payload contains an unsupported field" : issue.message;
  return validationError(toSafePath(issue.path), message);
}
/** Keeps only string and number segments so symbols never leak into a serialized error. */
export function toSafePath(path: readonly PropertyKey[] | undefined): FieldPath {
  return path?.filter((segment): segment is string | number => typeof segment === "string" || typeof segment === "number") ?? [];
}
