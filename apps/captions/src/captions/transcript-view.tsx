/**
 * Finalized captions and gaps in chronological reading order (C-5, C-6, C-7).
 *
 * `role="log"` (polite, additions only) announces each newly finalized caption or gap once.
 * A gap has a visible "Gap:" label and a solid rule, not colour alone.
 */
import { useId, type ReactElement } from "react";
import type { TranscriptEntry } from "../transcript/transcript-reducer";

export interface TranscriptViewProps {
  readonly entries: readonly TranscriptEntry[];
  readonly omittedEntryCount: number;
}

export function TranscriptView({ entries, omittedEntryCount }: TranscriptViewProps): ReactElement {
  const headingId = useId();
  return (
    <div className="caption-surface">
      <h3 id={headingId}>Final captions</h3>
      {entries.length === 0 ? <p className="empty">No final captions yet.</p> : null}
      {omittedEntryCount === 0 ? null : (
        <p className="info">
          {omittedEntryCount === 1
            ? "1 earlier entry is not shown here."
            : `${String(omittedEntryCount)} earlier entries are not shown here.`}
        </p>
      )}
      <div role="log" aria-labelledby={headingId} aria-relevant="additions">
        <ol className="finals">
          {entries.map((entry) =>
            entry.kind === "caption" ? (
              <li key={entry.id}>{entry.text}</li>
            ) : (
              <li key={entry.id} className="gap">
                <strong>Gap: </strong>
                {entry.text}.
              </li>
            ),
          )}
        </ol>
      </div>
    </div>
  );
}
