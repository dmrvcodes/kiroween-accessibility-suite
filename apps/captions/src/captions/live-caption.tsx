/**
 * Current provisional caption (C-4, C-6, C-11), shown on the large caption stage.
 *
 * - The visible text sits outside any live region (`aria-live="off"`), so revisions are not
 *   announced by default and focus never moves.
 * - Provisional text is marked by a visible "Provisional:" label, italics and a dashed rule, not
 *   by colour alone.
 * - With no provisional text the stage says what to expect: before a session "Captions will
 *   appear here after you choose Start captions.", during one "Listening…".
 * - With `announce` on (the deliberate "Announce provisional captions" mode), a separate,
 *   visually hidden polite region receives the provisional text at most once per
 *   `PROVISIONAL_ANNOUNCEMENT_INTERVAL_MS`; pending text is dropped when a caption becomes final.
 */
import type { ReactElement } from "react";
import type { CaptionSegment } from "../transcript/transcript-reducer";
import { useThrottledAnnouncement } from "./use-throttled-announcement";

export const PROVISIONAL_ANNOUNCEMENT_INTERVAL_MS = 2_000;

export const CAPTION_STAGE_IDLE_TEXT = "Captions will appear here after you choose Start captions.";
export const CAPTION_STAGE_LISTENING_TEXT = "Listening…";

export interface LiveCaptionProps {
  readonly interim: readonly CaptionSegment[];
  /** Changes whenever a caption becomes final; drops pending provisional announcements. */
  readonly finalizedCount: number;
  readonly announce: boolean;
  /** True while a session is capturing (streaming or reconnecting). */
  readonly listening?: boolean;
}

export function LiveCaption({ interim, finalizedCount, announce, listening = false }: LiveCaptionProps): ReactElement {
  return (
    <div className="caption-surface caption-stage">
      <h3 className="caption-stage__label">Current caption</h3>
      <div aria-live="off" className="interim-region" role="region" aria-label="Current caption text" tabIndex={0}>
        {interim.length === 0 ? (
          <p className="empty caption-stage__empty">{listening ? CAPTION_STAGE_LISTENING_TEXT : CAPTION_STAGE_IDLE_TEXT}</p>
        ) : (
          interim.map((segment) => (
            <p key={segment.segmentId} className="interim">
              <span className="tag">Provisional: </span>
              {segment.text}
            </p>
          ))
        )}
      </div>
      {announce ? <ProvisionalAnnouncer interim={interim} finalizedCount={finalizedCount} /> : null}
    </div>
  );
}

function ProvisionalAnnouncer({ interim, finalizedCount }: Omit<LiveCaptionProps, "announce" | "listening">): ReactElement {
  const text = interim.map((segment) => segment.text).join(" ");
  const announced = useThrottledAnnouncement(text, PROVISIONAL_ANNOUNCEMENT_INTERVAL_MS, finalizedCount);
  return (
    <div className="visually-hidden" aria-live="polite" aria-atomic="true" data-testid="provisional-announcer">
      {announced === "" ? null : `Provisional: ${announced}`}
    </div>
  );
}
