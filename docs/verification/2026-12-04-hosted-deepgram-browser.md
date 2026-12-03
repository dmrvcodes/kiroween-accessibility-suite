# Live Deepgram captions in the browser against the hosted gateway, 2026-12-04

**Result:** the full live path works end to end. In a clean Chrome profile, the judge build of Captions captured a tab playing speech, streamed it through the hosted gateway to Deepgram and showed 19 final captions in the side panel, with one word error in 140 words (WER 0.7 %). Half of the finals appeared within 1 s of the end of their speech. In the middle of the lesson, captions were delayed by up to 9.8 s and then arrived together, without a reconnect; the cause is not known yet.

## Scope and environment

- Requirements in scope: C-1, C-3, C-4, C-5, C-6, C-11, C-12.
- Extension: `apps/captions/.output/chrome-mv3-judge` built with `pnpm --filter @accessibility/captions build:judge` from `c08ec4e` (`WXT_SPEECH_PROVIDER=deepgram`; hosted gateway and demo origins). The consent text named Deepgram.
- Gateway: `https://kiroween-accessibility-gateway.onrender.com`, deployed from `dd160af` with the `render.yaml` judging profile (`provider: deepgram`, one stream, 900 s per stream).
- Browser: Google Chrome 159.0.8154.59 on macOS, a new temporary profile, deleted afterwards. CDP `Extensions.loadUnpacked` and `Extensions.triggerAction` (not a physical click). The project owner typed the access code and activated **Unlock captions**; a driver ticked consent, activated Start, Recover, Return and Stop, and started the audio.
- Speech source: a local test page (`http://127.0.0.1:5180/`) with an `<audio>` element playing the synthetic lesson narration from the 2026-12-03 local run (macOS `say`, 53.8 s, 140 words). That audio is for testing only and is not publishable. The demo page's video still has no speech.
- Recorded: panel status text, alerts, final caption text and when it appeared (the driver read the panel every 0.5 s), and the service worker's gateway requests (method, path, status, duration). No access code, credential, request body or WebSocket frame was retained.

## Results

| Step | Observed |
|---|---|
| Cold gateway wake (pre-warm at panel open) | `GET /health` 200 after **17.9 s** (23:07:21 → 23:07:39 UTC) |
| Unlock (gateway awake) | `/health` 0.18 s → `POST /v1/session-credentials` 201 in 0.77 s → access ready about 1.1 s after Unlock; focus moved to the consent checkbox; code field removed |
| Start → "Active" | **0.92 s** (`/health` 0.08 s, offscreen document, WSS `/stream` 101, `stream.ready` after the Deepgram connection) |
| Final captions | 19, in order; the same text as the protocol-level run on 2026-12-03 |
| Word error rate | **0.7 %** (1 substitution in 140 words: "Lenses **in** glasses" → "Lenses **and** glasses") |
| Final shown after the end of its speech | p50 **0.82 s**; 9 of 18 within 1 s; p95 and max **9.8 s** (includes up to 0.5 s of polling) |
| Recover missed moment | focus on "Missed moment: 0:10–0:56" |
| Stop | offscreen document destroyed within 25 ms; "Stopped" 0.1 s after Stop |

The speech end times come from the 2026-12-03 run of the same audio, matched by caption text (18 of 19 finals matched).

## The mid-lesson delay

The first three and the last seven finals appeared 0.5–0.8 s after their speech, like the local run (0.2–0.3 s plus polling). Between 21 s and 31 s of the lesson the delays grew to 3.4–9.8 s; "That is why you can see your face clearly in a still lake." appeared 9.8 s late, and three finals appeared at the same moment at 31.2 s. The session stayed "Active" throughout: no reconnect, gap or alert.

During the same interval the panel observer's own 150 ms timer fired only on whole-second boundaries, a sign that Chrome treated the panel window as hidden. Whether that delayed rendering, or whether the delay came from the network, the free Render instance or Deepgram, cannot be told from this run. Next run: keep the window in the foreground and compare; if the delay repeats, log per-message timestamps in the gateway.

## Not verified

- The narration recorded by the project owner and the published demo media.
- The waking status text in a real panel (the pre-warm had woken the gateway long before Unlock).
- Two parallel streams, reconnects with Deepgram, streams near the 15-minute limit.
- Screen readers, Windows and Edge.
