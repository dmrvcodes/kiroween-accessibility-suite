import { StrictMode, useEffect, useMemo, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { browser } from "wxt/browser";
import { CaptionsApp } from "../../src/captions/captions-app";
import { createCaptionPreferencesStore } from "../../src/captions/preferences-store";
import { getSelectedTabId, PanelConnection } from "../../src/captions/panel-connection";
import type { AccessView } from "../../src/access/access-state";
import { mergeSnapshot } from "../../src/captions/session-view";
import type { SessionSnapshot } from "../../src/protocol/runtime-messages";
import "@accessibility/ui/tokens.css";
import "@accessibility/ui/primitives.css";
import "./style.css";

// Caption display preferences survive a browser restart (C-6); validated on every read.
const preferencesStore = createCaptionPreferencesStore(browser.storage.local);

function Root(): ReactElement {
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [access, setAccess] = useState<AccessView | null>(null);
  const connection = useMemo(
    () =>
      new PanelConnection({
        onSnapshot: (next) => setSnapshot((previous) => mergeSnapshot(previous, next)),
        onAccess: setAccess,
      }),
    [],
  );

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
    />
  );
}

const container = document.getElementById("root");
if (container === null) throw new Error("Side panel root element is missing.");
createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
