/**
 * The portable resume target of an imported transcript (R-8, SF-10). Reader offers it as an
 * explicit action and does not move the reading position or focus on load: opening a document
 * focuses its heading as usual, and Play starts where the user chose. Activating the action moves
 * the reading position and focus to the block, announces it with its source time range, and a
 * following Play reads from that block.
 */
import type { ReactElement } from "react";
import type { AccessibleDocument, DocumentBlock } from "@accessibility/core";
import { buttonClassName } from "@accessibility/ui";
import { formatMediaTime } from "./block-dom";
import { sourceTime, sourceTimeText } from "./source-time";

const EXCERPT_LENGTH = 60;
const DESCRIPTION_ID = "reader-resume-description";

function excerpt(block: DocumentBlock): string {
  const text = block.text.replace(/\s+/gu, " ").trim();
  return text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…` : text;
}

/** Name of the action, for example "Continue from 0:12: Light energy becomes…". */
export function resumeActionName(document: AccessibleDocument, block: DocumentBlock): string {
  const time = sourceTime(block);
  const where = time === null ? `block ${document.blocks.indexOf(block) + 1}` : formatMediaTime(time.startSeconds);
  return `Continue from ${where}: ${excerpt(block)}`;
}

/** Where the resume point is, for the description and announcements. */
export function resumeLocationText(document: AccessibleDocument, block: DocumentBlock): string {
  const time = sourceTime(block);
  const position = `Block ${document.blocks.indexOf(block) + 1} of ${document.blocks.length}`;
  return time === null ? `${position}.` : `${position}, ${sourceTimeText(time)}.`;
}

export interface ResumePointProps {
  readonly document: AccessibleDocument;
  readonly block: DocumentBlock;
  readonly onContinue: (blockId: string) => void;
}

export function ResumePoint({ document: doc, block, onContinue }: ResumePointProps): ReactElement {
  return (
    <section className="a11y-card a11y-card--raised reader-resume" aria-labelledby="reader-resume-heading">
      <h2 id="reader-resume-heading" className="reader-eyebrow">
        Resume point
      </h2>
      <p id={DESCRIPTION_ID}>The transcript marks where to continue reading. {resumeLocationText(doc, block)}</p>
      <button type="button" className={buttonClassName("primary", { size: "lg", className: "reader-resume__action" })} aria-describedby={DESCRIPTION_ID} onClick={() => onContinue(block.id)}>
        {resumeActionName(doc, block)}
      </button>
    </section>
  );
}
