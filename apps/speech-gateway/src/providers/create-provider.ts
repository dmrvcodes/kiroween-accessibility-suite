import type { ProviderName } from "../config";
import { createFakeSpeechProvider } from "./fake-provider";
import type { SpeechProvider } from "./speech-provider";

/** Selects the configured provider adapter. Task 7 adds the first real provider. */
export function createSpeechProvider(name: ProviderName): SpeechProvider {
  switch (name) {
    case "fake":
      return createFakeSpeechProvider();
  }
}
