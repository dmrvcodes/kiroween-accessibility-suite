/**
 * Captions transcript import (R-8, R-9). A visible native button opens the browser's file picker
 * through a native `<input type="file">` limited to JSON. When the file's document is already
 * saved, an inline confirmation asks to replace the saved copy; focus moves to its safe choice
 * (Cancel), like the delete confirmation in the saved-documents list.
 */
import { useEffect, useRef, type ReactElement, type Ref } from "react";
import { buttonClassName } from "@accessibility/ui";
import { MAX_IMPORT_FILE_BYTES } from "../import/bundle-file";

export const IMPORT_BUTTON_NAME = "Import Captions transcript";
export const IMPORT_HINT = `Copy in Captions and paste here, or import an exported JSON file (up to ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB).`;
const HINT_ID = "reader-import-hint";
const QUESTION_ID = "reader-import-question";

export interface ImportControlProps {
  /** A file is being read or imported. */
  readonly busy: boolean;
  /** Title of the saved document the chosen file would replace, while asking. */
  readonly replaceTitle: string | null;
  readonly onFile: (file: File) => void;
  readonly onPaste?: () => void;
  readonly onReplace: () => void;
  readonly onCancel: () => void;
  readonly triggerRef: Ref<HTMLButtonElement>;
}

export function ImportControl({ busy, replaceTitle, onFile, onPaste, onReplace, onCancel, triggerRef }: ImportControlProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const asking = replaceTitle !== null;
  useEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);

  return (
    <div className="reader-import">
      <button
        type="button"
        className={buttonClassName("secondary", { size: "sm" })}
        ref={triggerRef}
        aria-describedby={HINT_ID}
        aria-disabled={busy || asking ? "true" : undefined}
        onClick={() => {
          if (!busy && !asking) input.current?.click();
        }}
      >
        {IMPORT_BUTTON_NAME}
      </button>
      {onPaste === undefined ? null : <button type="button" className={buttonClassName("primary", { size: "sm" })} aria-disabled={busy || asking ? "true" : undefined} onClick={() => { if (!busy && !asking) onPaste(); }}>Paste Captions transcript</button>}
      <p id={HINT_ID} className="reader-import__hint">
        {IMPORT_HINT}
      </p>
      {/* Opened only by the button above, so it is not a second tab stop. */}
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        tabIndex={-1}
        aria-label={IMPORT_BUTTON_NAME}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          // Clear the choice so choosing the same file again fires another change.
          event.currentTarget.value = "";
          if (file !== undefined) onFile(file);
        }}
      />
      {asking ? (
        <div role="group" aria-labelledby={QUESTION_ID} className="a11y-callout reader-confirm">
          <p id={QUESTION_ID} className="reader-library__question">
            “{replaceTitle}” is already saved in Reader. Replace the saved copy with this transcript? Bookmarks on parts that are not in the
            transcript will be removed.
          </p>
          <div className="a11y-toolbar">
            <button type="button" className={buttonClassName("danger", { size: "sm" })} disabled={busy} onClick={onReplace}>
              Replace saved copy
            </button>
            <button type="button" className={buttonClassName("secondary", { size: "sm" })} ref={cancel} disabled={busy} onClick={onCancel}>
              Cancel import
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
