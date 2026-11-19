# Captions

Independently installable browser extension for user-initiated tab-audio capture, live captions and searchable transcripts.

Implementation is driven by `.kiro/specs/captions/`. Audio capture must begin from an explicit user gesture and must visibly stop when the user ends the session.

## Current state (task 1 vertical slice)

- Captures the selected tab's audio and keeps it audible.
- Streams in-memory audio chunks to a **local fake gateway** that returns fixed sample captions. There is no speech recognition, no provider, no credentials and no persistence yet.
- Audio is never written to disk or logged.

## Permissions

| Permission   | Why it is needed |
|--------------|------------------|
| `activeTab`  | Clicking the toolbar button invokes the extension on the current tab. Chrome requires this invocation before `tabCapture` can capture that tab. No host permissions are requested. |
| `tabCapture` | Gets a media stream ID for the selected tab's audio (`tabCapture.getMediaStreamId`). |
| `offscreen`  | Creates the hidden document that owns the `MediaStream`, the `AudioContext` that keeps the tab audible, and the gateway WebSocket. |
| `sidePanel`  | Shows the Captions interface. |

`storage` and `scripting` are not requested yet; they will be added with the tasks that use them.

## Run locally

```sh
pnpm --filter @accessibility/captions fake-gateway   # ws://127.0.0.1:8787/stream (loopback only)
pnpm --filter @accessibility/captions build          # output: apps/captions/.output/chrome-mv3
```

In Chrome or Edge, open `chrome://extensions` (Edge: `edge://extensions`), enable Developer mode, choose **Load unpacked** and select `apps/captions/.output/chrome-mv3`.

## Runtime ownership

- **Service worker** (`entrypoints/background.ts`, `src/session/session-coordinator.ts`): the only component that accepts Start/Stop, creates session IDs and holds session state.
- **Offscreen document** (`entrypoints/offscreen/`, `src/offscreen/`): owns the media tracks, `AudioContext`, `MediaRecorder`, heartbeat timer and WebSocket for one session. It releases them in a fixed order: recorder, audio graph, tracks, context, then socket.
- **Side panel** (`entrypoints/sidepanel/`, `src/captions/`): a view that renders snapshots and sends intents. Closing it does not affect capture.

## Manual verification checklist

Run with the fake gateway started and the extension loaded in a clean profile.

1. **Start from a user gesture.** Open a web page with speech audio (for example `apps/demo`). Click the Captions toolbar button. The side panel opens. Select the consent checkbox and choose **Start captions**. Status reads "Active". Chrome shows its tab-capture indicator.
2. **Audio stays audible.** The tab's audio keeps playing through speakers or headphones while status is Active.
3. **Interim then final.** "Provisional:" text appears (italic, dashed border) and is then replaced by an entry in **Final captions**.
4. **Stop releases everything.** Choose **Stop captions**. Status reads "Stopped". The tab-capture indicator disappears. The fake gateway logs `connection closed`. In `chrome://extensions` > Captions > "Inspect views", no offscreen document remains.
5. **Repeated Stop is safe.** Activate Stop several times quickly, during startup and after stopping. No error appears and the status stays consistent.
6. **Denial is recoverable.** Open the side panel on one tab, switch to a different tab without clicking the toolbar button, and choose Start. An error explains how to fix it. Click the toolbar button on that tab and start again; it works. Repeat on `chrome://settings`: the "cannot be captured" error appears.
7. **Socket failure.** Stop the fake gateway and choose Start. The gateway error appears and the tab-capture indicator disappears.
8. **External end.** While active, close the captured tab. The panel reports that the captured tab was closed.
9. **Keyboard only.** Tab reaches the checkbox, Start and Stop in order. Space and Enter activate them. Focus stays on the activated button while status and captions change. The focus outline is visible.
10. **Screen reader (VoiceOver and NVDA).** Status changes are announced politely. Each newly finalized caption is announced once. Provisional revisions are not announced. Errors are announced when they appear.
11. **Panel reopen.** While active, close and reopen the side panel. It shows "Active" and the current captions.
