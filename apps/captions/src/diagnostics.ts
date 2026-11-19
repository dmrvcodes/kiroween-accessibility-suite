/**
 * Local diagnostics. Logs only the error name and message: causes may carry stream IDs or other
 * sensitive detail, and callers never pass audio, credentials or transcript text.
 */
export function reportError(scope: string, error: unknown): void {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "non-error value thrown";
  console.error(`[captions/${scope}]`, text);
}
