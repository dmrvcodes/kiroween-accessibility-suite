/**
 * Captions side panel (C-1, C-6, C-7, C-8, C-11, C-13). Composes the disclosure, caption access,
 * session controls, live captions, missed-moment recovery, saved transcripts with search and
 * bookmarks, and caption display preferences.
 *
 * Layout (Task 15.d), top to bottom: a compact header (h1, decorative mark, phase badge in text),
 * caption access (non-judge builds), the Session card (status, the audio disclosure, consent,
 * Start/Stop), the Live captions card (Recover missed moment, the large current-caption stage,
 * then final captions followed by their export, or the recovery review), then Saved transcripts and Caption display as
 * native disclosures that start closed. DOM order is reading and tab order; nothing is
 * reordered with CSS.
 *
 * Focus decisions
 * - On open, focus goes to the `h1` (tabindex -1, no scroll), so a screen reader that enters the
 *   panel hears the application name and the next Tab reaches the first control. Nothing else
 *   moves focus unless the user acts. Script-focused headings use `.a11y-focus-target` (an accent
 *   underline instead of a box outline).
 * - Start without access or consent moves focus to the field that needs action.
 * - A successful Unlock captions moves focus to the consent checkbox. A failed one leaves focus
 *   and the typed access code where they are, so the user can retry at once. While a sleeping
 *   caption service starts (Task 15.c), the access status says so, Unlock stays `aria-disabled`
 *   and the code stays in the field.
 * - Recover missed moment moves focus to the recovery heading. Return to live captions closes
 *   the view and restores focus to the Recover missed moment button (its trigger).
 * - Caption updates and preference changes never move focus.
 * - Source navigation ("Go to m:ss in video", Task 12) never moves focus; its result is a polite
 *   status in the section where the user activated it.
 * - Export to Reader (Task 13) never moves focus: "Export transcript to Reader" (live session),
 *   "Export selected moment to Reader" (recovery view, with the selected caption as the resume
 *   target) and "Export to Reader" (opened saved transcript). Success is polite status text and
 *   a failure an alert, both next to the button that was used.
 *
 * Screen-reader behaviour
 * - Status and the newer-caption count are polite `role="status"` regions; failures use an
 *   always-mounted `role="alert"`.
 * - Final captions and gaps are announced once through `role="log"`. Provisional text is not
 *   announced unless the user turns on "Announce provisional captions".
 */
import { buttonClassName, StatusMessage, TextField } from "@accessibility/ui";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactElement } from "react";
import type { AccessView } from "../access/access-state";
import { reportError } from "../diagnostics";
import type { SessionSnapshot } from "../protocol/runtime-messages";
import { accessFieldError, accessStatusText, hasAccess } from "./access-view";
import { CaptionPreferencesPanel } from "./caption-preferences";
import { LiveCaption } from "./live-caption";
import { captionSurfaceStyle, DEFAULT_CAPTION_PREFERENCES, type CaptionPreferences } from "./preferences-model";
import type { CaptionPreferencesStore } from "./preferences-store";
import { CaptionsMark, PhaseIcon } from "./panel-icons";
import { RecoveryView, type RecoverySelection } from "./recovery-view";
import { phaseBadge, stoppableSessionId } from "./session-view";
import { countNewerCaptions, openRecovery, type RecoverySnapshot } from "./recovery-window";
import { SessionControls } from "./session-controls";
import { TranscriptView } from "./transcript-view";
import type { ArchiveView } from "../transcript/archive-view";
import type { ArchiveClientState } from "./archive-requests";
import { TranscriptLibrary } from "./transcript-library";
import { navigationAvailability } from "./source-navigation";
import { CAPTIONS_PUBLIC_DEMO, CAPTIONS_SPEECH_PROVIDER } from "../config";
import type { TranscriptNavigation } from "./transcript-view";
import { transcriptDocumentId } from "../transcript/transcript-reducer";
import { ExportControl } from "./export-control";
import type { ExportNotice, ExportOrigin } from "./export-requests";

/** Where a source navigation request was made; its result is shown there. */
export type NavigationOrigin = "live" | "recovery" | "library";

export interface NavigationNotice {
  readonly origin: NavigationOrigin;
  readonly text: string;
}

export interface CaptionsAppProps {
  readonly snapshot: SessionSnapshot | null;
  readonly access: AccessView | null;
  readonly preferencesStore: CaptionPreferencesStore;
  readonly onSubmitAccessCode: (accessCode: string) => void;
  readonly onStart: () => Promise<void>;
  readonly onStop: (sessionId: string) => void;
  /** The finalized segment chosen in the recovery view (export resume target, Task 13); `null` when none. */
  readonly onRecoverySelectionChange?: (selection: RecoverySelection | null) => void;
  /** System `prefers-reduced-motion`; read from `matchMedia` when omitted. */
  readonly systemReducedMotion?: boolean;
  /** Saved transcripts from the service worker (Task 11); `null` until the first archive snapshot. */
  readonly archive?: ArchiveView | null;
  /** The opened saved transcript and the last archive notice. */
  readonly library?: Pick<ArchiveClientState, "openDocumentId" | "opened" | "notice">;
  readonly onOpenTranscript?: (documentId: string) => void;
  readonly onCloseTranscript?: () => void;
  readonly onAddBookmark?: (documentId: string, blockId: string, label: string | undefined) => void;
  readonly onRemoveBookmark?: (documentId: string, bookmarkId: string) => void;
  /** Moves the demo video to a finalized caption's media time (Task 12). */
  readonly onNavigateToSource?: (sessionId: string, blockId: string, origin: NavigationOrigin) => void;
  /** Result of the latest source navigation request. */
  readonly navigationNotice?: NavigationNotice | null;
  /** Exports a transcript to a Reader file (Task 13). No export controls when omitted. */
  readonly onExport?: (request: ExportRequest) => void;
  /** The latest export notice; shown in the section named by its origin. */
  readonly exportNotice?: ExportNotice | null;
  readonly copyableExport?: ExportRequest | null;
  readonly copyNotice?: string | null;
  readonly onCopy?: () => void;
}

export interface ExportRequest {
  readonly origin: ExportOrigin;
  readonly documentId: string;
  /** The selected recovery caption's block ID (export from the recovery view only). */
  readonly resumeBlockId?: string;
}

const NO_LIBRARY: Pick<ArchiveClientState, "openDocumentId" | "opened" | "notice"> = {
  openDocumentId: null,
  opened: null,
  notice: null,
};
const ignore = (): void => undefined;

const formatTime = (epochMs: number): string =>
  new Date(epochMs).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

const PREFERENCES_LOAD_ERROR = "Saved caption display settings could not be read, so the defaults are shown.";
const PREFERENCES_REPAIRED = "Some saved caption display settings were not valid and were reset to their defaults.";
const PREFERENCES_SAVE_ERROR = "Caption display settings could not be saved. They apply until you close the panel.";

export function CaptionsApp({
  snapshot,
  access,
  preferencesStore,
  onSubmitAccessCode,
  onStart,
  onStop,
  onRecoverySelectionChange,
  systemReducedMotion,
  archive = null,
  library = NO_LIBRARY,
  onOpenTranscript = ignore,
  onCloseTranscript = ignore,
  onAddBookmark = ignore,
  onRemoveBookmark = ignore,
  onNavigateToSource = ignore,
  navigationNotice = null,
  onExport,
  exportNotice = null,
  copyableExport = null,
  copyNotice = null,
  onCopy,
}: CaptionsAppProps): ReactElement {
  const ids = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const accessCodeRef = useRef<HTMLInputElement>(null);
  const recoverButtonRef = useRef<HTMLButtonElement>(null);
  const recoveryHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<"recovery" | "recover-button" | null>(null);

  const [accessCode, setAccessCode] = useState("");
  const [accessPrompt, setAccessPrompt] = useState<string | null>(null);
  const [consentFocusRequest, setConsentFocusRequest] = useState(0);
  const pendingAccessUnlock = useRef(false);
  const [preferences, setPreferences] = useState<CaptionPreferences>(DEFAULT_CAPTION_PREFERENCES);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<RecoverySnapshot | null>(null);
  const [selection, setSelection] = useState<RecoverySelection | null>(null);

  const now = Date.now();
  const accessReady = hasAccess(access, now);
  const exchanging = access?.status === "exchanging";
  const accessError = accessPrompt ?? accessFieldError(access);
  const state = snapshot?.state ?? null;
  const transcript = snapshot?.transcript ?? null;
  const entries = transcript?.entries ?? [];
  const finalizedCount = (transcript?.omittedEntryCount ?? 0) + entries.length;
  const active = state?.phase === "streaming" || state?.phase === "reconnecting";
  const recoverAllowed = active && entries.length > 0;
  const reducedMotion = preferences.reduceMotion || (systemReducedMotion ?? prefersReducedMotion());
  const mediaStatus = snapshot?.media?.status ?? "none";
  const sessionId = transcript?.sessionId ?? null;
  const navigationFor = (origin: NavigationOrigin): TranscriptNavigation | null =>
    mediaStatus === "none" || sessionId === null
      ? null
      : {
          availability: navigationAvailability(active, mediaStatus),
          onNavigate: (blockId) => onNavigateToSource(sessionId, blockId, origin),
        };
  const noticeFor = (origin: NavigationOrigin): string => (navigationNotice?.origin === origin ? navigationNotice.text : "");
  const exportNoticeFor = (origin: ExportOrigin): ExportNotice | null => (exportNotice?.origin === origin ? exportNotice : null);
  // The live session's document; the archive owns its saved copy (Task 11).
  const sessionDocumentId = sessionId === null ? null : transcriptDocumentId(sessionId);
  const liveCopyReady = copyableExport?.origin === "live" && copyableExport.documentId === sessionDocumentId;
  const recoverySessionId = selection?.sessionId ?? recovery?.sessionId ?? null;
  const recoveryCopyReady = selection !== null && recoverySessionId !== null && copyableExport?.origin === "recovery"
    && copyableExport.documentId === transcriptDocumentId(recoverySessionId)
    && copyableExport.resumeBlockId === selection.entryId;
  const libraryCopyReady = copyableExport?.origin === "library" && copyableExport.documentId === library.openDocumentId;

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  // The access-code field unmounts once access is ready; drop the typed code with it so the
  // plaintext is not kept in memory longer than needed. It is never persisted.
  useEffect(() => {
    if (accessReady) setAccessCode("");
  }, [accessReady]);

  useEffect(() => {
    if (!pendingAccessUnlock.current) return;
    if (accessReady) {
      pendingAccessUnlock.current = false;
      setConsentFocusRequest((request) => request + 1);
    } else if (access?.status === "none" && access.reason !== null) {
      pendingAccessUnlock.current = false;
    }
  }, [access, accessReady]);

  useEffect(() => {
    let cancelled = false;
    preferencesStore.load().then(
      (read) => {
        if (cancelled) return;
        setPreferences(read.value);
        setPreferencesError(read.repaired ? PREFERENCES_REPAIRED : null);
      },
      (error: unknown) => {
        reportError("sidepanel", error);
        if (!cancelled) setPreferencesError(PREFERENCES_LOAD_ERROR);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [preferencesStore]);

  // Focus after the view change has rendered; only ever in response to the user's own action.
  useLayoutEffect(() => {
    if (pendingFocus.current === "recovery" && recovery !== null) {
      const heading = recoveryHeadingRef.current;
      heading?.focus({ preventScroll: true });
      if (typeof heading?.scrollIntoView === "function") {
        // Always instant. A smooth scroll took about 2.4 s in Chrome 158; when the provisional
        // caption above the view changed height meanwhile, the scroll ended with the focused
        // heading 43 px above the panel (Task 14 browser run). Instant scrolling also lets
        // Chrome's scroll anchoring keep the recovery content still afterwards.
        heading.scrollIntoView({ behavior: "instant", block: "start" });
      }
      pendingFocus.current = null;
    } else if (pendingFocus.current === "recover-button" && recovery === null) {
      recoverButtonRef.current?.focus();
      pendingFocus.current = null;
    }
  }, [recovery]);

  const updateSelection = useCallback(
    (next: RecoverySelection | null) => {
      setSelection(next);
      onRecoverySelectionChange?.(next);
    },
    [onRecoverySelectionChange],
  );

  const changePreferences = (next: CaptionPreferences): void => {
    setPreferences(next);
    preferencesStore.save(next).then(
      () => setPreferencesError(null),
      (error: unknown) => {
        reportError("sidepanel", error);
        setPreferencesError(PREFERENCES_SAVE_ERROR);
      },
    );
  };

  const focusAccessField = (message: string): void => {
    setAccessPrompt(message);
    accessCodeRef.current?.focus(); // user-initiated: move focus to the field that needs action
  };

  const handleAccessSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (exchanging) return;
    const code = accessCode.trim();
    if (code.length === 0) {
      focusAccessField("Enter the access code from your invitation, then choose Unlock captions.");
      return;
    }
    setAccessPrompt(null);
    // The code stays in the field while it is checked and after a failed check, so a retry is
    // one Unlock activation (C-3). It lives only in this component's state and is cleared when
    // access becomes ready (effect above).
    pendingAccessUnlock.current = true;
    try {
      onSubmitAccessCode(code);
    } catch (error: unknown) {
      pendingAccessUnlock.current = false;
      setAccessPrompt(error instanceof Error ? error.message : "Captions could not send the access code. Try again.");
    }
  };

  const handleRecover = (): void => {
    if (!recoverAllowed || transcript === null) return;
    const opened = openRecovery(transcript);
    if (opened === null) return;
    pendingFocus.current = "recovery";
    setRecovery(opened);
  };

  const handleReturn = (): void => {
    pendingFocus.current = "recover-button";
    setRecovery(null);
    updateSelection(null);
  };

  const surfaceStyle = captionSurfaceStyle(preferences) as unknown as CSSProperties;

  const badge = phaseBadge(state);
  // While a session can be stopped, introductory text gives way so the captions stay in view.
  const sessionRunning = state !== null && stoppableSessionId(state) !== null;
  const disclosure = (
    <div className="a11y-callout disclosure">
      <h3 id={`${ids}-about`}>Before you start</h3>
      <p>Open the tab you want to caption, then choose Start captions. Its sound keeps playing.</p>
      <p>
        {CAPTIONS_SPEECH_PROVIDER === "deepgram"
          ? "With your consent, this tab’s audio goes through the project’s caption service to Deepgram for speech recognition. The project does not save a raw recording. Stop ends capture."
          : "With your consent, this tab’s audio goes to the project’s caption service. This build shows sample captions and does not recognize speech. The project does not save a raw recording. Stop ends capture."}
      </p>
    </div>
  );

  return (
    <main data-reduce-motion={preferences.reduceMotion ? "true" : "false"} style={surfaceStyle} className="captions-app">
      <header className="captions-header">
        <div className="captions-header__title">
          <CaptionsMark />
          <h1 ref={titleRef} tabIndex={-1} className="a11y-focus-target">
            Captions
          </h1>
          <p className={`a11y-badge phase-badge phase-badge--${badge.tone}`}>
            <PhaseIcon tone={badge.tone} />
            <span className="visually-hidden">Session: </span>
            {badge.label}
          </p>
        </div>
        {sessionRunning ? null : (
          <p className="captions-header__tagline">Follow along with live captions. Missed something? Recover it without losing your place.</p>
        )}
      </header>
      {CAPTIONS_PUBLIC_DEMO ? null : (
        <section aria-labelledby={`${ids}-access`} className={accessReady ? "a11y-card access-card access-card--ready" : "a11y-card access-card"}>
          <h2 id={`${ids}-access`} className="card-eyebrow">
            Caption access
          </h2>
          <StatusMessage>{accessStatusText(access, now, formatTime)}</StatusMessage>
          {accessReady ? null : (
            <form onSubmit={handleAccessSubmit} noValidate className="access-form">
              <TextField
                ref={accessCodeRef}
                id={`${ids}-access-code`}
                label="Access code"
                description="From your invitation. Captions exchanges it for temporary access and does not save the code."
                value={accessCode}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                error={accessError}
                onChange={(event) => {
                  setAccessCode(event.currentTarget.value);
                  setAccessPrompt(null);
                }}
              />
              <button type="submit" aria-disabled={exchanging} className={buttonClassName("primary")}>
                Unlock captions
              </button>
            </form>
          )}
        </section>
      )}
      {CAPTIONS_PUBLIC_DEMO && access?.status === "exchanging" ? (
        <StatusMessage>Connecting to the caption service…</StatusMessage>
      ) : null}
      {CAPTIONS_PUBLIC_DEMO && access?.status === "none" && access.reason !== null ? (
        <p role="alert" className="info">
          {access.reason === "quota_exhausted"
            ? "The caption demo has reached its usage limit. Please try again later."
            : "The caption service is unavailable right now. Choose Start captions to try again."}
        </p>
      ) : null}
      <SessionControls
        state={state}
        accessReady={accessReady || CAPTIONS_PUBLIC_DEMO}
        focusConsentRequest={consentFocusRequest}
        onAccessMissing={() => focusAccessField("Enter your access code and choose Unlock captions before starting.")}
        onStart={onStart}
        onStop={onStop}
        disclosure={disclosure}
      />
      <section aria-labelledby={`${ids}-captions`} className="a11y-card live-card">
        <div className="a11y-section-header">
          <h2 id={`${ids}-captions`}>Live captions</h2>
          {recovery === null ? (
            <button
              ref={recoverButtonRef}
              type="button"
              className={buttonClassName("secondary", { size: "sm", className: "recover-button" })}
              aria-disabled={!recoverAllowed}
              aria-describedby={recoverAllowed ? undefined : `${ids}-recover-hint`}
              onClick={handleRecover}
            >
              <RewindIcon />
              Recover missed moment
            </button>
          ) : null}
        </div>
        {recovery === null && !recoverAllowed ? (
          <p id={`${ids}-recover-hint`} className="hint recover-hint">
            Available while captions are active and at least one caption is final.
          </p>
        ) : null}
        <LiveCaption
          interim={transcript?.interim ?? []}
          finalizedCount={finalizedCount}
          announce={preferences.announceProvisional}
          listening={active}
        />
        {recovery === null ? (
          <>
            {mediaStatus === "none" ? null : <StatusMessage>{noticeFor("live")}</StatusMessage>}
            <TranscriptView
              entries={entries}
              omittedEntryCount={transcript?.omittedEntryCount ?? 0}
              navigation={navigationFor("live")}
            />
            {/* Export follows the captions it exports, so the stage and the final captions stay together. */}
            {onExport === undefined ? null : (
              <ExportControl
                id={`${ids}-export-live`}
                label="Export transcript to Reader"
                disabledReason={
                  sessionDocumentId !== null && finalizedCount > 0
                    ? null
                    : "Available when the current or last session has at least one final caption or gap."
                }
                onExport={() => {
                  if (sessionDocumentId !== null) onExport({ origin: "live", documentId: sessionDocumentId });
                }}
                notice={exportNoticeFor("live")}
                {...(liveCopyReady && onCopy !== undefined ? { onCopy } : {})}
                copyNotice={liveCopyReady ? copyNotice : null}
              />
            )}
          </>
        ) : (
          <RecoveryView
            recovery={recovery}
            newerCount={countNewerCaptions(recovery, entries)}
            selectedEntryId={selection?.entryId ?? null}
            onSelect={updateSelection}
            onReturn={handleReturn}
            headingRef={recoveryHeadingRef}
            navigation={navigationFor("recovery")}
            navigationStatus={noticeFor("recovery")}
            exportAction={
              onExport === undefined ? null : (
                <ExportControl
                  id={`${ids}-export-recovery`}
                  label="Export selected moment to Reader"
                  {...(recoveryCopyReady && onCopy !== undefined ? { onCopy } : {})}
                  copyNotice={recoveryCopyReady ? copyNotice : null}
                  variant="secondary"
                  disabledReason={selection === null ? "Choose a caption in this window first." : null}
                  onExport={() => {
                    const selectedSession = selection?.sessionId ?? recovery.sessionId;
                    if (selection === null || selectedSession === null) return;
                    onExport({
                      origin: "recovery",
                      documentId: transcriptDocumentId(selectedSession),
                      resumeBlockId: selection.entryId,
                    });
                  }}
                  notice={exportNoticeFor("recovery")}
                />
              )
            }
          />
        )}
      </section>
      <TranscriptLibrary
        archive={archive}
        openDocumentId={library.openDocumentId}
        opened={library.opened}
        notice={library.notice}
        onOpen={onOpenTranscript}
        onClose={onCloseTranscript}
        onAddBookmark={onAddBookmark}
        onRemoveBookmark={onRemoveBookmark}
        reducedMotion={reducedMotion}
        {...(onExport === undefined
          ? {}
          : { onExport: (documentId: string) => onExport({ origin: "library", documentId }), exportNotice: exportNoticeFor("library") })}
        {...(libraryCopyReady && onCopy !== undefined ? { onCopy, copyNotice } : {})}
        sourceNavigation={
          sessionId === null || mediaStatus === "none"
            ? null
            : {
                documentId: transcriptDocumentId(sessionId),
                availability: navigationAvailability(active, mediaStatus),
                onNavigate: (blockId) => onNavigateToSource(sessionId, blockId, "library"),
                status: noticeFor("library"),
              }
        }
      />
      <CaptionPreferencesPanel preferences={preferences} onChange={changePreferences} error={preferencesError} />
    </main>
  );
}

function RewindIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M7.5 3.5 2 8l5.5 4.5zM14 3.5 8.5 8l5.5 4.5z" fill="currentColor" />
    </svg>
  );
}

function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
