import type { GatewayConfig } from "../config";
import type { Scheduler } from "../sessions/scheduler";
import { createDeepgramProvider } from "./deepgram/deepgram-provider";
import { createFakeSpeechProvider } from "./fake-provider";
import type { SpeechProvider } from "./speech-provider";

/** Selects the configured provider adapter. */
export function createSpeechProvider(config: Pick<GatewayConfig, "provider" | "deepgram">, scheduler: Scheduler): SpeechProvider {
  switch (config.provider) {
    case "fake":
      return createFakeSpeechProvider();
    case "deepgram":
      if (config.deepgram === null) throw new Error("Deepgram settings are missing (DEEPGRAM_API_KEY).");
      return createDeepgramProvider({ apiKey: config.deepgram.apiKey, model: config.deepgram.model, scheduler });
  }
}
