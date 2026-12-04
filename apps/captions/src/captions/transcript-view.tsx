/**
 * Finalized captions and gaps in chronological reading order (C-5, C-6, C-7).
 *
 * `role="log"` (polite, additions only) announces each newly finalized caption or gap once.
 * A gap has a visible "Gap:" label and a solid rule, not colour alone.
 *
 * Source navigation (Task 12, C-9): when the session follows the demo video, each caption has a
 * "Go to m:ss in video" button, or a disabled one with its explanation. Without supported media
 * (`navigation` is null) no navigation control is shown.
 */
import { useId, type ReactElement } from "react";
import type { TranscriptEntry } from "../transcript/transcript-reducer";
import { SourceNavigationButton, sourceNavigationState, type NavigationAvailability } from "./source-navigation";

export interface TranscriptNavigation {
  readonly availability: NavigationAvailability;
  readonly onNavigate: (blockId: string) => void;
}

export interface TranscriptViewProps {
  readonly entries: readonly TranscriptEntry[];
  readonly omittedEntryCount: number;
  readonly navigation?: TranscriptNavigation | null;
}

export function TranscriptView({ entries, omittedEntryCount, navigation = null }: TranscriptViewProps): ReactElement {
  const headingId = useId();
  return (
    <div className="caption-surface caption-log">
      <h3 id={headingId} className="caption-log__label">
        Final captions
      </h3>
      {entries.length === 0 ? <p className="empty">No final captions yet. Each finished caption is kept here, in order.</p> : null}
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
              <li key={entry.id}>
                {entry.text}
                {navigation === null ? null : (
                  <>
                    {" "}
                    <SourceNavigationButton
                      id={`${headingId}-${entry.id}`}
                      state={sourceNavigationState(entry.media, navigation.availability)}
                      onNavigate={() => navigation.onNavigate(entry.id)}
                    />
                  </>
                )}
              </li>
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
