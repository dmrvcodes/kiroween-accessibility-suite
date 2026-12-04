/** Optional Deepgram voices. The browser never receives a provider key. */
import { READER_CLOUD_VOICES, TTS_GATEWAY_PATH, isReaderCloudVoiceId } from "@accessibility/core/tts";
import { CREDENTIAL_EXCHANGE_PATH, credentialExchangeResponseSchema } from "@accessibility/core/speech-protocol";
import type { SpeechSynthesisPort, SpeechVoice, UtteranceHandlers, UtteranceRequest } from "./speech-port";

const MAX_AUDIO_BYTES = 1_000_000;
export const cloudVoiceUri = (model: string): string => `kiroween:cloud:${model}`;

const cloudVoices: readonly SpeechVoice[] = READER_CLOUD_VOICES.map((voice) => Object.freeze({
  voiceURI: cloudVoiceUri(voice.id),
  name: `${voice.name} — ${voice.character}`,
  lang: "en-US",
  localService: false,
  isDefault: false,
}));

export interface CloudSpeechEnvironment {
  readonly fetcher?: typeof fetch;
  readonly makeAudio?: (url: string) => HTMLAudioElement;
  readonly createObjectUrl?: (blob: Blob) => string;
  readonly revokeObjectUrl?: (url: string) => void;
}

export function createCloudSpeechPort(
  local: SpeechSynthesisPort | null,
  gatewayBaseUrl: string,
  environment: CloudSpeechEnvironment = {},
): SpeechSynthesisPort {
  const base = new URL(gatewayBaseUrl);
  if (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1")) {
    throw new Error("The TTS gateway must use HTTPS or local loopback HTTP");
  }
  const fetcher = environment.fetcher ?? fetch;
  const makeAudio = environment.makeAudio ?? ((url: string) => new Audio(url));
  const createObjectUrl = environment.createObjectUrl ?? URL.createObjectURL;
  const revokeObjectUrl = environment.revokeObjectUrl ?? URL.revokeObjectURL;
  let current: { abort: AbortController; audio: HTMLAudioElement | null; url: string | null } | null = null;
  let credential: { value: string; expiresAt: number } | null = null;
  const getCredential = async (signal: AbortSignal): Promise<string> => {
    if (credential !== null && credential.expiresAt > Date.now() + 30_000) return credential.value;
    const response = await fetcher(new URL(CREDENTIAL_EXCHANGE_PATH, base), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accessCode: "public-demo" }),
      cache: "no-store", signal,
    });
    if (!response.ok) throw new Error("tts-access-unavailable");
    const parsed = credentialExchangeResponseSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error("tts-access-invalid");
    credential = { value: parsed.data.credential, expiresAt: parsed.data.expiresAt };
    return credential.value;
  };
  const release = (): void => {
    const session = current;
    current = null;
    if (session === null) return;
    session.abort.abort();
    session.audio?.pause();
    if (session.url !== null) revokeObjectUrl(session.url);
  };
  return {
    getVoices: () => [...(local?.getVoices() ?? []), ...cloudVoices],
    onVoicesChanged: (listener) => local?.onVoicesChanged(listener) ?? (() => undefined),
    speak(request: UtteranceRequest, handlers: UtteranceHandlers) {
      release();
      local?.cancel();
      const model = request.voiceURI.slice("kiroween:cloud:".length);
      if (!request.voiceURI.startsWith("kiroween:cloud:")) {
        local?.speak(request, handlers);
        if (local === null) handlers.onError("voice-unavailable");
        return;
      }
      if (!isReaderCloudVoiceId(model)) {
        handlers.onError("voice-unavailable");
        return;
      }
      const session = { abort: new AbortController(), audio: null as HTMLAudioElement | null, url: null as string | null };
      current = session;
      void (async () => {
        try {
          const token = await getCredential(session.abort.signal);
          const response = await fetcher(new URL(TTS_GATEWAY_PATH, base), {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: JSON.stringify({ text: request.text, voice: model }),
            cache: "no-store",
            signal: session.abort.signal,
          });
          if (!response.ok || !response.headers.get("content-type")?.includes("audio/")) throw new Error("tts-unavailable");
          const blob = await response.blob();
          if (blob.size === 0 || blob.size > MAX_AUDIO_BYTES) throw new Error("tts-invalid-audio");
          if (current !== session) return;
          session.url = createObjectUrl(blob);
          session.audio = makeAudio(session.url);
          session.audio.playbackRate = request.rate;
          session.audio.onended = () => {
            if (current !== session) return;
            release();
            handlers.onEnd();
          };
          session.audio.onerror = () => {
            if (current !== session) return;
            release();
            handlers.onError("tts-playback-failed");
          };
          await session.audio.play();
        } catch (error: unknown) {
          if (current !== session) return;
          release();
          handlers.onError(error instanceof Error && error.message === "tts-invalid-audio" ? "tts-invalid-audio" : "tts-unavailable");
        }
      })();
    },
    cancel() {
      release();
      local?.cancel();
    },
  };
}
