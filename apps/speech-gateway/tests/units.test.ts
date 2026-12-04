import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDevAllowAllAuthorizer } from "../src/auth/stream-authorizer";
import { ConfigError, DEFAULT_ACCESS, DEFAULT_LIMITS, loadConfig } from "../src/config";
import { createOriginPolicy } from "../src/protocol/origin-policy";
import { createFakeSpeechProvider } from "../src/providers/fake-provider";
import type { SpeechProviderEvent } from "../src/providers/speech-provider";
import { CaptureTimeline } from "../src/sessions/capture-timeline";
import { createSessionRegistry } from "../src/sessions/session-registry";
import { createTranscriptNormalizer } from "../src/sessions/transcript-normalizer";
import { EXTENSION_ID } from "./helpers";

describe("loadConfig (C-3, C-12)", () => {
  it("defaults to the fake provider on loopback with development origin rules", () => {
    const config = loadConfig({ SPEECH_GATEWAY_PORT: "", SPEECH_PROVIDER: "" });
    expect(config).toEqual({
      host: "127.0.0.1",
      port: 8787,
      production: false,
      provider: "fake",
      deepgram: null,
      allowedExtensionIds: [],
      limits: DEFAULT_LIMITS,
      access: DEFAULT_ACCESS,
      tts: { enabled: false, maxRequestCharacters: 240, maxTotalCharacters: 50_000, maxRequestsPerMinute: 20 },
    });
  });

  it("parses limits and extension IDs", () => {
    const config = loadConfig({
      SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS: ` ${EXTENSION_ID} ,`,
      SPEECH_GATEWAY_MAX_SESSION_SECONDS: "1200",
      SPEECH_GATEWAY_MAX_FRAME_BYTES: "2048",
    });
    expect(config.allowedExtensionIds).toEqual([EXTENSION_ID]);
    expect(config.limits.maxSessionMs).toBe(1_200_000);
    expect(config.limits.maxFrameBytes).toBe(2048);
  });

  it("requires extension IDs in production and rejects unknown providers without echoing values", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(ConfigError);
    const wellFormedHash = `scrypt:4:1:1:${Buffer.alloc(16).toString("base64url")}:${Buffer.alloc(32).toString("base64url")}`;
    const production = {
      NODE_ENV: "production",
      SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS: EXTENSION_ID,
      SPEECH_GATEWAY_ACCESS_CODE_HASHES: wellFormedHash,
      SPEECH_GATEWAY_CREDENTIAL_SECRET: "s".repeat(32),
    };
    // Production refuses the scripted fake provider unless it is explicitly allowed.
    expect(() => loadConfig(production)).toThrow(/SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER/);
    expect(() => loadConfig({ ...production, SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER: "true" })).not.toThrow();
    expect(loadConfig({ ...production, SPEECH_PROVIDER: "deepgram", DEEPGRAM_API_KEY: "k".repeat(40) }).provider).toBe("deepgram");
    expect(() => loadConfig({ SPEECH_PROVIDER: "secret-provider-value" })).toThrow(/SPEECH_PROVIDER/);
    try {
      loadConfig({ SPEECH_PROVIDER: "secret-provider-value" });
    } catch (error: unknown) {
      expect(String(error)).not.toContain("secret-provider-value");
    }
    expect(() => loadConfig({ SPEECH_GATEWAY_MAX_FRAME_BYTES: String(2 * 1024 * 1024) })).toThrow(ConfigError);
  });

  it("refuses the development allow-all authorizer in production", () => {
    expect(() => createDevAllowAllAuthorizer({ production: true })).toThrow(/development-only/);
  });
});

/**
 * Reads the gateway service's `envVars` from the Render Blueprint: literal `value`s, and the
 * names of `sync: false` secrets that are set in the Render dashboard.
 */
function blueprintGatewayEnv(): { readonly values: Record<string, string>; readonly secrets: string[] } {
  const lines = readFileSync(new URL("../../../render.yaml", import.meta.url), "utf8").split("\n");
  const start = lines.findIndex((line) => line.trim() === "name: kiroween-accessibility-gateway");
  if (start < 0) throw new Error("gateway service missing from render.yaml");
  const values: Record<string, string> = {};
  const secrets: string[] = [];
  let key: string | null = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\s{2}- type:/.test(line)) break; // next service
    const keyMatch = /^\s+- key: (\S+)$/.exec(line);
    if (keyMatch) {
      key = keyMatch[1] ?? null;
      continue;
    }
    const valueMatch = /^\s+value: "?([^"]*)"?$/.exec(line);
    if (valueMatch && key !== null) values[key] = valueMatch[1] ?? "";
    if (/^\s+sync: false$/.test(line) && key !== null) secrets.push(key);
    if (/^\s+generateValue: true$/.test(line) && key !== null) secrets.push(key);
  }
  return { values, secrets };
}

describe("render.yaml judging profile (Captions Task 15; C-3, C-12)", () => {
  const wellFormedHash = `scrypt:4:1:1:${Buffer.alloc(16).toString("base64url")}:${Buffer.alloc(32).toString("base64url")}`;
  const { values, secrets } = blueprintGatewayEnv();
  const dashboardSecrets = {
    DEEPGRAM_API_KEY: "k".repeat(40),
    SPEECH_GATEWAY_ACCESS_CODE_HASHES: wellFormedHash,
    SPEECH_GATEWAY_CREDENTIAL_SECRET: "s".repeat(48),
  };

  it("runs Deepgram in production with the stable extension ID and judging limits", () => {
    expect(secrets.sort()).toEqual(Object.keys(dashboardSecrets).sort());
    const config = loadConfig({ ...values, ...dashboardSecrets, PORT: "10000" });
    expect(config.production).toBe(true);
    expect(config.provider).toBe("deepgram");
    // The hosted Captions builds' stable ID (JUDGING_EXTENSION_ID in apps/captions/src/build-config.ts).
    expect(config.allowedExtensionIds).toEqual(["glhfgejoljbmglaffgpjhgkpgpmenimc", "nlockgfgnhchhfbopdnnfnkfbfoolbnl"]);
    expect(config.limits.maxSessionMs).toBe(900_000);
    expect(config.limits.maxConcurrentStreams).toBe(2);
    expect(config.access.grant.maxConcurrentStreams).toBe(2);
    expect(config.access.grant.audioQuotaMs).toBe(36_000_000);
    expect(config.access.grant.expiresAt).toBe(Date.parse("2027-01-31T23:59:59Z"));
  });

  it("refuses to start without the Deepgram key and never falls back to the fake provider", () => {
    const { DEEPGRAM_API_KEY: _key, ...withoutKey } = dashboardSecrets;
    expect(() => loadConfig({ ...values, ...withoutKey })).toThrow(/DEEPGRAM_API_KEY/);
    expect(() => loadConfig({ ...values, ...dashboardSecrets, SPEECH_PROVIDER: "fake" })).toThrow(/SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER/);
  });
});

describe("origin policy", () => {
  it("allows any well-formed extension origin only when no IDs are configured", () => {
    const dev = createOriginPolicy([]);
    expect(dev(`chrome-extension://${EXTENSION_ID}`)).toBe(true);
    expect(dev("https://example.com")).toBe(false);
    expect(dev(`chrome-extension://${EXTENSION_ID}/`)).toBe(false);
    expect(dev(undefined)).toBe(false);
    const configured = createOriginPolicy([EXTENSION_ID]);
    expect(configured(`chrome-extension://${EXTENSION_ID}`)).toBe(true);
    expect(configured(`chrome-extension://${"a".repeat(32)}`)).toBe(false);
  });
});

describe("CaptureTimeline", () => {
  it("maps contiguous audio one to one and shifts ranges after a gap", () => {
    const timeline = new CaptureTimeline(1_000);
    timeline.append(0, 500);
    timeline.append(500, 500);
    timeline.append(3_000, 1_000); // 2 s dropped by the client
    expect(timeline.receivedSeconds).toBe(2);
    expect(timeline.toCaptureRange({ startSeconds: 0.2, endSeconds: 0.9 })).toEqual({ startSeconds: 0.2, endSeconds: 0.9 });
    expect(timeline.toCaptureRange({ startSeconds: 1, endSeconds: 1.5 })).toEqual({ startSeconds: 3, endSeconds: 3.5 });
    expect(timeline.toCaptureRange({ startSeconds: 0.5, endSeconds: 1 })).toEqual({ startSeconds: 0.5, endSeconds: 1 });
    expect(timeline.toCaptureRange({ startSeconds: 1.8, endSeconds: 9 })).toEqual({ startSeconds: 3.8, endSeconds: 4 });
  });
});

describe("transcript normalizer (C-4)", () => {
  it("assigns segment IDs and per-segment revisions, starting a new segment after each final", () => {
    const normalize = createTranscriptNormalizer("s1", (range) => range);
    const range = { startSeconds: 0, endSeconds: 1 };
    const events = [
      normalize({ type: "interim", text: "a", range }),
      normalize({ type: "interim", text: "a b", range }),
      normalize({ type: "final", text: "a b c", range }),
      normalize({ type: "final", text: "d", range }),
      normalize({ type: "interim", text: "e", range }),
    ];
    expect(events.map((e) => [e.type, e.segmentId, e.revision])).toEqual([
      ["interim", "seg-1", 0],
      ["interim", "seg-1", 1],
      ["final", "seg-1", 2],
      ["final", "seg-2", 0],
      ["interim", "seg-3", 0],
    ]);
    expect(events.every((e) => e.sessionId === "s1")).toBe(true);
  });
});

describe("fake speech provider", () => {
  async function run(chunks: readonly number[]): Promise<SpeechProviderEvent[]> {
    const provider = createFakeSpeechProvider();
    const events: SpeechProviderEvent[] = [];
    const session = await provider.open(
      { encoding: "pcm_s16le", sampleRateHz: 1_000, channels: 1, language: "en" },
      (event) => events.push(event),
    );
    for (const sampleCount of chunks) session.write({ pcm: new Uint8Array(sampleCount * 2), sampleCount });
    await Promise.resolve();
    await session.close();
    return events;
  }

  it("produces the same finals for the same audio regardless of frame size", async () => {
    const finals = (events: SpeechProviderEvent[]) => events.filter((event) => event.type === "final");
    const small = await run(Array.from({ length: 450 }, () => 10)); // 4.5 s in 10 ms frames
    const large = await run([1_500, 1_500, 1_500]);
    expect(finals(small)).toEqual(finals(large));
    expect(finals(small)).toHaveLength(2);
    expect(await run(Array.from({ length: 450 }, () => 10))).toEqual(small);
  });

  it("emits no events after close", async () => {
    const provider = createFakeSpeechProvider();
    const events: SpeechProviderEvent[] = [];
    const session = await provider.open(
      { encoding: "pcm_s16le", sampleRateHz: 1_000, channels: 1, language: "en" },
      (event) => events.push(event),
    );
    session.write({ pcm: new Uint8Array(6_000), sampleCount: 3_000 });
    await session.close();
    await Promise.resolve();
    expect(events).toEqual([]);
    expect(provider.sessions[0]?.closeCalls).toBe(1);
  });
});

describe("session registry", () => {
  it("bounds concurrent slots and releases idempotently", () => {
    const registry = createSessionRegistry(1);
    const slot = registry.tryReserve();
    expect(registry.tryReserve()).toBeNull();
    slot?.release();
    slot?.release();
    expect(registry.active).toBe(0);
    expect(registry.tryReserve()).not.toBeNull();
    expect(registry.active).toBe(1);
  });
});
