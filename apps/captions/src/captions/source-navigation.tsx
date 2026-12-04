/**
 * Source navigation controls (C-9, C-11, C-13): "Go to 0:12 in video" for a finalized caption
 * with a confirmed media time, or a disabled control with a visible explanation.
 *
 * - A native button. Activation sends one navigation request; focus stays on the button and the
 *   result is reported in a polite status by the section that owns the request.
 * - When navigation is not possible the button stays focusable with `aria-disabled="true"` and is
 *   linked to its explanation with `aria-describedby`, so keyboard and screen-reader users learn
 *   why. Activating it does nothing.
 * - Media time is shown as `m:ss` (floored) and spoken in the same words.
 */
import { buttonClassName } from "@accessibility/ui";
import type { ReactElement } from "react";
import type { MediaStatus } from "../media/media-session";
import type { MediaMapping, UnmappedReason } from "../media/time-mapping";
import type { NavigationFailure, NavigationOutcome } from "../protocol/runtime-messages";
import { formatCaptureTime } from "../transcript/transcript-reducer";

/** Whether the live session can navigate at all, independent of one caption's mapping. */
export type NavigationAvailability = "available" | "not_live" | "unavailable" | "detached";

export type SourceNavigationState =
  | { readonly enabled: true; readonly label: string; readonly mediaSeconds: number }
  | { readonly enabled: false; readonly label: string; readonly explanation: string };

const DISABLED_LABEL = "Go to video time";

const UNMAPPED_TEXT: Readonly<Record<UnmappedReason, string>> = {
  no_media: "No video time: Captions was not following a video during this caption.",
  paused: "No video time: the video was paused, loading or stopped during this caption.",
  spans_epochs: "No video time: the video was paused, moved or changed speed during this caption.",
  before_capture: "No video time: this caption started before Captions began following the video.",
  ambiguous: "No video time: the video timing during this caption is uncertain.",
};

const AVAILABILITY_TEXT: Readonly<Record<Exclude<NavigationAvailability, "available">, string>> = {
  not_live: "Video navigation works only while Captions is capturing the demo page.",
  unavailable: "Video navigation is off: Captions did not find exactly one demo video on this page.",
  detached: "Video navigation is off: the demo video page was closed or changed.",
};

const FAILURE_TEXT: Readonly<Record<NavigationFailure, string>> = {
  not_observing: "The video was not moved because Captions is not following the demo video right now.",
  unknown_block: "The video was not moved because that caption is not part of the current session.",
  unmapped: "The video was not moved because that caption has no confirmed video time.",
  not_seekable: "The video is not ready to move yet. Wait for it to load, then try again.",
  no_media_element: "The video was not moved because the demo video is no longer on the page.",
  no_response: "The demo page did not answer, so the video may not have moved.",
};

export function navigationAvailability(live: boolean, status: MediaStatus): NavigationAvailability {
  if (status === "unavailable") return "unavailable";
  if (status === "detached") return "detached";
  return live && status === "observing" ? "available" : "not_live";
}

export function mediaTimeText(mediaSeconds: number): string {
  return formatCaptureTime(Math.floor(mediaSeconds));
}

export function sourceNavigationState(
  mapping: MediaMapping | undefined,
  availability: NavigationAvailability,
): SourceNavigationState {
  if (availability !== "available") {
    return { enabled: false, label: DISABLED_LABEL, explanation: AVAILABILITY_TEXT[availability] };
  }
  if (mapping === undefined) return { enabled: false, label: DISABLED_LABEL, explanation: UNMAPPED_TEXT.no_media };
  if (mapping.status === "unmapped") {
    return { enabled: false, label: DISABLED_LABEL, explanation: UNMAPPED_TEXT[mapping.reason] };
  }
  return { enabled: true, label: `Go to ${mediaTimeText(mapping.startSeconds)} in video`, mediaSeconds: mapping.startSeconds };
}

export function navigationOutcomeText(outcome: NavigationOutcome): string {
  return outcome.kind === "moved" ? `Moved the video to ${mediaTimeText(outcome.mediaSeconds)}.` : FAILURE_TEXT[outcome.reason];
}

export interface SourceNavigationButtonProps {
  readonly state: SourceNavigationState;
  /** Unique within the page; used for the explanation element. */
  readonly id: string;
  readonly onNavigate: () => void;
  /** Overrides the enabled label, e.g. for the recovery window's first mapped caption. */
  readonly enabledLabel?: string | undefined;
}

export function SourceNavigationButton({ state, id, onNavigate, enabledLabel }: SourceNavigationButtonProps): ReactElement {
  const explanationId = `${id}-why`;
  return (
    <span className="source-navigation">
      <button
        type="button"
        className={buttonClassName("quiet", { size: "sm" })}
        aria-disabled={!state.enabled}
        aria-describedby={state.enabled ? undefined : explanationId}
        onClick={() => {
          if (state.enabled) onNavigate();
        }}
      >
        {state.enabled ? (enabledLabel ?? state.label) : state.label}
      </button>
      {state.enabled ? null : (
        <span id={explanationId} className="hint">
          {state.explanation}
        </span>
      )}
    </span>
  );
}
