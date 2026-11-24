/**
 * Saves exported text as a file from the side panel (Task 13). Uses a Blob URL and a temporary
 * `<a download>` element, which needs no `downloads` permission. The Blob is UTF-8 JSON
 * (`Blob` encodes strings as UTF-8). The URL is revoked after the click has been handled.
 */
export interface DownloadEnvironment {
  readonly document: Document;
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
  readonly setTimeout: (callback: () => void, delayMs: number) => unknown;
}

export const DOWNLOAD_URL_LIFETIME_MS = 10_000;

/** Throws when the browser cannot create the file; the caller reports `download_failed`. */
export function downloadTextFile(text: string, fileName: string, mimeType: string, environment: DownloadEnvironment): void {
  const blob = new Blob([text], { type: `${mimeType};charset=utf-8` });
  const url = environment.createObjectURL(blob);
  try {
    const anchor = environment.document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noopener";
    anchor.hidden = true;
    environment.document.body.append(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
    }
  } catch (error: unknown) {
    environment.revokeObjectURL(url);
    throw error;
  }
  // Revoking at once can cancel the download in some browsers.
  environment.setTimeout(() => environment.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

export function browserDownloadEnvironment(): DownloadEnvironment {
  return {
    document: globalThis.document,
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  };
}
