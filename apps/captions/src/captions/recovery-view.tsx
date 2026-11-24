/**
 * Missed-moment recovery view (C-13, C-11).
 *
 * - Shows the frozen 45-second window taken at activation (`RecoverySnapshot`): finalized
 *   captions and gaps only, each with its capture time range. It never re-renders new entries,
 *   so its content does not change, scroll or take focus while live captions continue.
 * - A polite status reports how many newer finalized caption blocks are available, at most once
 *   per `NEWER_COUNT_ANNOUNCEMENT_INTERVAL_MS` (the latest count is shown when the interval ends).
 * - Captions are native radio buttons; the choice is the "selected finalized segment" that export
 *   (Task 13) uses as the resume target. Gaps are not selectable.
 * - "Return to live captions" is the only action that leaves the view.
 */
import { StatusMessage } from "@accessibility/ui";
import { useId, type ReactElement, type Ref } from "react";
import { formatCaptureTime, type TimeRange } from "../transcript/transcript-reducer";
import { newerCaptionsText, type RecoverySnapshot } from "./recovery-window";
import { useThrottledAnnouncement } from "./use-throttled-announcement";

export const NEWER_COUNT_ANNOUNCEMENT_INTERVAL_MS = 5_000;

export interface RecoverySelection {
  readonly sessionId: string | null;
  readonly entryId: string;
  readonly segmentId: string;
  readonly range: TimeRange;
}

export interface RecoveryViewProps {
  readonly recovery: RecoverySnapshot;
  readonly newerCount: number;
  readonly selectedEntryId: string | null;
  readonly onSelect: (selection: RecoverySelection) => void;
  readonly onReturn: () => void;
  readonly headingRef: Ref<HTMLHeadingElement>;
}

/** Visible and spoken forms of a capture range: "0:12–0:19" and "0:12 to 0:19". */
export function rangeLabels(range: TimeRange): { readonly visible: string; readonly spoken: string } {
  const start = formatCaptureTime(Math.floor(range.startSeconds));
  const end = formatCaptureTime(Math.ceil(range.endSeconds));
  return { visible: `${start}–${end}`, spoken: `${start} to ${end}` };
}

export function RecoveryView({ recovery, newerCount, selectedEntryId, onSelect, onReturn, headingRef }: RecoveryViewProps): ReactElement {
  const ids = useId();
  const span = rangeLabels({ startSeconds: recovery.startSeconds, endSeconds: recovery.boundarySeconds });
  const countText = useThrottledAnnouncement(newerCaptionsText(newerCount), NEWER_COUNT_ANNOUNCEMENT_INTERVAL_MS);
  return (
    <section aria-labelledby={`${ids}-heading`} className="recovery">
      <h3 id={`${ids}-heading`} ref={headingRef} tabIndex={-1}>
        Missed moment: <RangeLabel visible={span.visible} spoken={span.spoken} />
      </h3>
      <p>
        Finalized captions and gaps from the 45 seconds before you chose Recover missed moment. This list stays as it
        was when you opened it. Live captions continue in Current caption above.
      </p>
      <StatusMessage>{countText}</StatusMessage>
      <button type="button" onClick={onReturn}>
        Return to live captions
      </button>
      <div className="caption-surface">
        <fieldset>
          <legend>Captions in this window. Choose one to continue from it later.</legend>
          <ol className="finals recovery-list">
            {recovery.entries.map((entry) => {
              const labels = rangeLabels(entry.range);
              if (entry.kind === "gap") {
                return (
                  <li key={entry.id} className="gap">
                    <RangeLabel visible={labels.visible} spoken={labels.spoken} /> <strong>Gap: </strong>
                    {entry.text}.
                  </li>
                );
              }
              const inputId = `${ids}-${entry.id}`;
              return (
                <li key={entry.id}>
                  <input
                    type="radio"
                    id={inputId}
                    name={`${ids}-selection`}
                    value={entry.id}
                    checked={selectedEntryId === entry.id}
                    onChange={() =>
                      onSelect({ sessionId: recovery.sessionId, entryId: entry.id, segmentId: entry.segmentId, range: entry.range })
                    }
                  />
                  <label htmlFor={inputId}>
                    <RangeLabel visible={labels.visible} spoken={labels.spoken} /> {entry.text}
                  </label>
                </li>
              );
            })}
          </ol>
        </fieldset>
      </div>
    </section>
  );
}

export function RangeLabel({ visible, spoken }: { readonly visible: string; readonly spoken: string }): ReactElement {
  return (
    <span className="range">
      <span aria-hidden="true">{visible}</span>
      <span className="visually-hidden">{spoken}</span>
    </span>
  );
}
