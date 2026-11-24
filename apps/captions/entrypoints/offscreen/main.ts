/**
 * Offscreen document: owns the tab MediaStream, the AudioContext that keeps the tab audible,
 * and the gateway WebSocket for one session. Lifecycle logic lives in OffscreenController.
 */
import { browser } from "wxt/browser";
import { reportError } from "../../src/diagnostics";
import {
  AUDIO_QUEUE_MAX_BYTES,
  AUDIO_QUEUE_MAX_DURATION_MS,
  GATEWAY_READY_TIMEOUT_MS,
  HEARTBEAT_MS,
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_DEADLINE_MS,
  RECONNECT_MAX_ATTEMPTS,
  RECONNECT_MAX_DELAY_MS,
} from "../../src/config";
import { browserTabAudioDeps } from "../../src/offscreen/browser-adapters";
import { createBrowserSocket, openGatewayConnection } from "../../src/offscreen/gateway-connection";
import { OffscreenController } from "../../src/offscreen/offscreen-controller";
import { openTabAudio } from "../../src/offscreen/tab-audio";
import { parseMessage, PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import { isAddressedTo } from "../../src/protocol/common";
import {
  offscreenCommandSchema,
  type OffscreenEvent,
  type OffscreenResponse,
  type OffscreenResult,
} from "../../src/protocol/runtime-messages";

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
  audioQueueLimits: { maxBytes: AUDIO_QUEUE_MAX_BYTES, maxDurationMs: AUDIO_QUEUE_MAX_DURATION_MS },
  reconnectPolicy: {
    maxAttempts: RECONNECT_MAX_ATTEMPTS,
    baseDelayMs: RECONNECT_BASE_DELAY_MS,
    maxDelayMs: RECONNECT_MAX_DELAY_MS,
    deadlineMs: RECONNECT_DEADLINE_MS,
  },
});

browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse: (response: OffscreenResponse) => void) => {
  if (sender.id !== browser.runtime.id) return false;
  const parsed = parseMessage(offscreenCommandSchema, raw);
  if (!parsed.ok) {
    // Messages for other contexts are ignored silently; a rejected command addressed here is reported.
    // No response is sent, so the service worker treats the command as failed.
    if (isAddressedTo(raw, "offscreen")) {
      report(new Error(`Rejected offscreen command (${parsed.rejection}: ${parsed.detail}).`));
    }
    return false;
  }

  const command = parsed.value;
  const work: Promise<OffscreenResult> =
    command.type === "offscreen.start"
      ? controller.start(command)
      : controller.stop(command.sessionId).then((): OffscreenResult => ({ ok: true }));
  work.then(
    (result) => sendResponse({ protocolVersion: PROTOCOL_VERSION, ...result }),
    (error: unknown) => {
      report(error);
      sendResponse({
        protocolVersion: PROTOCOL_VERSION,
        ok: false,
        failure: {
          code: command.type === "offscreen.stop" ? "cleanup_failed" : "startup_failed",
          diagnostic: error instanceof Error ? error.message : "Offscreen command failed.",
        },
      });
    },
  );
  return true; // respond asynchronously
});
