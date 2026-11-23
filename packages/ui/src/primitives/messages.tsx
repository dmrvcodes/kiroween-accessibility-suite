import type { ReactElement, ReactNode } from "react";

export interface StatusMessageProps {
  /** Current status. Empty content keeps the live region mounted so later text is announced. */
  readonly children?: ReactNode;
  readonly id?: string;
  readonly className?: string;
}

/**
 * Polite status announcement (`role="status"`). Always render it, and change only its content,
 * so screen readers announce updates without focus moving.
 */
export function StatusMessage({ children, id, className }: StatusMessageProps): ReactElement {
  return (
    <div role="status" aria-live="polite" aria-atomic="true" id={id} className={joinClasses("a11y-status", className)}>
      {children}
    </div>
  );
}

export interface ErrorMessageProps {
  /** Error text, or `null` when there is no error. The `role="alert"` container stays mounted either way. */
  readonly message: string | null;
  readonly id?: string;
  readonly className?: string;
}

/**
 * Assertive error announcement (`role="alert"`). The container is always in the DOM so that
 * inserting a message is announced; the visible box appears only while a message is present.
 */
export function ErrorMessage({ message, id, className }: ErrorMessageProps): ReactElement {
  return (
    <div role="alert" id={id} className={joinClasses("a11y-alert", className)}>
      {message === null ? null : <p className="a11y-alert__message">{message}</p>}
    </div>
  );
}

export function joinClasses(...names: readonly (string | undefined)[]): string {
  return names.filter((name) => name !== undefined && name !== "").join(" ");
}
