/**
 * Session card (C-1, C-6, C-11): textual status for every lifecycle phase, the audio disclosure,
 * the consent checkbox, Start/Stop and failure or info notices.
 *
 * - Status: polite `role="status"`; failures: an always-mounted `role="alert"`.
 * - Start/Stop use `aria-disabled` instead of `disabled`, so a focused button keeps focus when
 *   the session state changes. Both stay in the DOM in the same order (Start, then Stop); only
 *   their styling changes with the state, so the available one is the dominant one: Start is the
 *   large primary action while stopped, Stop the large danger action while a session runs.
 * - Consent is panel-local and must be confirmed again each time the panel opens (decision for
 *   the Task 1 finding): capture and transmission start only after an explicit confirmation.
 */
import { buttonClassName, CheckboxField, ErrorMessage, StatusMessage } from "@accessibility/ui";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import type { SessionState } from "../session/session-state";
import { CAPTIONS_PUBLIC_DEMO } from "../config";
import { canStart, statusText, stoppableSessionId, terminalNotice } from "./session-view";

export interface SessionControlsProps {
  readonly state: SessionState | null;
  readonly accessReady: boolean;
  /** Incremented after a user-initiated access-code exchange succeeds. */
  readonly focusConsentRequest?: number;
  /** Called instead of starting when access is missing; the caller moves focus to the access field. */
  readonly onAccessMissing: () => void;
  readonly onStart: () => Promise<void>;
  readonly onStop: (sessionId: string) => void;
  /** The audio disclosure (C-1), shown above the consent checkbox while no session runs. */
  readonly disclosure?: ReactNode;
}

export function SessionControls({
  state,
  accessReady,
  focusConsentRequest = 0,
  onAccessMissing,
  onStart,
  onStop,
  disclosure = null,
}: SessionControlsProps): ReactElement {
  const ids = useId();
  const consentRef = useRef<HTMLInputElement>(null);
  const [consented, setConsented] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const startAllowed = state !== null && canStart(state);
  const stopSessionId = state === null ? null : stoppableSessionId(state);
  const notice = state?.phase === "stopped" || state?.phase === "failed" ? terminalNotice(state.reason, CAPTIONS_PUBLIC_DEMO) : null;
  const errorText = localError ?? (notice?.severity === "error" ? notice.text : null);
  const infoText = localError === null && notice?.severity === "info" ? notice.text : null;
  // While a session can be stopped, Stop is the dominant action; otherwise Start is.
  const stopDominant = stopSessionId !== null;

  useEffect(() => {
    if (focusConsentRequest > 0) consentRef.current?.focus({ preventScroll: true });
  }, [focusConsentRequest]);

  const handleStart = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!startAllowed) return;
    if (!accessReady) {
      onAccessMissing();
      return;
    }
    if (!consented) {
      setConsentError(true);
      consentRef.current?.focus(); // user-initiated: move focus to the field that needs action
      return;
    }
    setLocalError(null);
    onStart().catch((error: unknown) => {
      setLocalError(error instanceof Error ? error.message : "Captions could not start. Choose Start captions to try again.");
    });
  };

  return (
    <section aria-labelledby={`${ids}-session`} className="a11y-card session-card" data-active={stopDominant ? "true" : "false"}>
      <h2 id={`${ids}-session`} className="card-eyebrow">
        Session
      </h2>
      <StatusMessage className="session-status">
        <strong>Status: </strong>
        {state === null ? "Connecting to Captions." : statusText(state)}
      </StatusMessage>
      {/* The disclosure explains what Start does; while a session runs it gives way to the
          captions below (it has no controls, so hiding it never moves focus). */}
      {stopDominant ? null : disclosure}
      <form onSubmit={handleStart} noValidate className="session-form">
        {stopDominant ? null : <CheckboxField
          ref={consentRef}
          id={`${ids}-consent`}
          className="consent"
          label="I understand that this tab's audio will be sent to the caption service."
          checked={consented}
          error={consentError && !consented ? "Select the checkbox above to confirm, then choose Start captions." : null}
          onChange={(event) => {
            setConsented(event.currentTarget.checked);
            if (event.currentTarget.checked) setConsentError(false);
          }}
        />}
        <div className="controls session-actions" role="group" aria-label="Capture controls">
          <button
            type="submit"
            aria-label="Start captions"
            aria-disabled={!startAllowed}
            className={buttonClassName(stopDominant ? "secondary" : "primary", { size: stopDominant ? "md" : "lg", className: "session-start" })}
          >
            <PlayIcon />
            {stopDominant ? "Start" : "Start captions"}
          </button>
          <button
            type="button"
            aria-disabled={stopSessionId === null}
            className={buttonClassName(stopDominant ? "danger" : "secondary", { size: stopDominant ? "lg" : "md", className: "session-stop" })}
            onClick={() => {
              if (stopSessionId !== null) onStop(stopSessionId);
            }}
          >
            <StopIcon />
            Stop captions
          </button>
        </div>
      </form>
      <ErrorMessage message={errorText} />
      {infoText === null ? null : <p className="info">{infoText}</p>}
    </section>
  );
}

function PlayIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M4.5 2.8v10.4L13 8z" fill="currentColor" />
    </svg>
  );
}

function StopIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor" />
    </svg>
  );
}
