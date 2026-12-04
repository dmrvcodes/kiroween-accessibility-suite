/**
 * Speech gateway entry point. `pnpm dev:gateway` runs this with the deterministic fake
 * provider (`SPEECH_PROVIDER=fake`, the default) on ws://127.0.0.1:8787/stream, admitting
 * streams with credentials exchanged at POST /v1/session-credentials.
 * `SPEECH_PROVIDER=deepgram` with `DEEPGRAM_API_KEY` selects the Deepgram adapter.
 */
import { CREDENTIAL_EXCHANGE_PATH } from "@accessibility/core/speech-protocol";
import { createGatewayAccess } from "./auth/create-access";
import { loadConfig } from "./config";
import { createSpeechProvider } from "./providers/create-provider";
import { createDeepgramTtsSynthesizer } from "./providers/deepgram/tts";
import { systemScheduler } from "./sessions/scheduler";
import { buildServer, HEALTH_PATH, STREAM_PATH } from "./server";

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const access = createGatewayAccess(config, () => systemScheduler.now());
  const provider = createSpeechProvider(config, systemScheduler);
  const app = await buildServer({
    config,
    provider,
    authorizer: access.authorizer,
    credentials: access.credentials,
    scheduler: systemScheduler,
    logger: { level: config.production ? "info" : "debug" },
    ttsSynthesizer: config.tts.enabled && config.deepgram !== null ? createDeepgramTtsSynthesizer(config.deepgram.apiKey) : null,
  });

  const stop = (signal: string): void => {
    app.log.info({ signal }, "shutting down");
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error({ error: error instanceof Error ? error.name : "unknown" }, "shutdown failed");
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));

  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    {
      provider: provider.name,
      stream: STREAM_PATH,
      health: HEALTH_PATH,
      originPolicy: config.allowedExtensionIds.length === 0 ? "any-extension (development)" : "configured-extension-ids",
      authorizer: access.mode,
      // Counts and flags only; never codes, hashes, secrets or credentials.
      ...(access.mode === "grants"
        ? {
            credentials: CREDENTIAL_EXCHANGE_PATH,
            grants: config.access.accessCodeHashes.length + (config.access.publicDemo ? 1 : 0),
            publicDemo: config.access.publicDemo === true,
            credentialSecret: access.ephemeralSecret ? "random-per-process" : "configured",
          }
        : {}),
    },
    "speech gateway ready",
  );
  if (access.mode === "grants" && config.access.accessCodeHashes.length === 0 && !config.access.publicDemo) {
    app.log.warn("no access codes configured: every credential exchange will be rejected (see README, hash-code)");
  }
  if (config.production && config.provider === "fake") {
    app.log.warn("SPEECH_GATEWAY_ALLOW_FAKE_PROVIDER=true: production gateway serves scripted captions, not speech recognition");
  }
  if (access.mode === "dev-allow-all") {
    app.log.warn("SPEECH_GATEWAY_DEV_ALLOW_ALL=true: streams are admitted without credentials (development only)");
  }
}

main().catch((error: unknown) => {
  // ConfigError messages name variables, never values.
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : "Speech gateway failed to start.");
  process.exit(1);
});
