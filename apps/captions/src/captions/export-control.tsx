/**
 * "Export to Reader" button with its own status and alert regions (Task 13; C-10, C-11, C-13).
 *
 * - A native button. When export is not possible it stays focusable with `aria-disabled` and is
 *   described by a visible reason; activating it then does nothing.
 * - Activation never moves focus. Progress and success are polite status text; a failure is
 *   announced through an always-mounted `role="alert"` next to the button.
 */
import { buttonClassName, ErrorMessage, StatusMessage, type ButtonVariant } from "@accessibility/ui";
import type { ReactElement } from "react";
import type { ExportNotice } from "./export-requests";

export interface ExportControlProps {
  readonly id: string;
  readonly label: string;
  /** Visible reason export is unavailable; `null` when it is available. */
  readonly disabledReason: string | null;
  readonly onExport: () => void;
  /** The latest export notice for this control's section, if any. */
  readonly notice: Pick<ExportNotice, "severity" | "text"> | null;
  /** Button emphasis; quiet by default. */
  readonly variant?: ButtonVariant;
  readonly onCopy?: () => void;
  readonly copyNotice?: string | null;
}

export function ExportControl({ id, label, disabledReason, onExport, notice, variant = "quiet", onCopy, copyNotice }: ExportControlProps): ReactElement {
  const disabled = disabledReason !== null;
  return (
    <div className="export">
      <div className="controls">
        <button
          type="button"
          className={buttonClassName(variant, { size: "sm" })}
          aria-disabled={disabled}
          aria-describedby={disabled ? `${id}-hint` : undefined}
          onClick={() => {
            if (!disabled) onExport();
          }}
        >
          {label}
        </button>
        {onCopy === undefined ? null : <button type="button" className={buttonClassName("primary", { size: "sm" })} onClick={onCopy}>Copy for Reader</button>}
      </div>
      {disabled ? (
        <p id={`${id}-hint`} className="hint">
          {disabledReason}
        </p>
      ) : null}
      <StatusMessage>{copyNotice ?? (notice?.severity === "info" ? notice.text : "")}</StatusMessage>
      <ErrorMessage message={notice?.severity === "error" ? notice.text : null} />
    </div>
  );
}
