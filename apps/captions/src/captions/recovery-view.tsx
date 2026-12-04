/**
 * Missed-moment recovery view (C-13, C-11).
 *
 * - Shows the frozen 45-second window taken at activation (`RecoverySnapshot`): finalized
 *   captions and gaps only, each with its capture time range. It never re-renders new entries,
 *   so its content does not change, scroll or take focus while live captions continue.
 * - A polite status reports how many newer finalized caption blocks are available, at most once
 *   per `NEWER_COUNT_ANNOUNCEMENT_INTERVAL_MS` (the latest count is shown when the interval ends).
 * - Captions are native radio buttons; the choice is the "selected finalized segment" that
 *   "Export selected moment to Reader" (Task 13, after the list) uses as the bundle's resume
 *   target. Gaps are not selectable.
 * - "Return to live captions" is the only action that leaves the view.
 * - Source navigation (Task 12, C-13): when the session follows the demo video, one action moves
 *   the video to the first caption in the window with a confirmed media time. With no such
 *   caption it is disabled and explains why. It does not leave the view or move focus.
 */
import { buttonClassName, StatusMessage } from "@accessibility/ui";
import type { DocumentBlock } from "@accessibility/core";
import { useId, type ReactElement, type ReactNode, type Ref } from "react";
import { formatCaptureTime, type TimeRange } from "../transcript/transcript-reducer";
import { newerCaptionsText, type RecoverySnapshot } from "./recovery-window";
import { mediaTimeText, SourceNavigationButton, sourceNavigationState, type SourceNavigationState } from "./source-navigation";
import type { TranscriptNavigation } from "./transcript-view";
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
  /** Null when the session has no supported media; no navigation control is shown then. */
  readonly navigation?: TranscriptNavigation | null;
  /** Result of the last navigation started from this view, for the polite status. */
  readonly navigationStatus?: string;
  /** "Export selected moment to Reader" (Task 13), rendered after the caption choices. */
  readonly exportAction?: ReactNode;
}

/** The first caption of the window with a confirmed media time, and its control state. */
export function firstMappedNavigation(
  recovery: RecoverySnapshot,
  navigation: TranscriptNavigation,
): { readonly blockId: string | null; readonly state: SourceNavigationState } {
  for (const entry of recovery.entries) {
    if (entry.kind === "caption" && entry.media?.status === "mapped") {
      return { blockId: entry.id, state: sourceNavigationState(entry.media, navigation.availability) };
    }
  }
  const unavailable = sourceNavigationState(undefined, navigation.availability);
  return {
    blockId: null,
    state:
      navigation.availability === "available"
        ? { enabled: false, label: "Go to video time", explanation: "None of the captions in this window has a confirmed video time." }
        : unavailable,
  };
}

/** Visible and spoken forms of a capture range: "0:12–0:19" and "0:12 to 0:19". */
export function rangeLabels(range: TimeRange): { readonly visible: string; readonly spoken: string } {
  const start = formatCaptureTime(Math.floor(range.startSeconds));
  const end = formatCaptureTime(Math.ceil(range.endSeconds));
  return { visible: `${start}–${end}`, spoken: `${start} to ${end}` };
}

export function RecoveryView({
  recovery,
  newerCount,
  selectedEntryId,
  onSelect,
  onReturn,
  headingRef,
  navigation = null,
  navigationStatus = "",
  exportAction = null,
}: RecoveryViewProps): ReactElement {
  const ids = useId();
  const span = rangeLabels({ startSeconds: recovery.startSeconds, endSeconds: recovery.boundarySeconds });
  const countText = useThrottledAnnouncement(newerCaptionsText(newerCount), NEWER_COUNT_ANNOUNCEMENT_INTERVAL_MS);
  // Keep the visual counter's length fixed so new finals cannot reflow the frozen recovery list.
  const visibleNewerCount = newerCount > 99 ? "99+" : String(newerCount);
  return (
    <section aria-labelledby={`${ids}-heading`} className="recovery review-card">
      <div className="review-card__header">
        <h3 id={`${ids}-heading`} ref={headingRef} tabIndex={-1} className="a11y-focus-target">
          Missed moment: <RangeLabel visible={span.visible} spoken={span.spoken} />
        </h3>
        <p className="a11y-badge a11y-badge--info review-card__badge">
          <ReviewIcon />
          Review mode
        </p>
      </div>
      <p className="review-card__lede">
        Finalized captions and gaps from the 45 seconds before you chose Recover missed moment. This list stays as it
        was when you opened it. Live captions continue in Current caption above.
      </p>
      <div className="review-card__bar">
        <StatusMessage className="recovery-count">
          <span aria-hidden="true" className="recovery-count__visible">
            Newer captions: <span className="recovery-count__value">{visibleNewerCount}</span>
          </span>
          <span className="visually-hidden">{countText}</span>
        </StatusMessage>
        <button type="button" className={buttonClassName("primary", { className: "review-card__return" })} onClick={onReturn}>
          Return to live captions
        </button>
      </div>
      {navigation === null ? null : (
        <RecoveryNavigation recovery={recovery} navigation={navigation} id={`${ids}-source`} status={navigationStatus} />
      )}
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
      {exportAction}
    </section>
  );
}

function RecoveryNavigation({
  recovery,
  navigation,
  id,
  status,
}: {
  readonly recovery: RecoverySnapshot;
  readonly navigation: TranscriptNavigation;
  readonly id: string;
  readonly status: string;
}): ReactElement {
  const first = firstMappedNavigation(recovery, navigation);
  const blockId = first.blockId;
  return (
    <div className="controls">
      <SourceNavigationButton
        id={id}
        state={first.state}
        enabledLabel={first.state.enabled ? `Go to first mapped caption at ${mediaTimeText(first.state.mediaSeconds)} in video` : undefined}
        onNavigate={() => {
          if (blockId !== null) navigation.onNavigate(blockId);
        }}
      />
      <StatusMessage>{status}</StatusMessage>
    </div>
  );
}

/** Capture range, or for a media-sourced block its video range ("Video 0:12–0:19"). */
export function blockRange(block: DocumentBlock): { readonly visible: string; readonly spoken: string } | null {
  const { startSeconds, endSeconds, sourceType } = block.source;
  if (startSeconds === undefined || endSeconds === undefined) return null;
  const labels = rangeLabels({ startSeconds, endSeconds });
  return sourceType === "media" ? { visible: `Video ${labels.visible}`, spoken: `video ${labels.spoken}` } : labels;
}

function ReviewIcon(): ReactElement {
  return (
    <svg className="a11y-badge__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M2.6 8a5.4 5.4 0 1 0 1.6-3.8M2.6 2.4v3.2h3.2M8 5.2V8l2 1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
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
