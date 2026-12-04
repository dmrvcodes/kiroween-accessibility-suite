import { StrictMode, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { browser } from "wxt/browser";
import { CaptionsApp, type ExportRequest, type NavigationNotice, type NavigationOrigin } from "../../src/captions/captions-app";
import { browserDownloadEnvironment, downloadTextFile } from "../../src/captions/download-file";
import {
  beginExport,
  downloadFailed,
  INITIAL_EXPORT_CLIENT,
  receiveExportFailed,
  receiveExportReady,
  type ExportClientState,
} from "../../src/captions/export-requests";
import { reportError } from "../../src/diagnostics";
import { navigationOutcomeText } from "../../src/captions/source-navigation";
import { createCaptionPreferencesStore } from "../../src/captions/preferences-store";
import { getSelectedTabId, PanelConnection } from "../../src/captions/panel-connection";
import type { AccessView } from "../../src/access/access-state";
import { mergeSnapshot } from "../../src/captions/session-view";
import { watchPanelTheme } from "../../src/captions/panel-theme";
import type { SessionSnapshot } from "../../src/protocol/runtime-messages";
import {
  beginRequest,
  closeTranscript,
  INITIAL_ARCHIVE_CLIENT,
  receiveFailure,
  receiveTranscript,
  type ArchiveClientState,
} from "../../src/captions/archive-requests";
import type { ArchiveOperation, ArchiveView } from "../../src/transcript/archive-view";
import "@accessibility/ui/tokens.css";
import "@accessibility/ui/primitives.css";
import "./style.css";

// Caption display preferences survive a browser restart (C-6); validated on every read.
const preferencesStore = createCaptionPreferencesStore(browser.storage.local);

function Root(): ReactElement {
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [access, setAccess] = useState<AccessView | null>(null);
  const [archive, setArchive] = useState<ArchiveView | null>(null);
  const [library, setLibrary] = useState<ArchiveClientState>(INITIAL_ARCHIVE_CLIENT);
  const [navigationNotice, setNavigationNotice] = useState<NavigationNotice | null>(null);
  // Only the reply to the latest navigation request is shown; earlier replies are stale.
  const navigationRequest = useRef<{ readonly requestId: number; readonly origin: NavigationOrigin } | null>(null);
  const nextNavigationId = useRef(0);
  // Request IDs are assigned synchronously, so they must not wait for a React render.
  const libraryRef = useRef<ArchiveClientState>(INITIAL_ARCHIVE_CLIENT);
  const updateLibrary = (update: (state: ArchiveClientState) => ArchiveClientState): void => {
    libraryRef.current = update(libraryRef.current);
    setLibrary(libraryRef.current);
  };
  const [exports, setExports] = useState<ExportClientState>(INITIAL_EXPORT_CLIENT);
  const [copyable, setCopyable] = useState<(ExportRequest & { readonly json: string }) | null>(null);
  const pendingCopyRequest = useRef<{ readonly requestId: number; readonly request: ExportRequest } | null>(null);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const exportsRef = useRef<ExportClientState>(INITIAL_EXPORT_CLIENT);
  const updateExports = (update: (state: ExportClientState) => ExportClientState): void => {
    exportsRef.current = update(exportsRef.current);
    setExports(exportsRef.current);
  };
  const connection = useMemo(
    () =>
      new PanelConnection({
        onSnapshot: (next) => setSnapshot((previous) => mergeSnapshot(previous, next)),
        onAccess: setAccess,
        onArchive: setArchive,
        onTranscript: (reply) => updateLibrary((state) => receiveTranscript(state, reply)),
        onArchiveFailure: (reply) => updateLibrary((state) => receiveFailure(state, reply)),
        onNavigation: (reply) => {
          const pending = navigationRequest.current;
          if (pending === null || pending.requestId !== reply.requestId) return;
          navigationRequest.current = null;
          setNavigationNotice({ origin: pending.origin, text: navigationOutcomeText(reply.outcome) });
        },
        onExportReady: (reply) => {
          const origin = exportsRef.current.pending?.origin ?? "live";
          const received = receiveExportReady(exportsRef.current, reply);
          if (received.download === null) return; // a reply to a superseded request
          const target = pendingCopyRequest.current;
          pendingCopyRequest.current = null;
          try {
            downloadTextFile(received.download.json, received.download.fileName, "application/json", browserDownloadEnvironment());
            if (target?.requestId === reply.requestId) setCopyable({ ...target.request, json: received.download.json });
            updateExports(() => received.state);
          } catch (error: unknown) {
            reportError("sidepanel", error);
            updateExports((state) => downloadFailed(state, origin));
          }
        },
        onExportFailed: (reply) => {
          if (pendingCopyRequest.current?.requestId === reply.requestId) pendingCopyRequest.current = null;
          updateExports((state) => receiveExportFailed(state, reply));
        },
      }),
    [],
  );

  const onExport = (exportRequest: ExportRequest): void => {
    setCopyable(null);
    setCopyNotice(null);
    const begun = beginExport(exportsRef.current, exportRequest.origin, exportRequest.documentId);
    pendingCopyRequest.current = { requestId: begun.requestId, request: exportRequest };
    updateExports(() => begun.state);
    connection.send({
      type: "export.create",
      requestId: begun.requestId,
      documentId: exportRequest.documentId,
      ...(exportRequest.resumeBlockId === undefined ? {} : { resumeBlockId: exportRequest.resumeBlockId }),
    });
  };

  const request = (operation: ArchiveOperation, documentId: string): number => {
    const begun = beginRequest(libraryRef.current, operation, documentId);
    updateLibrary(() => begun.state);
    return begun.requestId;
  };

  useEffect(() => {
    connection.open();
    return () => connection.close();
  }, [connection]);

  const onStart = async (): Promise<void> => {
    const tabId = await getSelectedTabId();
    if (tabId === null) {
      throw new Error("No tab is selected in this window. Select the tab you want captioned, then try again.");
    }
    connection.send({ type: "session.start", tabId });
  };

  return (
    <CaptionsApp
      snapshot={snapshot}
      access={access}
      preferencesStore={preferencesStore}
      onSubmitAccessCode={(accessCode) => connection.send({ type: "access.submit", accessCode })}
      onStart={onStart}
      onStop={(sessionId) => connection.send({ type: "session.stop", sessionId })}
      archive={archive}
      library={library}
      onOpenTranscript={(documentId) =>
        connection.send({ type: "archive.open", requestId: request("open", documentId), documentId })
      }
      onCloseTranscript={() => updateLibrary(closeTranscript)}
      onAddBookmark={(documentId, blockId, label) =>
        connection.send({
          type: "bookmark.create",
          requestId: request("add-bookmark", documentId),
          documentId,
          blockId,
          ...(label === undefined ? {} : { label }),
        })
      }
      onRemoveBookmark={(documentId, bookmarkId) =>
        connection.send({ type: "bookmark.remove", requestId: request("remove-bookmark", documentId), documentId, bookmarkId })
      }
      onExport={onExport}
      exportNotice={exports.notice}
      copyableExport={copyable}
      copyNotice={copyNotice}
      onCopy={() => {
        if (copyable === null) return;
        void navigator.clipboard.writeText(copyable.json).then(
          () => setCopyNotice("Transcript copied. Open Reader and choose Paste Captions transcript."),
          (error: unknown) => {
            reportError("sidepanel", error);
            setCopyNotice("Could not copy the transcript. Import the downloaded file in Reader instead.");
          },
        );
      }}
      navigationNotice={navigationNotice}
      onNavigateToSource={(sessionId, blockId, origin) => {
        const requestId = nextNavigationId.current;
        nextNavigationId.current += 1;
        navigationRequest.current = { requestId, origin };
        setNavigationNotice({ origin, text: "Moving the video…" });
        connection.send({ type: "media.navigate", requestId, sessionId, blockId });
      }}
    />
  );
}

// The panel follows the system appearance (light, dark "Kiroween night" or high contrast); the
// attribute is on <html> so the whole page, including its background, uses the theme tokens.
// The subscription lives as long as the panel page.
watchPanelTheme(
  (query) => window.matchMedia(query),
  (theme) => document.documentElement.setAttribute("data-theme", theme),
);

const container = document.getElementById("root");
if (container === null) throw new Error("Side panel root element is missing.");
createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
