/**
 * Offscreen document: owns the tab MediaStream, the AudioContext that keeps the tab audible,
 * and the gateway WebSocket for one session. Lifecycle logic lives in OffscreenController.
 */
import { browser } from "wxt/browser";
import { reportError } from "../../src/diagnostics";
import { GATEWAY_READY_TIMEOUT_MS, HEARTBEAT_MS } from "../../src/config";
import { browserTabAudioDeps } from "../../src/offscreen/browser-adapters";
import { createBrowserSocket, openGatewayConnection } from "../../src/offscreen/gateway-connection";
import { OffscreenController } from "../../src/offscreen/offscreen-controller";
import { openTabAudio } from "../../src/offscreen/tab-audio";
import { offscreenCommandSchema, type OffscreenEvent, type OffscreenResponse } from "../../src/protocol/schemas";

const report = (error: unknown): void => reportError("offscreen", error);

const controller = new OffscreenController({
  openTabAudio: (streamId, handlers) => openTabAudio(streamId, browserTabAudioDeps, handlers),
  openGateway: (options) =>
    openGatewayConnection({ ...options, timeoutMs: GATEWAY_READY_TIMEOUT_MS, createSocket: createBrowserSocket }),
  emit: (event: OffscreenEvent) => {
    browser.runtime.sendMessage(event).catch(report);
  },
  report,
  heartbeatMs: HEARTBEAT_MS,
});

browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse: (response: OffscreenResponse) => void) => {
  if (sender.id !== browser.runtime.id) return false;
  const parsed = offscreenCommandSchema.safeParse(raw);
  if (!parsed.success) return false; // not addressed to this document

  const command = parsed.data;
  const work: Promise<OffscreenResponse> =
    command.type === "offscreen.start"
      ? controller.start(command)
      : controller.stop(command.sessionId).then((): OffscreenResponse => ({ ok: true }));
  work.then(sendResponse, (error: unknown) => {
    report(error);
    sendResponse({
      ok: false,
      failure: {
        code: command.type === "offscreen.stop" ? "cleanup_failed" : "startup_failed",
        diagnostic: error instanceof Error ? error.message : "Offscreen command failed.",
      },
    });
  });
  return true; // respond asynchronously
});
