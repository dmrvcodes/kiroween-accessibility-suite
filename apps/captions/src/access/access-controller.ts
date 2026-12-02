/**
 * Owns caption access in the service worker (C-1, C-3).
 *
 * - `submit(code)`: exchanges the access code once. On success only the credential and its
 *   expiry are stored (session storage); the code is not kept anywhere.
 * - `credentialForStream()`: the credential for a new stream, or null when the user must enter
 *   the code again (missing or expired). The session coordinator calls it before capture starts.
 * - `credentialRejected()`: the gateway refused the credential, so it is discarded and the panel
 *   asks for the code again.
 * - Gateway wake (Task 15.c): with `ensureGateway`, `submit` first waits for the gateway's health
 *   check and publishes `{ status: "exchanging", waking: true }` while a sleeping gateway starts.
 *   If the gateway does not answer, the code is not sent and the reason is `gateway_unreachable`;
 *   the panel keeps the typed code, so a retry is one Unlock activation.
 * Views published to the panel never contain the code or the credential.
 */
import type { AccessFailureCode, AccessView } from "./access-state";
import { INITIAL_ACCESS_VIEW } from "./access-state";
import type { ExchangeOutcome } from "./credential-exchange-client";
import type { CredentialRead, CredentialStore } from "./credential-store";

export interface AccessControllerDeps {
  readonly store: CredentialStore;
  exchange(accessCode: string): Promise<ExchangeOutcome>;
  publish(view: AccessView): void;
  /** Local diagnostics; never receives the code or the credential. */
  report(error: unknown): void;
  /**
   * Resolves true once the gateway answers its health check, false when it does not within the
   * wake budget. Calls `onWaking` when the first check fails. Absent: no wait.
   */
  ensureGateway?: ((onWaking: () => void) => Promise<boolean>) | undefined;
}

export class AccessController {
  readonly #deps: AccessControllerDeps;
  #view: AccessView = INITIAL_ACCESS_VIEW;

  constructor(deps: AccessControllerDeps) {
    this.#deps = deps;
  }

  get view(): AccessView {
    return this.#view;
  }

  /** Re-reads storage (e.g. when a panel connects or after a service-worker restart). */
  async refresh(): Promise<AccessView> {
    if (this.#view.status === "exchanging") return this.#view;
    const read = await this.#readSafely();
    if (read.kind === "valid") this.#set({ status: "ready", expiresAt: read.value.expiresAt });
    else if (read.kind === "expired") this.#set({ status: "none", reason: "credential_expired" });
    else if (read.kind === "unavailable") this.#set({ status: "none", reason: "access_initialization_failed" });
    else if (this.#view.status === "ready") this.#set({ status: "none", reason: "credential_expired" });
    return this.#view;
  }

  async submit(accessCode: string): Promise<void> {
    if (this.#view.status === "exchanging") return;
    this.#set({ status: "exchanging" });
    if (!(await this.#gatewayAnswers())) {
      this.#deps.report(new Error("The caption service did not answer its health check within the wake budget."));
      this.#set({ status: "none", reason: "gateway_unreachable" });
      return;
    }
    let outcome: ExchangeOutcome;
    try {
      outcome = await this.#deps.exchange(accessCode);
    } catch (error: unknown) {
      this.#deps.report(error);
      outcome = { ok: false, code: "gateway_unreachable", diagnostic: "Credential exchange failed." };
    }
    if (!outcome.ok) {
      this.#deps.report(new Error(outcome.diagnostic));
      this.#set({ status: "none", reason: outcome.code });
      return;
    }
    try {
      await this.#deps.store.save({ credential: outcome.credential, expiresAt: outcome.expiresAt });
    } catch (error: unknown) {
      this.#deps.report(new Error(`Could not store the stream credential (${error instanceof Error ? error.name : "unknown"}).`));
      this.#set({ status: "none", reason: "access_initialization_failed" });
      return;
    }
    this.#set({ status: "ready", expiresAt: outcome.expiresAt });
  }

  async credentialForStream(): Promise<string | null> {
    const read = await this.#readSafely();
    if (read.kind === "valid") {
      if (this.#view.status !== "ready" || this.#view.expiresAt !== read.value.expiresAt) {
        this.#set({ status: "ready", expiresAt: read.value.expiresAt });
      }
      return read.value.credential;
    }
    if (this.#view.status !== "exchanging") {
      const reason =
        read.kind === "expired"
          ? "credential_expired"
          : read.kind === "unavailable"
            ? "access_initialization_failed"
            : this.#reasonOrNull();
      this.#set({ status: "none", reason });
    }
    return null;
  }

  async credentialRejected(): Promise<void> {
    try {
      await this.#deps.store.clear();
    } catch (error: unknown) {
      this.#deps.report(error);
    }
    if (this.#view.status !== "exchanging") this.#set({ status: "none", reason: "credential_rejected" });
  }

  /** Waits for a sleeping gateway before the single exchange (Task 15.c). True without `ensureGateway`. */
  async #gatewayAnswers(): Promise<boolean> {
    if (this.#deps.ensureGateway === undefined) return true;
    let answered: boolean;
    try {
      answered = await this.#deps.ensureGateway(() => {
        if (this.#view.status === "exchanging" && this.#view.waking !== true) this.#set({ status: "exchanging", waking: true });
      });
    } catch (error: unknown) {
      this.#deps.report(error);
      answered = false;
    }
    // Awake now: the status goes back to checking the code while the exchange runs.
    if (answered && this.#view.status === "exchanging" && this.#view.waking === true) this.#set({ status: "exchanging" });
    return answered;
  }

  async #readSafely(): Promise<CredentialRead> {
    try {
      return await this.#deps.store.read();
    } catch (error: unknown) {
      this.#deps.report(error);
      return { kind: "unavailable" };
    }
  }

  #reasonOrNull(): AccessFailureCode | null {
    return this.#view.status === "none" ? this.#view.reason : null;
  }

  #set(view: AccessView): void {
    this.#view = view;
    this.#deps.publish(view);
  }
}
