/**
 * Local diagnostics. Logs only the error name and message; callers never pass page content.
 */
export function reportError(scope: string, error: unknown): void {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "non-error value thrown";
  console.error(`[reader/${scope}]`, text);
}
