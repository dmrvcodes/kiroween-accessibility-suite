/**
 * Previous/next block controls (R-4, R-9). Focus stays on the button; the page moves the active
 * block and announces it. At either end the button stays focusable with `aria-disabled="true"`
 * (a native `disabled` button would drop focus) and is described by the position text.
 */
import type { ReactElement } from "react";
import { buttonClassName } from "@accessibility/ui";
import { activeBlockIndex, canStep, type ReadingPosition, type StepDirection } from "./reading-position";

export const FIRST_BLOCK_MESSAGE = "This is the first block.";
export const LAST_BLOCK_MESSAGE = "This is the last block.";

export function positionDescription(position: ReadingPosition): string {
  const index = activeBlockIndex(position);
  const total = position.blockIds.length;
  if (index === null) return "No current block yet. Next block starts at the beginning.";
  const ends = [index === 0 ? FIRST_BLOCK_MESSAGE : null, index === total - 1 ? LAST_BLOCK_MESSAGE : null].filter((text) => text !== null);
  return [`Block ${index + 1} of ${total}.`, ...ends].join(" ");
}

export interface BlockNavigationProps {
  readonly position: ReadingPosition;
  readonly onStep: (direction: StepDirection) => void;
  /** Called when the user activates an unavailable direction, with the reason. */
  readonly onUnavailable: (message: string) => void;
}

const DESCRIPTION_ID = "reader-block-position";

export function BlockNavigation({ position, onStep, onUnavailable }: BlockNavigationProps): ReactElement {
  const button = (direction: StepDirection, label: string): ReactElement => {
    const available = canStep(position, direction);
    return (
      <button
        type="button"
        className={buttonClassName("secondary", { size: "sm" })}
        aria-disabled={available ? undefined : "true"}
        aria-describedby={available ? undefined : DESCRIPTION_ID}
        onClick={() => {
          if (available) onStep(direction);
          else onUnavailable(direction === "previous" ? (activeBlockIndex(position) === null ? "No current block yet." : FIRST_BLOCK_MESSAGE) : LAST_BLOCK_MESSAGE);
        }}
      >
        {label}
      </button>
    );
  };
  return (
    <nav className="reader-block-nav" aria-label="Block navigation">
      <div className="reader-block-nav__buttons">
        {button("previous", "Previous block")}
        {button("next", "Next block")}
      </div>
      <p id={DESCRIPTION_ID} className="reader-block-nav__position">
        {positionDescription(position)}
      </p>
    </nav>
  );
}
