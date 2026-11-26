import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { defineConfig } from "wxt";
import {
  JUDGING_EXTENSION_ID,
  JUDGING_EXTENSION_PUBLIC_KEY,
  resolveCaptionsBuildConfig,
} from "./src/build-config";

function getExtensionIdFromPublicKey(publicKey: string): string {
  const digest = createHash("sha256").update(Buffer.from(publicKey, "base64")).digest();
  return [...digest.subarray(0, 16)]
    .map((byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 0x0f)))
    .join("");
}

export default defineConfig({
  manifest: ({ mode }) => {
    const hostedBuild = mode === "staging" || mode === "judge";
    const buildConfig = resolveCaptionsBuildConfig({
      mode,
      gatewayBaseUrl: import.meta.env.WXT_GATEWAY_BASE_URL,
      demoMediaOrigin: import.meta.env.WXT_DEMO_MEDIA_ORIGIN,
      speechProvider: import.meta.env.WXT_SPEECH_PROVIDER,
    });

    if (
      hostedBuild &&
      getExtensionIdFromPublicKey(JUDGING_EXTENSION_PUBLIC_KEY) !== JUDGING_EXTENSION_ID
    ) {
      throw new Error("The hosted build extension ID does not match its manifest public key.");
    }

    return {
      name: "Captions",
      description: "Live captions and searchable transcripts for selected-tab audio.",
      // Toolbar button. Clicking it is the user invocation that opens the side panel and grants
      // activeTab for the current tab, which tabCapture requires. Chrome 116+ lets a tabCapture
      // stream ID obtained in the service worker be consumed by getUserMedia() in the offscreen
      // document (same origin and render process).
      minimum_chrome_version: "116",
      action: { default_title: "Open Captions" },
      // Every permission is used (see README "Permissions"):
      // - activeTab: temporary access to the tab the user clicked; required by tabCapture.
      // - tabCapture: obtains a media stream ID for the selected tab's audio.
      // - offscreen: owns the MediaStream, AudioContext and socket.
      // - sidePanel: shows the captions UI (WXT also adds this for the sidepanel entrypoint).
      // - storage: keeps the short-lived credential in storage.session and display preferences in
      //   storage.local. The access code and transcript text are not stored.
      // - scripting: injects the demo media observer only on the controlled demo origin. The
      //   activeTab grant authorizes this injection without a standing demo host permission.
      permissions: ["activeTab", "tabCapture", "offscreen", "sidePanel", "storage", "scripting"],
      // Limit both the credential exchange and WebSocket connection to the configured gateway.
      host_permissions: [buildConfig.gatewayHostPermission],
      ...(hostedBuild ? { key: JUDGING_EXTENSION_PUBLIC_KEY } : {}),
    };
  },
});
