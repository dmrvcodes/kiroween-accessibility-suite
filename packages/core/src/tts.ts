/** Curated English voices for Reader's optional hosted read-aloud mode. */
export const TTS_GATEWAY_PATH = "/v1/tts";

export const READER_CLOUD_VOICES = [
  { id: "aura-2-helena-en", name: "Helena", character: "warm and natural" },
  { id: "aura-2-andromeda-en", name: "Andromeda", character: "expressive and relaxed" },
  { id: "aura-2-arcas-en", name: "Arcas", character: "smooth and clear" },
  { id: "aura-2-apollo-en", name: "Apollo", character: "confident and calm" },
] as const;

export type ReaderCloudVoiceId = (typeof READER_CLOUD_VOICES)[number]["id"];

export function isReaderCloudVoiceId(value: unknown): value is ReaderCloudVoiceId {
  return typeof value === "string" && READER_CLOUD_VOICES.some((voice) => voice.id === value);
}
