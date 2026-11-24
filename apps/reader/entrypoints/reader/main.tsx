import { StrictMode, useEffect, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { browser } from "wxt/browser";
import { ReaderApp } from "../../src/reader/reader-app";
import { resolveOpenRequest, type ReaderPageState } from "../../src/reader/open-request";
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

  return <ReaderApp state={state} />;
}

const container = document.getElementById("root");
if (container === null) throw new Error("Reader root element is missing.");
createRoot(container).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
