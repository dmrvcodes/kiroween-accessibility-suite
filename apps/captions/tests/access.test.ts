/**
 * Caption access (Captions Task 6; C-1, C-3, C-12): credential exchange response validation,
 * session-storage handling, the access controller, runtime message validation and the
 * user-facing messages for typed access and gateway failures.
 */
import { GATEWAY_END_CODES } from "@accessibility/core/speech-protocol";
import { describe, expect, it } from "vitest";
import { AccessController } from "../src/access/access-controller";
import { ACCESS_FAILURE_CODES, type AccessView } from "../src/access/access-state";
import { exchangeAccessCode, type FetchLike } from "../src/access/credential-exchange-client";
import {
  CREDENTIAL_EXPIRY_MARGIN_MS,
  CREDENTIAL_STORAGE_KEY,
  CredentialStore,
  type KeyValueArea,
} from "../src/access/credential-store";
import { accessFailureText, accessFieldError, accessStatusText, hasAccess } from "../src/captions/access-view";
import { statusText, terminalNotice } from "../src/captions/session-view";
import type { SessionState } from "../src/session/session-state";
import { GATEWAY_CREDENTIALS_URL, GATEWAY_HOST_PERMISSION, GATEWAY_STREAM_URL, gatewayStreamUrl } from "../src/config";
import { failureCodeForEnd } from "../src/offscreen/gateway-connection";
import { FAILURE_CODES } from "../src/protocol/common";
import { panelCommandSchema, panelEventSchema } from "../src/protocol/runtime-messages";

const CODE = "invited-access-code";
const CREDENTIAL = "sc1.payload.signature-secret";

function respond(status: number, body: unknown): FetchLike {
  return async () => ({ status, json: async () => body });
}

const exchangeWith = (fetch: FetchLike) => exchangeAccessCode({ url: "http://gw/v1/session-credentials", fetch, timeoutMs: 1_000 }, CODE);

class MemoryArea implements KeyValueArea {
  readonly items = new Map<string, unknown>();
  async get(key: string): Promise<Record<string, unknown>> {
    return this.items.has(key) ? { [key]: this.items.get(key) } : {};
  }
  async set(items: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(items)) this.items.set(key, value);
  }
  async remove(key: string): Promise<void> {
    this.items.delete(key);
  }
}

describe("gateway location", () => {
  it("derives the stream URL, exchange URL and the single host permission from one base URL", () => {
    expect(GATEWAY_STREAM_URL).toBe("ws://127.0.0.1:8787/stream");
    expect(GATEWAY_CREDENTIALS_URL).toBe("http://127.0.0.1:8787/v1/session-credentials");
    expect(GATEWAY_HOST_PERMISSION).toBe("http://127.0.0.1:8787/*");
    expect(gatewayStreamUrl("https://gateway.example")).toBe("wss://gateway.example/stream");
    expect(() => gatewayStreamUrl("ftp://gateway.example")).toThrow(RangeError);
  });
});

describe("exchangeAccessCode (C-3)", () => {
  it("POSTs the code as JSON and accepts a schema-valid credential response", async () => {
    const calls: { url: string; body: string; method: string }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, body: init.body, method: init.method });
      return { status: 201, json: async () => ({ protocolVersion: 1, credential: CREDENTIAL, expiresAt: 5_000 }) };
    };
    expect(await exchangeWith(fetch)).toEqual({ ok: true, credential: CREDENTIAL, expiresAt: 5_000 });
    expect(calls).toEqual([{ url: "http://gw/v1/session-credentials", method: "POST", body: JSON.stringify({ accessCode: CODE }) }]);
  });

  it("rejects responses that do not match the credential schema", async () => {
    for (const body of [
      { protocolVersion: 2, credential: CREDENTIAL, expiresAt: 5_000 },
      { protocolVersion: 1, credential: "", expiresAt: 5_000 },
      { protocolVersion: 1, credential: CREDENTIAL, expiresAt: "soon" },
      { protocolVersion: 1, credential: "x".repeat(5_000), expiresAt: 5_000 },
      null,
    ]) {
      expect(await exchangeWith(respond(201, body))).toMatchObject({ ok: false, code: "invalid_response" });
    }
  });

  it("maps typed gateway errors, network failures and non-JSON replies without leaking the code", async () => {
    const error = (code: string) => ({ error: { code, message: "m" } });
    const cases: [FetchLike, string][] = [
      [respond(401, error("invalid_access_code")), "invalid_access_code"],
      [respond(403, error("grant_expired")), "grant_expired"],
      [respond(403, error("quota_exhausted")), "quota_exhausted"],
      [respond(429, error("rate_limited")), "rate_limited"],
      [respond(400, error("invalid_request")), "exchange_rejected"],
      [respond(403, error("origin_not_allowed")), "exchange_rejected"],
      [respond(500, { unexpected: true }), "invalid_response"],
      [async () => Promise.reject(new TypeError("Failed to fetch")), "gateway_unreachable"],
      [async () => ({ status: 502, json: () => Promise.reject(new SyntaxError("Unexpected token")) }), "invalid_response"],
    ];
    for (const [fetch, code] of cases) {
      const outcome = await exchangeWith(fetch);
      expect(outcome).toMatchObject({ ok: false, code });
      if (!outcome.ok) expect(outcome.diagnostic).not.toContain(CODE);
    }
  });
});

describe("CredentialStore (C-3, C-12)", () => {
  it("returns a stored credential, and removes expired or malformed values", async () => {
    let now = 0;
    const area = new MemoryArea();
    const store = new CredentialStore(area, () => now);
    expect(await store.read()).toEqual({ kind: "missing" });
    await store.save({ credential: CREDENTIAL, expiresAt: 100_000 });
    expect(await store.read()).toEqual({ kind: "valid", value: { credential: CREDENTIAL, expiresAt: 100_000 } });
    now = 100_000 - CREDENTIAL_EXPIRY_MARGIN_MS;
    expect(await store.read()).toEqual({ kind: "expired" });
    expect(area.items.size).toBe(0);
    area.items.set(CREDENTIAL_STORAGE_KEY, { credential: 42 });
    expect(await store.read()).toEqual({ kind: "missing" });
    expect(area.items.size).toBe(0);
  });
});

describe("AccessController (C-1, C-3)", () => {
  function setup(exchange: () => Promise<Awaited<ReturnType<typeof exchangeAccessCode>>>) {
    let now = 0;
    const area = new MemoryArea();
    const views: AccessView[] = [];
    const reported: unknown[] = [];
    const controller = new AccessController({
      store: new CredentialStore(area, () => now),
      exchange,
      publish: (view) => views.push(view),
      report: (error) => reported.push(error),
    });
    return { controller, area, views, reported, advance: (ms: number) => (now += ms) };
  }

  it("stores only the credential after a successful exchange and never publishes code or credential", async () => {
    const t = setup(async () => ({ ok: true, credential: CREDENTIAL, expiresAt: 600_000 }));
    await t.controller.submit(CODE);
    // Without `ensureGateway` (Task 15.c) the exchange starts at once, with no waking state.
    expect(t.views).toEqual([{ status: "exchanging" }, { status: "ready", expiresAt: 600_000 }]);
    expect([...t.area.items.values()]).toEqual([{ credential: CREDENTIAL, expiresAt: 600_000 }]);
    expect(JSON.stringify([...t.area.items.entries()])).not.toContain(CODE);
    expect(await t.controller.credentialForStream()).toBe(CREDENTIAL);
    const published = JSON.stringify(t.views);
    expect(published).not.toContain(CODE);
    expect(published).not.toContain(CREDENTIAL);
  });

  it("reports a typed reason when the exchange fails, without storing anything", async () => {
    const t = setup(async () => ({ ok: false, code: "invalid_access_code", diagnostic: "HTTP 401" }));
    await t.controller.submit(CODE);
    expect(t.controller.view).toEqual({ status: "none", reason: "invalid_access_code" });
    expect(t.area.items.size).toBe(0);
    expect(t.reported.map(String).join("")).not.toContain(CODE);
  });

  it("turns storage initialization failures into a terminal locked state", async () => {
    const views: AccessView[] = [];
    const reported: unknown[] = [];
    const unavailable: KeyValueArea = {
      get: () => Promise.reject(new Error("session storage unavailable")),
      set: () => Promise.reject(new Error("session storage unavailable")),
      remove: () => Promise.reject(new Error("session storage unavailable")),
    };
    const controller = new AccessController({
      store: new CredentialStore(unavailable, () => 0),
      exchange: async () => ({ ok: true, credential: CREDENTIAL, expiresAt: 600_000 }),
      publish: (view) => views.push(view),
      report: (error) => reported.push(error),
    });

    expect(await controller.refresh()).toEqual({ status: "none", reason: "access_initialization_failed" });
    expect(views).toEqual([{ status: "none", reason: "access_initialization_failed" }]);
    expect(reported).toHaveLength(1);

    await controller.submit(CODE);
    expect(controller.view).toEqual({ status: "none", reason: "access_initialization_failed" });
    expect(JSON.stringify(views)).not.toContain(CODE);
    expect(JSON.stringify(views)).not.toContain(CREDENTIAL);
  });

  describe("gateway wake before the exchange (Task 15.c)", () => {
    function wakeSetup(ensureGateway: (onWaking: () => void) => Promise<boolean>) {
      const area = new MemoryArea();
      const views: AccessView[] = [];
      const reported: unknown[] = [];
      let exchanges = 0;
      const controller = new AccessController({
        store: new CredentialStore(area, () => 0),
        exchange: async () => {
          exchanges += 1;
          return { ok: true, credential: CREDENTIAL, expiresAt: 600_000 };
        },
        publish: (view) => views.push(view),
        report: (error) => reported.push(error),
        ensureGateway,
      });
      return { controller, area, views, reported, exchanges: () => exchanges };
    }

    it("exchanges exactly once after a sleeping service answers, showing that it is starting", async () => {
      const t = wakeSetup(async (onWaking) => {
        onWaking();
        onWaking();
        return true;
      });
      await t.controller.submit(CODE);
      expect(t.exchanges()).toBe(1);
      expect(t.views).toEqual([
        { status: "exchanging" },
        { status: "exchanging", waking: true },
        { status: "exchanging" },
        { status: "ready", expiresAt: 600_000 },
      ]);
    });

    it("does not exchange the code when the service does not answer, and asks to unlock again", async () => {
      for (const ensureGateway of [
        async (onWaking: () => void) => {
          onWaking();
          return false;
        },
        () => Promise.reject(new Error("wake loop failed")),
      ]) {
        const t = wakeSetup(ensureGateway);
        await t.controller.submit(CODE);
        expect(t.exchanges()).toBe(0);
        expect(t.controller.view).toEqual({ status: "none", reason: "gateway_unreachable" });
        expect(t.area.items.size).toBe(0);
        expect(t.reported.length).toBeGreaterThan(0);
        expect(t.reported.map(String).join("")).not.toContain(CODE);
      }
    });

    it("ignores a second Unlock while waiting for the service", async () => {
      let answer!: (value: boolean) => void;
      const t = wakeSetup(
        (onWaking) =>
          new Promise<boolean>((resolve) => {
            onWaking();
            answer = resolve;
          }),
      );
      const first = t.controller.submit(CODE);
      await t.controller.submit(CODE);
      expect(t.controller.view).toEqual({ status: "exchanging", waking: true });
      answer(true);
      await first;
      expect(t.exchanges()).toBe(1);
    });
  });

  it("asks for the code again when the credential expires or the gateway rejects it", async () => {
    const t = setup(async () => ({ ok: true, credential: CREDENTIAL, expiresAt: 600_000 }));
    await t.controller.submit(CODE);
    t.advance(600_000);
    expect(await t.controller.credentialForStream()).toBeNull();
    expect(t.controller.view).toEqual({ status: "none", reason: "credential_expired" });

    await t.controller.submit(CODE); // expiresAt 600_000 is already past: stored, but not usable
    expect(await t.controller.refresh()).toEqual({ status: "none", reason: "credential_expired" });

    const fresh = setup(async () => ({ ok: true, credential: CREDENTIAL, expiresAt: 600_000 }));
    await fresh.controller.submit(CODE);
    await fresh.controller.credentialRejected();
    expect(fresh.area.items.size).toBe(0);
    expect(fresh.controller.view).toEqual({ status: "none", reason: "credential_rejected" });
    expect(await fresh.controller.credentialForStream()).toBeNull();
  });
});

describe("panel access messages are validated (C-3)", () => {
  it("accepts panel initialization, a bounded access code and access snapshots without secrets", () => {
    expect(panelCommandSchema.safeParse({ type: "panel.initialize", protocolVersion: 1, reason: "open" }).success).toBe(true);
    expect(panelCommandSchema.safeParse({ type: "panel.initialize", protocolVersion: 1, reason: "reconnect" }).success).toBe(true);
    expect(panelCommandSchema.safeParse({ type: "panel.initialize", protocolVersion: 2, reason: "open" }).success).toBe(false);
    // The reason decides whether the worker pre-warms the gateway, so it is required (Task 15.c).
    expect(panelCommandSchema.safeParse({ type: "panel.initialize", protocolVersion: 1 }).success).toBe(false);
    expect(panelCommandSchema.safeParse({ type: "panel.initialize", protocolVersion: 1, reason: "restart" }).success).toBe(false);
    expect(panelCommandSchema.safeParse({ type: "access.submit", protocolVersion: 1, accessCode: CODE }).success).toBe(true);
    expect(panelCommandSchema.safeParse({ type: "access.submit", protocolVersion: 1, accessCode: "  " }).success).toBe(false);
    expect(panelCommandSchema.safeParse({ type: "access.submit", protocolVersion: 1, accessCode: "x".repeat(129) }).success).toBe(false);
    const parsed = panelEventSchema.parse({
      type: "access.snapshot",
      protocolVersion: 1,
      access: { status: "ready", expiresAt: 1_000, credential: CREDENTIAL },
    });
    expect(JSON.stringify(parsed)).not.toContain(CREDENTIAL);
    expect(panelEventSchema.safeParse({ type: "access.snapshot", protocolVersion: 1, access: { status: "none", reason: "bogus" } }).success).toBe(false);
  });

  it("accepts an optional boolean waking flag on the exchanging access state (Task 15.c)", () => {
    const snapshot = (access: unknown) => panelEventSchema.safeParse({ type: "access.snapshot", protocolVersion: 1, access });
    for (const access of [{ status: "exchanging" }, { status: "exchanging", waking: true }, { status: "exchanging", waking: false }]) {
      const parsed = snapshot(access);
      expect(parsed.success).toBe(true);
      expect(parsed.data).toEqual({ type: "access.snapshot", protocolVersion: 1, access });
    }
    for (const waking of ["yes", 1, null, {}]) expect(snapshot({ status: "exchanging", waking }).success).toBe(false);
  });
});

describe("user-facing access and gateway failure messages (C-3)", () => {
  it("maps typed gateway end codes to their own failure codes", () => {
    expect(failureCodeForEnd("unauthorized")).toBe("unauthorized");
    expect(failureCodeForEnd("quota_exhausted")).toBe("quota_exhausted");
    expect(failureCodeForEnd("concurrency_limit")).toBe("concurrency_limit");
    expect(failureCodeForEnd("server_busy")).toBe("gateway_busy");
    expect(failureCodeForEnd("unsupported_version")).toBe("protocol_mismatch");
    expect(failureCodeForEnd("idle_timeout")).toBe("socket_failed");
    for (const code of GATEWAY_END_CODES) expect(FAILURE_CODES).toContain(failureCodeForEnd(code));
  });

  it("gives every access and session failure a distinct actionable message", () => {
    const sessionTexts = FAILURE_CODES.map(
      (code) => terminalNotice({ kind: "error", failure: { code, diagnostic: "d" } })?.text ?? "",
    );
    const accessTexts = ACCESS_FAILURE_CODES.map(accessFailureText);
    for (const texts of [sessionTexts, accessTexts]) {
      expect(texts.every((text) => text.length > 20)).toBe(true);
      expect(new Set(texts).size).toBe(texts.length);
    }
    // Also distinct across the two sets, e.g. the two "may be starting" messages (Task 15.b).
    expect(new Set([...sessionTexts, ...accessTexts]).size).toBe(sessionTexts.length + accessTexts.length);
    expect(sessionTexts).toContain(terminalNotice({ kind: "error", failure: { code: "socket_failed", diagnostic: "" } })?.text);
    expect(accessTexts).toContain(accessFailureText("gateway_unreachable"));
    expect(terminalNotice({ kind: "error", failure: { code: "quota_exhausted", diagnostic: "" } })?.text).toMatch(/new code/);
    expect(terminalNotice({ kind: "error", failure: { code: "unauthorized", diagnostic: "" } })?.text).toMatch(/access code again/);
  });

  it("tells a hosted user to wait and unlock again when the caption service is unreachable (C-3)", () => {
    const text = accessFailureText("gateway_unreachable");
    expect(text).toMatch(/^Captions could not reach the caption service\./);
    expect(text).toMatch(/starting after a quiet period: wait a minute, then choose Unlock captions again\.$/);
    expect(text).not.toMatch(/local|running|enter the code/i); // the code stays in the field
    for (const code of ACCESS_FAILURE_CODES) expect(accessFailureText(code)).not.toMatch(/\blocal\b/i);
  });

  it("tells the user that the caption service is starting while Unlock waits (Task 15.c)", () => {
    const format = (ms: number) => `t${ms}`;
    expect(accessStatusText({ status: "exchanging", waking: true }, 0, format)).toBe(
      "Starting the caption service. This can take up to a minute.",
    );
    expect(accessStatusText({ status: "exchanging", waking: false }, 0, format)).toBe("Checking the access code.");
    expect(accessFieldError({ status: "exchanging", waking: true })).toBeNull();
  });

  it("says caption service, never gateway, and gives only advice a hosted user can follow (Task 15.c)", () => {
    const format = (ms: number) => `t${ms}`;
    const phases: SessionState[] = [
      { phase: "stopped", reason: null },
      { phase: "requesting", sessionId: "s", tabId: 1 },
      { phase: "requesting", sessionId: "s", tabId: 1, waking: true },
      { phase: "connecting", sessionId: "s", tabId: 1 },
      { phase: "streaming", sessionId: "s", tabId: 1 },
      { phase: "reconnecting", sessionId: "s", tabId: 1 },
      { phase: "stopping", sessionId: "s", tabId: 1, reason: { kind: "user_stop" } },
      { phase: "failed", sessionId: "s", tabId: 1, reason: { kind: "error", failure: { code: "socket_failed", diagnostic: "" } } },
    ];
    const accessViews: AccessView[] = [
      { status: "none", reason: null },
      { status: "exchanging" },
      { status: "exchanging", waking: true },
      { status: "ready", expiresAt: 10 },
      { status: "ready", expiresAt: 1 },
    ];
    const texts = [
      ...FAILURE_CODES.map((code) => terminalNotice({ kind: "error", failure: { code, diagnostic: "d" } })?.text ?? ""),
      ...(["tab_closed", "capture_ended"] as const).map((kind) => terminalNotice({ kind })?.text ?? ""),
      ...ACCESS_FAILURE_CODES.map(accessFailureText),
      ...phases.map(statusText),
      ...accessViews.map((view) => accessStatusText(view, 5, format)),
    ];
    for (const text of texts) {
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/gateway/i);
      expect(text).not.toMatch(/update the extension|check your network and|update Captions and/i);
    }
    expect(terminalNotice({ kind: "error", failure: { code: "protocol_mismatch", diagnostic: "" } })?.text).toMatch(
      /Update Captions to the latest version/,
    );
    expect(terminalNotice({ kind: "error", failure: { code: "reconnect_exhausted", diagnostic: "" } })?.text).toMatch(
      /Check your network, then choose Start captions/,
    );
    expect(accessFailureText("invalid_response")).toMatch(/if this repeats, update Captions\.$/);
  });

  it("describes access state in text and only marks real failures as field errors", () => {
    const format = (ms: number) => `t${ms}`;
    expect(accessStatusText({ status: "ready", expiresAt: 10 }, 5, format)).toBe("Caption access is active until t10.");
    expect(accessStatusText({ status: "ready", expiresAt: 10 }, 10, format)).toMatch(/expired/);
    expect(accessStatusText({ status: "exchanging" }, 0, format)).toBe("Checking the access code.");
    expect(accessStatusText({ status: "none", reason: null }, 0, format)).toBe("Enter your access code to use captions.");
    expect(hasAccess({ status: "ready", expiresAt: 10 }, 5)).toBe(true);
    expect(hasAccess({ status: "ready", expiresAt: 10 }, 10)).toBe(false);
    expect(hasAccess(null, 0)).toBe(false);
    expect(accessFieldError({ status: "none", reason: null })).toBeNull();
    expect(accessFieldError({ status: "none", reason: "rate_limited" })).toMatch(/Wait one minute/);
  });
});
