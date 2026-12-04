/**
 * Access grants and quotas (Captions Task 6; C-3, C-12): access-code hashing, credential
 * signing, grant counters, exchange rate limiting, and stream admission over a real loopback
 * WebSocket with the fake clock.
 */
import { credentialExchangeErrorSchema, credentialExchangeResponseSchema } from "@accessibility/core/speech-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { generateAccessCode, hashAccessCode, parseAccessCodeHash, verifyAccessCode } from "../src/auth/access-code-hash";
import { createGatewayAccess } from "../src/auth/create-access";
import { createInMemoryGrantStore, grantIdFor } from "../src/auth/grant-store";
import { createRateLimiter } from "../src/auth/rate-limiter";
import { createCredentialSigner } from "../src/auth/stream-credential";
import { ConfigError, DEFAULT_ACCESS, DEFAULT_LIMITS, loadConfig, type AccessConfig, type GatewayConfig } from "../src/config";
import { connect, EXTENSION_ORIGIN, FRAME_SAMPLES, RATE, startGateway, until, type Harness } from "./helpers";

/** Cheap scrypt parameters keep tests fast; production hashes use the defaults. */
const FAST = { log2N: 4, r: 1, p: 1 } as const;
const CODE = "demo-code-for-tests";
const SECRET = "test-credential-secret-0123456789abcdef";

let harness: Harness | null = null;
afterEach(async () => {
  await harness?.close();
  harness = null;
});

async function grantsGateway(access: Partial<AccessConfig> = {}, hash?: string): Promise<{ h: Harness; hash: string; grantId: string }> {
  const accessCodeHash = hash ?? (await hashAccessCode(CODE, FAST));
  harness = await startGateway({
    access: { accessCodeHashes: [accessCodeHash], credentialSecret: SECRET, ...access },
  });
  return { h: harness, hash: accessCodeHash, grantId: grantIdFor(accessCodeHash) };
}

async function exchange(h: Harness, accessCode: unknown, headers: Record<string, string> = {}) {
  return h.app.inject({
    method: "POST",
    url: "/v1/session-credentials",
    headers: { "content-type": "application/json", ...headers },
    payload: JSON.stringify({ accessCode }),
  });
}

async function credentialFor(h: Harness): Promise<string> {
  const response = await exchange(h, CODE);
  expect(response.statusCode).toBe(201);
  return credentialExchangeResponseSchema.parse(response.json()).credential;
}

function usage(h: Harness, grantId: string) {
  const value = h.access?.grants?.usage(grantId);
  if (value === undefined) throw new Error("grant missing");
  return value;
}

// ---- Units ------------------------------------------------------------------------------

describe("access-code hashes", () => {
  it("verifies the right code only, salts every hash and rejects malformed encodings", async () => {
    const first = await hashAccessCode(CODE, FAST);
    const second = await hashAccessCode(CODE, FAST);
    expect(first).not.toBe(second);
    expect(first).not.toContain(CODE);
    const parsed = parseAccessCodeHash(first);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(await verifyAccessCode(CODE, parsed)).toBe(true);
    expect(await verifyAccessCode(`${CODE}x`, parsed)).toBe(false);
    expect(parseAccessCodeHash("plain-text-code")).toBeNull();
    expect(parseAccessCodeHash(first.replace(/^scrypt:4:/, "scrypt:40:"))).toBeNull();
    expect(parseAccessCodeHash(`${first}:extra`)).toBeNull();
  });

  it("generates typeable random codes", () => {
    const code = generateAccessCode();
    expect(code).toMatch(/^[a-z2-9]{6}(-[a-z2-9]{6}){3}$/);
    expect(generateAccessCode()).not.toBe(code);
  });
});

describe("stream credentials", () => {
  const signer = createCredentialSigner(Buffer.from(SECRET));

  it("round-trips claims and expires at expiresAt", () => {
    const credential = signer.issue({ grantId: "grant-a", expiresAt: 2_000 });
    expect(signer.verify(credential, 1_999)).toEqual({ ok: true, claims: { grantId: "grant-a", expiresAt: 2_000 } });
    expect(signer.verify(credential, 2_000)).toEqual({ ok: false, reason: "expired" });
    expect(signer.issue({ grantId: "grant-a", expiresAt: 2_000 })).not.toBe(credential);
  });

  it("rejects tampered payloads, signatures, other keys and malformed tokens", () => {
    const credential = signer.issue({ grantId: "grant-a", expiresAt: 2_000 });
    const [version, payload, mac] = credential.split(".") as [string, string, string];
    const forgedPayload = Buffer.from(JSON.stringify({ g: "grant-b", exp: 9_999_999, n: "x" })).toString("base64url");
    expect(signer.verify(`${version}.${forgedPayload}.${mac}`, 0)).toEqual({ ok: false, reason: "bad_signature" });
    const flipped = `${mac.slice(0, -2)}${mac.endsWith("A") ? "B" : "A"}${mac.slice(-1)}`;
    expect(signer.verify(`${version}.${payload}.${flipped}`, 0).ok).toBe(false);
    const other = createCredentialSigner(Buffer.from("another-secret-that-is-long-enough!!"));
    expect(other.verify(credential, 0)).toEqual({ ok: false, reason: "bad_signature" });
    for (const malformed of ["", "sc1", "sc1..", "sc2.a.b", `${credential}.x`, "sc1.a b.c"]) {
      expect(signer.verify(malformed, 0)).toEqual({ ok: false, reason: "malformed" });
    }
    expect(() => createCredentialSigner(Buffer.from("short"))).toThrow(RangeError);
  });
});

describe("in-memory grant store", () => {
  it("reserves up to the concurrency limit, releases once, and counts audio against the quota", () => {
    const store = createInMemoryGrantStore([{ id: "g", expiresAt: 10_000, maxConcurrentStreams: 2, audioQuotaMs: 1_000 }]);
    const a = store.reserveStream("g", 0);
    const b = store.reserveStream("g", 0);
    expect(store.reserveStream("g", 0)).toEqual({ ok: false, code: "concurrency_limit" });
    if (!a.ok || !b.ok) throw new Error("expected reservations");
    a.reservation.release();
    a.reservation.release();
    expect(store.usage("g")).toEqual({ activeStreams: 1, usedAudioMs: 0 });
    expect(a.reservation.consumeAudio(100)).toBe(false); // released reservations count nothing
    expect(b.reservation.consumeAudio(600)).toBe(true);
    expect(b.reservation.consumeAudio(600)).toBe(false);
    expect(store.usage("g")).toEqual({ activeStreams: 1, usedAudioMs: 1_000 });
    expect(store.status("g", 0)).toBe("quota_exhausted");
    expect(store.reserveStream("g", 0)).toEqual({ ok: false, code: "quota_exhausted" });
    expect(store.status("g", 10_000)).toBe("grant_expired");
    expect(store.reserveStream("missing", 0)).toEqual({ ok: false, code: "unknown_grant" });
  });
});

describe("exchange rate limiter", () => {
  it("allows a burst, then refills one attempt per interval", () => {
    const limiter = createRateLimiter({ perMinute: 6, burst: 2 });
    expect(limiter.take("ip", 0)).toEqual({ ok: true });
    expect(limiter.take("ip", 0)).toEqual({ ok: true });
    expect(limiter.take("ip", 0)).toEqual({ ok: false, retryAfterMs: 10_000 });
    expect(limiter.take("other", 0)).toEqual({ ok: true });
    expect(limiter.take("ip", 10_000)).toEqual({ ok: true });
  });

  it("bounds the number of tracked keys", () => {
    const limiter = createRateLimiter({ perMinute: 1, burst: 1, maxKeys: 2 });
    limiter.take("a", 0);
    limiter.take("b", 0);
    limiter.take("c", 0); // evicts "a"
    expect(limiter.take("a", 0)).toEqual({ ok: true });
  });
});

describe("access configuration", () => {
  it("parses grant settings without echoing secret values", async () => {
    const hash = await hashAccessCode(CODE, FAST);
    const config = loadConfig({
      SPEECH_GATEWAY_ACCESS_CODE_HASHES: ` ${hash} ,`,
      SPEECH_GATEWAY_CREDENTIAL_SECRET: SECRET,
      SPEECH_GATEWAY_CREDENTIAL_TTL_SECONDS: "600",
      SPEECH_GATEWAY_GRANT_MAX_CONCURRENT_STREAMS: "2",
      SPEECH_GATEWAY_GRANT_AUDIO_SECONDS: "1500",
      SPEECH_GATEWAY_GRANT_EXPIRES_AT: "2026-12-31T23:59:59Z",
    });
    expect(config.access).toEqual({
      ...DEFAULT_ACCESS,
      accessCodeHashes: [hash],
      credentialSecret: SECRET,
      credentialTtlMs: 600_000,
      grant: { expiresAt: Date.parse("2026-12-31T23:59:59Z"), maxConcurrentStreams: 2, audioQuotaMs: 1_500_000 },
    });
    let message = "";
    try {
      loadConfig({ SPEECH_GATEWAY_ACCESS_CODE_HASHES: "my-plain-code", SPEECH_GATEWAY_CREDENTIAL_SECRET: "short-secret" });
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ConfigError);
      message = String(error);
    }
    expect(message).toMatch(/SPEECH_GATEWAY_ACCESS_CODE_HASHES/);
    expect(message).toMatch(/SPEECH_GATEWAY_CREDENTIAL_SECRET/);
    expect(message).not.toContain("my-plain-code");
    expect(message).not.toContain("short-secret");
  });

  it("allows dev-allow-all only as an explicit development flag", () => {
    expect(loadConfig({}).access.mode).toBe("grants");
    expect(loadConfig({ SPEECH_GATEWAY_DEV_ALLOW_ALL: "true" }).access.mode).toBe("dev-allow-all");
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS: "abcdefghijklmnopabcdefghijklmnop",
        SPEECH_GATEWAY_DEV_ALLOW_ALL: "true",
      }),
    ).toThrow(/SPEECH_GATEWAY_DEV_ALLOW_ALL/);
    const production: GatewayConfig = {
      host: "127.0.0.1",
      port: 0,
      production: true,
      provider: "fake",
      deepgram: null,
      allowedExtensionIds: [],
      limits: DEFAULT_LIMITS,
      access: { ...DEFAULT_ACCESS, mode: "dev-allow-all" },
      tts: { enabled: false, maxRequestCharacters: 240, maxTotalCharacters: 50_000, maxRequestsPerMinute: 20 },
    };
    expect(() => createGatewayAccess(production, () => 0)).toThrow(/development-only/);
    expect(() => createGatewayAccess({ ...production, access: DEFAULT_ACCESS }, () => 0)).toThrow(/credential secret/);
  });
});

// ---- HTTP exchange -------------------------------------------------------------------------

describe("POST /v1/session-credentials (C-3)", () => {
  it("exchanges a valid code for a short-lived credential", async () => {
    const { h } = await grantsGateway({ credentialTtlMs: 60_000 });
    const response = await exchange(h, ` ${CODE} `, { origin: EXTENSION_ORIGIN });
    expect(response.statusCode).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = credentialExchangeResponseSchema.parse(response.json());
    expect(body.expiresAt).toBe(h.scheduler.now() + 60_000);
    expect(body.credential).not.toContain(CODE);
  });

  it("caps the credential at grant expiry", async () => {
    const start = 1_000_000; // FakeScheduler epoch
    const { h } = await grantsGateway({ credentialTtlMs: 60_000, grant: { ...DEFAULT_ACCESS.grant, expiresAt: start + 5_000 } });
    const body = credentialExchangeResponseSchema.parse((await exchange(h, CODE)).json());
    expect(body.expiresAt).toBe(start + 5_000);
    h.scheduler.advance(5_000);
    const expired = await exchange(h, CODE);
    expect(expired.statusCode).toBe(403);
    expect(credentialExchangeErrorSchema.parse(expired.json()).error.code).toBe("grant_expired");
  });

  it("rejects a wrong code, malformed bodies and web origins with typed errors", async () => {
    const { h } = await grantsGateway();
    const wrong = await exchange(h, "not-the-code");
    expect(wrong.statusCode).toBe(401);
    expect(credentialExchangeErrorSchema.parse(wrong.json()).error.code).toBe("invalid_access_code");
    for (const response of [
      await exchange(h, 42),
      await exchange(h, ""),
      await h.app.inject({ method: "POST", url: "/v1/session-credentials", headers: { "content-type": "application/json" }, payload: "{not json" }),
      await h.app.inject({ method: "POST", url: "/v1/session-credentials", headers: { "content-type": "application/json" }, payload: JSON.stringify({ accessCode: "x".repeat(2_000) }) }),
    ]) {
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.statusCode).toBeLessThan(500);
      expect(credentialExchangeErrorSchema.parse(response.json()).error.code).toBe("invalid_request");
      expect(response.body).not.toContain("not json");
    }
    const web = await exchange(h, CODE, { origin: "https://evil.example" });
    expect(web.statusCode).toBe(403);
    expect(credentialExchangeErrorSchema.parse(web.json()).error.code).toBe("origin_not_allowed");
  });

  it("rate-limits attempts per client address before checking the code", async () => {
    const { h } = await grantsGateway({ exchangeAttemptsPerMinute: 5, exchangeBurst: 5 });
    for (let i = 0; i < 5; i += 1) expect((await exchange(h, `guess-${i}`)).statusCode).toBe(401);
    const limited = await exchange(h, CODE);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBe("12");
    expect(credentialExchangeErrorSchema.parse(limited.json()).error.code).toBe("rate_limited");
    h.scheduler.advance(12_000);
    expect((await exchange(h, CODE)).statusCode).toBe(201);
  });

  it("is absent in dev-allow-all mode", async () => {
    harness = await startGateway({ access: { mode: "dev-allow-all" } });
    expect((await exchange(harness, CODE)).statusCode).toBe(404);
  });
});

// ---- Stream admission and quotas ------------------------------------------------------------

describe("stream admission with credentials (C-3, C-12)", () => {
  it("admits a stream with a valid credential", async () => {
    const { h, grantId } = await grantsGateway();
    const client = await connect(h.url);
    await client.ready({ credential: await credentialFor(h) });
    expect(usage(h, grantId).activeStreams).toBe(1);
  });

  it("rejects missing, tampered and expired credentials as unauthorized", async () => {
    const { h, grantId } = await grantsGateway({ credentialTtlMs: 60_000 });
    const credential = await credentialFor(h);
    const tampered = `${credential.slice(0, -3)}${credential.endsWith("AAA") ? "BBB" : "AAA"}`;
    for (const overrides of [{}, { credential: tampered }]) {
      const client = await connect(h.url);
      client.configure(overrides);
      expect(await client.end()).toMatchObject({ reason: { code: "unauthorized" } });
      expect((await client.closed).code).toBe(1008);
    }
    h.scheduler.advance(60_000);
    const late = await connect(h.url);
    late.configure({ credential });
    expect(await late.end()).toMatchObject({ reason: { code: "unauthorized", message: "The stream credential has expired." } });
    expect(usage(h, grantId).activeStreams).toBe(0);
    expect(h.logs.join("")).not.toContain(credential);
  });

  it("admits at most maxConcurrentStreams under parallel admissions and frees a slot after close", async () => {
    const { h, grantId } = await grantsGateway({ grant: { ...DEFAULT_ACCESS.grant, maxConcurrentStreams: 2 } });
    const credential = await credentialFor(h);
    const clients = await Promise.all(Array.from({ length: 5 }, () => connect(h.url)));
    clients.forEach((client, index) => client.configure({ sessionId: `s-${index}`, credential }));
    const outcomes = await Promise.all(clients.map((client) => client.waitFor((m) => m.type === "stream.ready" || m.type === "stream.end")));
    const ready = clients.filter((_, index) => outcomes[index]?.type === "stream.ready");
    const rejected = outcomes.filter((m) => m.type === "stream.end");
    expect(ready).toHaveLength(2);
    expect(rejected).toHaveLength(3);
    expect(rejected.every((m) => m.type === "stream.end" && m.reason.code === "concurrency_limit")).toBe(true);
    expect(usage(h, grantId).activeStreams).toBe(2);

    const first = ready[0];
    if (first === undefined) throw new Error("unreachable");
    first.sendJson({ type: "stream.end", protocolVersion: 1, sessionId: outcomes[clients.indexOf(first)]?.sessionId, reason: { code: "client_stop" } });
    await first.closed;
    await until(() => usage(h, grantId).activeStreams === 1);
    const next = await connect(h.url);
    await next.ready({ sessionId: "s-next", credential });
    expect(usage(h, grantId).activeStreams).toBe(2);
  });

  it("ends a stream mid-way when received audio exhausts the quota, then rejects new streams and exchanges", async () => {
    const { h, grantId } = await grantsGateway({ grant: { ...DEFAULT_ACCESS.grant, audioQuotaMs: 1_000 } });
    const credential = await credentialFor(h);
    const client = await connect(h.url);
    await client.ready({ credential });
    const framesPerSecond = RATE / FRAME_SAMPLES; // 50 frames of 20 ms
    client.frames(framesPerSecond + 5);
    expect(await client.end()).toMatchObject({ reason: { code: "quota_exhausted" } });
    expect((await client.closed).code).toBe(1008);
    await until(() => usage(h, grantId).activeStreams === 0);
    expect(usage(h, grantId).usedAudioMs).toBe(1_000);

    const again = await connect(h.url);
    again.configure({ credential });
    expect(await again.end()).toMatchObject({ reason: { code: "quota_exhausted" } });
    const refused = await exchange(h, CODE);
    expect(refused.statusCode).toBe(403);
    expect(credentialExchangeErrorSchema.parse(refused.json()).error.code).toBe("quota_exhausted");
  });

  it("shares one quota across streams of the same grant", async () => {
    const { h, grantId } = await grantsGateway({ grant: { ...DEFAULT_ACCESS.grant, maxConcurrentStreams: 2, audioQuotaMs: 600 } });
    const credential = await credentialFor(h);
    const a = await connect(h.url);
    await a.ready({ sessionId: "a", credential });
    const b = await connect(h.url);
    await b.ready({ sessionId: "b", credential });
    for (let i = 0; i < 10; i += 1) {
      a.header(i, i * FRAME_SAMPLES, FRAME_SAMPLES, { sessionId: "a" });
      a.socket.send(new Uint8Array(FRAME_SAMPLES * 2));
      b.header(i, i * FRAME_SAMPLES, FRAME_SAMPLES, { sessionId: "b" });
      b.socket.send(new Uint8Array(FRAME_SAMPLES * 2));
    }
    await until(() => usage(h, grantId).usedAudioMs === 400);
    for (let i = 10; i < 20; i += 1) {
      a.header(i, i * FRAME_SAMPLES, FRAME_SAMPLES, { sessionId: "a" });
      a.socket.send(new Uint8Array(FRAME_SAMPLES * 2));
    }
    expect(await a.end()).toMatchObject({ reason: { code: "quota_exhausted" } });
    expect(usage(h, grantId).usedAudioMs).toBe(600);
  });

  it("releases grant capacity exactly once on disconnect, idle timeout and provider error", async () => {
    const { h, grantId } = await grantsGateway({ grant: { ...DEFAULT_ACCESS.grant, maxConcurrentStreams: 1 } });
    const credential = await credentialFor(h);

    const dropped = await connect(h.url);
    await dropped.ready({ credential });
    dropped.socket.terminate();
    await until(() => usage(h, grantId).activeStreams === 0);

    const idle = await connect(h.url);
    await idle.ready({ credential });
    h.scheduler.advance(DEFAULT_LIMITS.idleTimeoutMs);
    expect(await idle.end()).toMatchObject({ reason: { code: "idle_timeout" } });
    await until(() => usage(h, grantId).activeStreams === 0);

    const after = await connect(h.url);
    await after.ready({ credential });
    expect(usage(h, grantId).activeStreams).toBe(1);
    after.socket.terminate();
    await until(() => usage(h, grantId).activeStreams === 0);
    // Repeated ends never push the counter below zero.
    expect(usage(h, grantId).activeStreams).toBe(0);
    await Promise.all(h.sessions.map((session) => session.ended));
    expect(usage(h, grantId).activeStreams).toBe(0);
  });

  it("releases grant capacity when the provider fails mid-stream", async () => {
    const hash = await hashAccessCode(CODE, FAST);
    harness = await startGateway({
      access: { accessCodeHashes: [hash], credentialSecret: SECRET },
      fake: { failAfterSeconds: 0.1 },
    });
    const h = harness;
    const grantId = grantIdFor(hash);
    const client = await connect(h.url);
    await client.ready({ credential: await credentialFor(h) });
    client.frames(10);
    expect(await client.end()).toMatchObject({ reason: { code: "provider_error" } });
    await until(() => usage(h, grantId).activeStreams === 0);
  });

  it("ends a live stream when its grant expires", async () => {
    const start = 1_000_000;
    const { h, grantId } = await grantsGateway({
      credentialTtlMs: 60_000,
      grant: { ...DEFAULT_ACCESS.grant, expiresAt: start + 20_000 },
    });
    const client = await connect(h.url);
    await client.ready({ credential: await credentialFor(h) });
    // Audio every 10 s keeps the idle timer (15 s) from ending the stream; only grant expiry can.
    client.frames(1);
    await until(() => h.sessions[0]?.phase === "ready" && usage(h, grantId).usedAudioMs > 0);
    h.scheduler.advance(10_000);
    client.frames(1, 1, FRAME_SAMPLES);
    await until(() => usage(h, grantId).usedAudioMs >= 40);
    h.scheduler.advance(10_000);
    expect(await client.end()).toMatchObject({ reason: { code: "session_duration_exceeded" } });
    await until(() => usage(h, grantId).activeStreams === 0);
  });

  it("never logs access codes, hashes or credentials", async () => {
    const { h, hash } = await grantsGateway();
    await exchange(h, "wrong-code-value");
    const credential = await credentialFor(h);
    const client = await connect(h.url);
    await client.ready({ credential });
    client.frames(5);
    client.socket.terminate();
    await until(() => h.sessions[0]?.phase === "ended");
    const logs = h.logs.join("");
    expect(logs).toContain("credential exchange");
    for (const secret of [CODE, "wrong-code-value", hash, credential, SECRET]) expect(logs).not.toContain(secret);
  });
});

describe("public demo grant (SPEECH_GATEWAY_PUBLIC_DEMO; Captions judge build)", () => {
  async function publicGateway(access: Partial<AccessConfig> = {}): Promise<Harness> {
    harness = await startGateway({ access: { publicDemo: true, accessCodeHashes: [], credentialSecret: SECRET, ...access } });
    return harness;
  }
  const EXTENSION = { origin: EXTENSION_ORIGIN };

  it("exchanges the public-demo word for a credential only for an allowed extension origin", async () => {
    const h = await publicGateway();
    const ok = await exchange(h, "public-demo", EXTENSION);
    expect(ok.statusCode).toBe(201);
    expect(credentialExchangeResponseSchema.parse(ok.json()).credential.length).toBeGreaterThan(20);
    // No Origin (curl, scripts) and web origins are refused before any grant is touched.
    expect((await exchange(h, "public-demo")).statusCode).toBe(403);
    expect((await exchange(h, "public-demo", { origin: "https://evil.example" })).statusCode).toBe(403);
  });

  it("is off by default: the word is just a wrong code when publicDemo is false", async () => {
    const { h } = await grantsGateway();
    const response = await exchange(h, "public-demo", EXTENSION);
    expect(response.statusCode).toBe(401);
    expect(credentialExchangeErrorSchema.parse(response.json()).error.code).toBe("invalid_access_code");
  });

  it("lets a public credential stream, and caps the shared grant by its concurrency and audio quota", async () => {
    const h = await publicGateway({ grant: { ...DEFAULT_ACCESS.grant, maxConcurrentStreams: 1, audioQuotaMs: 5_000 } });
    const credential = credentialExchangeResponseSchema.parse((await exchange(h, "public-demo", EXTENSION)).json()).credential;
    const first = await connect(h.url);
    await first.ready({ credential });
    // A second stream on the same shared grant is refused while the first is live.
    const second = await connect(h.url);
    second.configure({ credential });
    expect((await second.end()).reason.code).toBe("concurrency_limit");
    // The shared audio quota ends the first stream once received audio reaches it.
    first.frames(Math.ceil((5_000 / 1000) * (RATE / FRAME_SAMPLES)) + 2);
    expect((await first.end()).reason.code).toBe("quota_exhausted");
  });

  it("still accepts configured access codes next to the public grant", async () => {
    const hash = await hashAccessCode(CODE, FAST);
    const h = await publicGateway({ accessCodeHashes: [hash] });
    expect((await exchange(h, CODE, EXTENSION)).statusCode).toBe(201);
    expect((await exchange(h, "public-demo", EXTENSION)).statusCode).toBe(201);
    expect((await exchange(h, "wrong-code", EXTENSION)).statusCode).toBe(401);
  });

  it("loads from the environment, and production no longer requires hashes only when it is on", () => {
    const base = {
      NODE_ENV: "production",
      SPEECH_PROVIDER: "fake",
      SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER: "true",
      SPEECH_GATEWAY_ALLOWED_EXTENSION_IDS: "abcdefghijklmnopabcdefghijklmnop",
      SPEECH_GATEWAY_CREDENTIAL_SECRET: SECRET,
    };
    expect(() => loadConfig(base)).toThrow(/SPEECH_GATEWAY_ACCESS_CODE_HASHES/);
    expect(loadConfig({ ...base, SPEECH_GATEWAY_PUBLIC_DEMO: "true" }).access.publicDemo).toBe(true);
    expect(loadConfig({ SPEECH_GATEWAY_PORT: "" }).access.publicDemo).toBe(false);
  });
});
