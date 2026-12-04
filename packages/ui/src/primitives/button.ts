/**
 * Class names for the shared button styles in primitives.css. Use them on native `<button>`
 * elements; keep `aria-disabled` (not `disabled`) when a button must stay focusable while it is
 * unavailable, and link its visible reason with `aria-describedby`.
 *
 * - `primary`: the one main action of a view (filled accent).
 * - `secondary`: ordinary actions (surface fill, visible border).
 * - `quiet`: frequent low-emphasis actions (accent text, visible border, no fill).
 * - `danger`: an action that ends something, such as stopping capture (filled danger colour).
 */
import { joinClasses } from "./messages";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonClassOptions {
  readonly size?: ButtonSize;
  /** Full width of the container. */
  readonly block?: boolean;
  readonly className?: string;
}

export function buttonClassName(variant: ButtonVariant = "secondary", options: ButtonClassOptions = {}): string {
  const { size = "md", block = false, className } = options;
  return joinClasses(
    "a11y-button",
    `a11y-button--${variant}`,
    size === "md" ? undefined : `a11y-button--${size}`,
    block ? "a11y-button--block" : undefined,
    className,
  );
}
