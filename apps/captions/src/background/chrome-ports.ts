/**
 * Chrome adapters for the session coordinator. This is the only background module that
 * touches `tabs`, `tabCapture`, `offscreen` and offscreen messaging.
 */
import { browser } from "wxt/browser";
import { parseMessage, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import {
  offscreenResponseSchema,
  type OffscreenCommand,
  type OffscreenResult,
  type SessionSnapshot,
} from "../protocol/runtime-messages";
import type { CoordinatorPorts, OffscreenStartRequest } from "../session/session-coordinator";
import { reportError } from "../diagnostics";
import { CaptionsError } from "../session/session-state";
import type { CapturedTabInfo } from "../transcript/transcript-archive";

const OFFSCREEN_PATH = "offscreen.html";

export function createChromePorts(
  publish: (snapshot: SessionSnapshot) => void,
  access: Pick<CoordinatorPorts, "getCredential" | "credentialRejected">,
  /** The gateway wake loop (Task 15.c), run before the stream ID is requested. */
  ensureGateway: NonNullable<CoordinatorPorts["ensureGateway"]>,
): CoordinatorPorts {
  return {
    getStreamId,
    startOffscreen,
    stopOffscreen,
    publish,
    getCredential: () => access.getCredential(),
    credentialRejected: () => access.credentialRejected(),
    ensureGateway,
    newSessionId: () => crypto.randomUUID(),
    report: (error) => reportError("background", error),
  };
}

/**
 * URL and title of the captured tab for the saved transcript (Task 11). Both are populated only
 * while the activeTab grant from the toolbar click applies; otherwise they are undefined and the
 * archive uses its placeholder source and generic title.
 */
export async function describeTab(tabId: number): Promise<CapturedTabInfo> {
  const tab = await browser.tabs.get(tabId);
  return { url: tab.url, title: tab.title };
}

async function getStreamId(tabId: number): Promise<string> {
  // `tab.url` is only populated when the activeTab grant applies to this tab.
  let url: string | undefined;
  try {
    url = (await browser.tabs.get(tabId)).url;
  } catch (cause: unknown) {
    throw new CaptionsError("unsupported_tab", "The selected tab no longer exists.", { cause });
  }
  if (url !== undefined && !/^(https?|file):/i.test(url)) {
    throw new CaptionsError("unsupported_tab", "Browser-internal pages cannot be captured.");
  }

  try {
    return await browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (cause: unknown) {
    const message = cause instanceof Error ? cause.message : "";
    if (/active stream/i.test(message)) {
      throw new CaptionsError("capture_unavailable", "The tab is already being captured.", { cause });
    }
    // Chrome uses the same error for "extension not invoked on this tab" and protected pages.
    throw new CaptionsError("capture_denied", "Chrome refused tab capture for this tab.", { cause });
  }
}

/**
 * At most one offscreen document exists. `creating` lets Stop wait for an in-flight
 * creation so that its stop command cannot overtake the start command.
 */
let creating: Promise<void> | null = null;

async function hasOffscreenDocument(): Promise<boolean> {
  const contexts = await browser.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  return contexts.length > 0;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (creating !== null) return creating;
  if (await hasOffscreenDocument()) return;
  creating = browser.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      // USER_MEDIA: the document calls getUserMedia() with the tab stream ID and plays it back.
      // AUDIO_PLAYBACK is deliberately not used: Chrome closes such documents after 30 s of
      // silence, which would end capture of a quiet lesson.
      reasons: ["USER_MEDIA"],
      justification: "Capture the selected tab's audio, keep it audible, and stream it to the caption service.",
    })
    .finally(() => {
      creating = null;
    });
  return creating;
}

async function sendToOffscreen(command: OffscreenCommand): Promise<OffscreenResult> {
  const raw: unknown = await browser.runtime.sendMessage(command);
  const parsed = parseMessage(offscreenResponseSchema, raw);
  if (!parsed.ok) {
    throw new CaptionsError(
      "startup_failed",
      `The offscreen document returned an invalid response (${parsed.rejection}: ${parsed.detail}).`,
    );
  }
  const response = parsed.value;
  return response.ok ? { ok: true } : { ok: false, failure: response.failure };
}

async function startOffscreen(request: OffscreenStartRequest): Promise<OffscreenResult> {
  try {
    await ensureOffscreenDocument();
    return await sendToOffscreen({
      target: "offscreen",
      type: "offscreen.start",
      protocolVersion: PROTOCOL_VERSION,
      ...request,
    });
  } catch (cause: unknown) {
    if (cause instanceof CaptionsError) throw cause;
    throw new CaptionsError("startup_failed", "Could not start the offscreen document.", { cause });
  }
}

async function stopOffscreen(sessionId: string): Promise<void> {
  if (creating !== null) {
    try {
      await creating;
    } catch (cause: unknown) {
      // The start path reports the creation failure; there is no document to stop.
      reportError("background", cause);
    }
  }
  if (!(await hasOffscreenDocument())) return;

  let failure: unknown = null;
  try {
    const response = await sendToOffscreen({
      target: "offscreen",
      type: "offscreen.stop",
      protocolVersion: PROTOCOL_VERSION,
      sessionId,
    });
    if (!response.ok) failure = new CaptionsError(response.failure.code, response.failure.diagnostic);
  } catch (cause: unknown) {
    failure = cause;
  }
  // Closing the document also destroys any resource the controller failed to release (fail closed).
  try {
    await browser.offscreen.closeDocument();
  } catch (cause: unknown) {
    failure ??= cause;
  }
  if (failure !== null) {
    throw failure instanceof CaptionsError
      ? failure
      : new CaptionsError("cleanup_failed", "Could not release the offscreen document.", { cause: failure });
  }
}
