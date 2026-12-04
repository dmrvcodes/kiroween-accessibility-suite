import { isReaderCloudVoiceId, type ReaderCloudVoiceId } from "@accessibility/core/tts";
import type { Secret } from "../../secret";

const SPEAK_URL = "https://api.deepgram.com/v1/speak";
const MAX_AUDIO_BYTES = 1_000_000;

export class TtsProviderError extends Error {
  override readonly name = "TtsProviderError";
}

export interface TtsSynthesizer {
  synthesize(text: string, voice: ReaderCloudVoiceId): Promise<Uint8Array>;
}

export function createDeepgramTtsSynthesizer(apiKey: Secret, fetcher: typeof fetch = fetch): TtsSynthesizer {
  return {
    async synthesize(text, voice) {
      if (!isReaderCloudVoiceId(voice)) throw new TtsProviderError("Unsupported voice");
      let response: Response;
      try {
        response = await fetcher(`${SPEAK_URL}?model=${encodeURIComponent(voice)}&encoding=mp3`, {
          method: "POST",
          headers: { authorization: `Token ${apiKey.reveal()}`, "content-type": "application/json" },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(12_000),
          redirect: "error",
        });
      } catch {
        throw new TtsProviderError("TTS provider unavailable");
      }
      if (!response.ok || !response.headers.get("content-type")?.includes("audio/")) {
        throw new TtsProviderError("TTS provider rejected the request");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_AUDIO_BYTES) throw new TtsProviderError("TTS provider returned invalid audio");
      return bytes;
    },
  };
}
