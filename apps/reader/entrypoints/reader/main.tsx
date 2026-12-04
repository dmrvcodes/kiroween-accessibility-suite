import { StrictMode, useEffect, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { browser } from "wxt/browser";
import { applicationDatabaseNames, createApplicationStorage } from "@accessibility/browser";
import { ReaderApp } from "../../src/reader/reader-app";
import { createReaderPreferenceStore } from "../../src/reader/reader-preferences";
import { resolveOpenRequest, type ReaderPageState } from "../../src/reader/open-request";
import { createWebSpeechPort } from "../../src/speech/web-speech-adapter";
import { createCloudSpeechPort } from "../../src/speech/cloud-speech-adapter";
import { createReaderLibrary } from "../../src/storage/reader-library";
import "@accessibility/ui/tokens.css";
import "@accessibility/ui/primitives.css";
import "./style.css";

function Root(): ReactElement {
  const [state, setState] = useState<ReaderPageState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    // resolveOpenRequest converts every send failure into a typed state; it does not reject.
    void resolveOpenRequest(window.location.search, (message) => browser.runtime.sendMessage(message)).then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, []);

  return <ReaderApp state={state} preferenceStore={preferenceStore} library={library} speechPort={speechPort} />;
}

// Reader's own IndexedDB database (`kiroween-reader`) holds saved documents, bookmarks and the
// shared preference profile; the Reader-only content width and speech settings live in this
// page's localStorage. Accessed lazily so a disabled storage API becomes a reported load or save
// failure instead of a crash.
const storage = createApplicationStorage(applicationDatabaseNames.reader);
const preferenceStore = createReaderPreferenceStore({
  preferences: storage.preferences,
  layout: {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  },
});

const library = createReaderLibrary({
  storage,
  clock: { now: () => new Date() },
  ids: { next: () => crypto.randomUUID() },
});

// Hosted voices are listed only in builds with an explicit gateway URL. The provider key stays on
// the gateway; text is sent only after the user chooses a cloud voice and presses Play.
const localSpeechPort = createWebSpeechPort(window);
const cloudGateway = import.meta.env.WXT_READER_TTS_GATEWAY_URL;
const speechPort = cloudGateway ? createCloudSpeechPort(localSpeechPort, cloudGateway) : localSpeechPort;
const container = document.getElementById("root");
if (container === null) throw new Error("Reader root element is missing.");
createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
