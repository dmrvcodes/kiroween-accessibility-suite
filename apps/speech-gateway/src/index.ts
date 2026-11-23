/**
 * Speech gateway entry point. `pnpm dev:gateway` runs this with the deterministic fake
 * provider (`SPEECH_PROVIDER=fake`, the default) on ws://127.0.0.1:8787/stream.
 */
import { createDevAllowAllAuthorizer } from "./auth/stream-authorizer";
import { loadConfig } from "./config";
import { createSpeechProvider } from "./providers/create-provider";
import { buildServer, HEALTH_PATH, STREAM_PATH } from "./server";

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  // Task 6 replaces this with the grant authorizer; the dev authorizer refuses production.
  const authorizer = createDevAllowAllAuthorizer({ production: config.production });
  const provider = createSpeechProvider(config.provider);
  const app = await buildServer({ config, provider, authorizer, logger: { level: config.production ? "info" : "debug" } });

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
      authorizer: "dev-allow-all",
    },
    "speech gateway ready",
  );
}

main().catch((error: unknown) => {
  // ConfigError messages name variables, never values.
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : "Speech gateway failed to start.");
  process.exit(1);
});
