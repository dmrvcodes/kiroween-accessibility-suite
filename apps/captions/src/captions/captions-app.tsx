/**
 * Captions side panel (C-1, C-6, C-11 subset for task 1).
 *
 * Screen-reader behavior
 * - Session status: polite `role="status"`.
 * - Failures: `role="alert"` container that is always in the DOM.
 * - Final captions: `role="log"` (polite) announces each newly finalized segment once.
 * - Provisional captions: outside any live region (`aria-live="off"`), so revisions are not announced.
 * Focus is never moved by updates. Start/Stop use `aria-disabled` instead of `disabled`
 * so a focused button keeps focus when the session state changes.
 */
import { useId, useRef, useState, type FormEvent, type ReactElement } from "react";
import type { SessionSnapshot } from "../protocol/runtime-messages";
import { canStart, statusText, stoppableSessionId, terminalNotice } from "./session-view";

export interface CaptionsAppProps {
  readonly snapshot: SessionSnapshot | null;
  readonly onStart: () => Promise<void>;
  readonly onStop: (sessionId: string) => void;
}

export function CaptionsApp({ snapshot, onStart, onStop }: CaptionsAppProps): ReactElement {
  const ids = useId();
  const consentRef = useRef<HTMLInputElement>(null);
  const [consented, setConsented] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const state = snapshot?.state ?? null;
  const startAllowed = state !== null && canStart(state);
  const stopSessionId = state === null ? null : stoppableSessionId(state);
  const notice =
    state?.phase === "stopped" || state?.phase === "failed"
      ? terminalNotice(state.reason)
      : null;
  const errorText = localError ?? (notice?.severity === "error" ? notice.text : null);
  const infoText = localError === null && notice?.severity === "info" ? notice.text : null;
  const finals = snapshot?.transcript.finals ?? [];
  const interim = snapshot?.transcript.interim ?? [];

  const handleStart = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!startAllowed) return;
    if (!consented) {
      setConsentError(true);
      consentRef.current?.focus(); // user-initiated: move focus to the field that needs action
      return;
    }
    setLocalError(null);
    onStart().catch((error: unknown) => {
      setLocalError(
        error instanceof Error ? error.message : "Captions could not start. Choose Start captions to try again.",
      );
    });
  };

  const handleStop = (): void => {
    if (stopSessionId !== null) onStop(stopSessionId);
  };

  const consentId = `${ids}-consent`;
  const consentErrorId = `${ids}-consent-error`;

  return (
    <main>
      <h1>Captions</h1>

      <section aria-labelledby={`${ids}-about`}>
        <h2 id={`${ids}-about`}>Before you start</h2>
        <div>
          <p>
            When you choose <strong>Start captions</strong>, Captions captures the audio of the tab you are viewing and
            sends it through the project gateway to the configured speech provider to create captions. You keep hearing
            the tab while it is captured. Audio is not saved.
          </p>
          <p>
            In this development build the gateway is a local test service on this computer (127.0.0.1). It does not
            transcribe speech; it returns sample captions.
          </p>
          <p>
            Capture continues until you choose <strong>Stop captions</strong> or close the tab. To caption a tab, click
            the Captions button in the browser toolbar while viewing that tab, then start here.
          </p>
        </div>
      </section>

      <section aria-labelledby={`${ids}-session`}>
        <h2 id={`${ids}-session`}>Session</h2>
        <p role="status" className="status">
          <strong>Status: </strong>
          {state === null ? "Connecting to Captions." : statusText(state)}
        </p>

        <form onSubmit={handleStart} noValidate>
          <div className="field">
            <input
              ref={consentRef}
              id={consentId}
              type="checkbox"
              checked={consented}
              aria-invalid={consentError && !consented}
              aria-describedby={consentError && !consented ? consentErrorId : undefined}
              onChange={(event) => {
                setConsented(event.currentTarget.checked);
                if (event.currentTarget.checked) setConsentError(false);
              }}
            />
            <label htmlFor={consentId}>I understand that this tab's audio will be sent to the caption gateway.</label>
          </div>
          {consentError && !consented ? (
            <p id={consentErrorId} className="field-error">
              Select the checkbox above to confirm, then choose Start captions.
            </p>
          ) : null}

          <div className="controls" role="group" aria-label="Capture controls">
            <button type="submit" aria-disabled={!startAllowed}>
              Start captions
            </button>
            <button type="button" aria-disabled={stopSessionId === null} onClick={handleStop}>
              Stop captions
            </button>
          </div>
        </form>

        <div role="alert" className={errorText === null ? "alert alert-empty" : "alert"}>
          {errorText === null ? null : <p>{errorText}</p>}
        </div>
        {infoText === null ? null : <p className="info">{infoText}</p>}
      </section>

      <section aria-labelledby={`${ids}-captions`}>
        <h2 id={`${ids}-captions`}>Captions</h2>

        <h3 id={`${ids}-final`}>Final captions</h3>
        {finals.length === 0 ? <p className="empty">No final captions yet.</p> : null}
        <div role="log" aria-labelledby={`${ids}-final`} aria-relevant="additions">
          <ol className="finals">
            {finals.map((segment) => (
              <li key={segment.segmentId}>{segment.text}</li>
            ))}
          </ol>
        </div>

        <h3 id={`${ids}-interim`}>Provisional caption</h3>
        <div aria-live="off" className="interim-region">
          {interim.length === 0 ? (
            <p className="empty">No provisional text.</p>
          ) : (
            interim.map((segment) => (
              <p key={segment.segmentId} className="interim">
                <span className="tag">Provisional: </span>
                {segment.text}
              </p>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
