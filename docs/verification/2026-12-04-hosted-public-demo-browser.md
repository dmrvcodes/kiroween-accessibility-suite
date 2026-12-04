# Judge build without an access code against the hosted gateway, 2026-12-04

**Result:** in a clean Chrome profile, the judge build of Captions on the hosted demo page went from the first view to live captions with no access code: the user ticks the consent box and chooses Start. The extension requested its own temporary access, the gateway streamed the project owner's narration to Deepgram, and 37 final captions appeared. Word error rate was 15.0 % (21 errors in 140 words); finals appeared 0.55 s (p50) after their speech, 24 of 25 matched finals within 1 s. "Refraction" is still heard as "reflection".

## Scope and environment

- Extension: `apps/captions/.output/chrome-mv3-judge` built with `pnpm build:judge` from `4cf1c3e` (public demo flow; panel hero card; no access-code section).
- Gateway: `https://kiroween-accessibility-gateway.onrender.com`, deployed from `4cf1c3e`, `provider: deepgram`, `SPEECH_GATEWAY_PUBLIC_DEMO=true`, one stream per process and per grant, 900 s per stream. Demo: `https://kiroween-accessibility-demo.onrender.com/` serving `media/lesson-narrated.webm` (the owner's recording, 89.9 s).
- Browser: Google Chrome 159.0.8154.59 on macOS, a new temporary profile, deleted afterwards; CDP `Extensions.loadUnpacked` and `Extensions.triggerAction`. No person typed anything: a driver ticked consent and activated Start, Recover, Return and Stop, and played the video. The window was open but not necessarily in the foreground.
- Recorded: panel status, alerts, final caption text and time, service-worker gateway requests (method, path, status, duration). No credentials, bodies or frames.

## Gateway probes (curl, no browser)

| Request to `POST /v1/session-credentials` with `{"accessCode":"public-demo"}` | Status |
|---|---|
| No `Origin` header | 403 |
| `Origin: https://evil.example` | 403 |
| `Origin: chrome-extension://glhfgejoljbmglaffgpjhgkpgpmenimc` | 201 |

The extension origin can be forged outside a browser, so these checks keep web pages out but do not authenticate callers. The public grant is bounded by its stream limit (1) and audio quota (36,000 s); both counters live in memory and reset when the free instance restarts. The provider account's remaining credit is the hard spending limit.

## Results

| Step | Observed |
|---|---|
| First view | Hero card "Captions", short "Ready when you are" text naming Deepgram, no code field; buttons Start, Stop (disabled), Recover (disabled) |
| Start → "Active" | **1.22 s**: `/health` 0.11 s → `POST /v1/session-credentials` 201 in 76 ms → `/health` → offscreen document → WSS 101 |
| Final captions | 37 (the owner's reading produces shorter phrases than the synthetic one) |
| Word error rate | 15.0 % (21 / 140); the 2026-12-04 direct run of the same recording scored 9.3 % |
| Final after the end of its speech | p50 0.55 s, p95 0.86 s, max 1.04 s; matched by caption text against the direct run (25 of 37 matched) |
| Recover missed moment | focus on "Missed moment: 0:45–1:31" |
| Stop | offscreen document destroyed within 25 ms; "Stopped" 0.1 s later |

The mid-lesson delay seen on the earlier synthetic run did not occur.

## Not verified

- Two parallel streams (the Render stream limit is still 1; raising it was not authorized in this session).
- A cold gateway with the new Start-only flow (the gateway was warm).
- The path from the Release ZIP, screen readers, Windows and Edge.
- Why the browser run scores 15.0 % against 9.3 % for the direct file (tab capture, resampling and the 32 kbps Opus in the demo video are possible causes).
