# Hosted public-demo parallel admission, 2026-12-04

**Result: passed for admission and slot reuse.** `render.yaml` commit `8b7322f` raised both the process and shared-grant limits from 1 to 2. Render Blueprint `exs-dc6je9ec6qcc73cf48m0` auto-synced, and gateway deploy `dep-dc9bpv6k1f9s73cfob80` became live. A read-only Render env-var check confirmed both live values were `2`; `/health` still reported `provider: deepgram`.

The local gateway suite passed (116 tests), including its existing parallel admission/slot-release test and the updated Blueprint config assertion. Against the hosted gateway, `pnpm --filter @accessibility/speech-gateway probe:hosted-parallel` exchanged one public-demo credential and opened three protocol-v1 WebSocket sessions with the stable extension Origin. Two reached `stream.ready`, the third received `stream.end` with `concurrency_limit`; after closing one admitted session, a replacement reached `stream.ready`.

No personal audio or transcript was sent, and the probe did not measure recognition quality, CPU/memory or latency while two audio streams run together. The 900-second per-stream limit and 36,000-second shared audio quota were not changed. The browser panel's capacity message was checked in code and tests, but not exercised visually in this probe.
