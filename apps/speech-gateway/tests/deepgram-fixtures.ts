/**
 * Hand-written Deepgram `/v1/listen` server messages and a fake upstream transport.
 *
 * Shapes follow the AsyncAPI reference at
 * https://developers.deepgram.com/reference/speech-to-text/listen-streaming
 * (`ListenV1Results`, `ListenV1Metadata`, `ListenV1UtteranceEnd`, `ListenV1SpeechStarted`,
 * `ListenV1Error`). No message here was captured from the live service.
 */
import type {
  ProviderSocket,
  ProviderSocketEvents,
  ProviderSocketFactory,
  ProviderSocketRequest,
} from "../src/providers/deepgram/provider-socket";

/** Obviously fake; never a real credential. */
export const FAKE_DEEPGRAM_KEY = "test-deepgram-key-0000000000000000000000";

const resultsMetadata = {
  request_id: "00000000-0000-4000-8000-000000000001",
  model_info: { name: "general-nova-3", version: "2025-01-01.0", arch: "nova-3" },
  model_uuid: "00000000-0000-4000-8000-000000000002",
};

export function results(options: {
  readonly transcript: string;
  readonly start: number;
  readonly duration: number;
  readonly isFinal: boolean;
  readonly speechFinal?: boolean;
}): string {
  return JSON.stringify({
    type: "Results",
    channel_index: [0, 1],
    duration: options.duration,
    start: options.start,
    is_final: options.isFinal,
    speech_final: options.speechFinal ?? false,
    channel: {
      alternatives: [
        {
          transcript: options.transcript,
          confidence: 0.98,
          words: [],
        },
      ],
    },
    metadata: resultsMetadata,
    from_finalize: false,
  });
}

export const METADATA = JSON.stringify({
  type: "Metadata",
  transaction_key: "deprecated",
  request_id: "00000000-0000-4000-8000-000000000001",
  sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  created: "2026-11-23T10:00:00.000Z",
  duration: 1.5,
  channels: 1,
});

export const UTTERANCE_END = JSON.stringify({ type: "UtteranceEnd", channel: [0, 1], last_word_end: 1.42 });

export const SPEECH_STARTED = JSON.stringify({ type: "SpeechStarted", channel: [0, 1], timestamp: 0.2 });

/** A type this adapter does not use. */
export const CONFIGURE_SUCCESS = JSON.stringify({ type: "ConfigureSuccess", request_id: "00000000-0000-4000-8000-000000000001" });

export const PROVIDER_ERROR_DESCRIPTION = "provider-internal-detail-should-not-leak";
export const ERROR_MESSAGE = JSON.stringify({ type: "Error", variant: "SchemaError", description: PROVIDER_ERROR_DESCRIPTION });

export class FakeProviderSocket implements ProviderSocket {
  bufferedAmount = 0;
  readonly sent: (string | Uint8Array)[] = [];
  terminateCalls = 0;
  closeCalls = 0;
  /** When set, a CloseStream is answered with Metadata and a normal close, like the service. */
  respondToCloseStream = false;

  constructor(
    readonly request: ProviderSocketRequest,
    readonly events: ProviderSocketEvents,
  ) {}

  get texts(): string[] {
    return this.sent.filter((item): item is string => typeof item === "string");
  }

  get binaries(): Uint8Array[] {
    return this.sent.filter((item): item is Uint8Array => typeof item !== "string");
  }

  send(data: string | Uint8Array): void {
    this.sent.push(data);
    if (this.respondToCloseStream && data === JSON.stringify({ type: "CloseStream" })) {
      queueMicrotask(() => {
        this.events.message(METADATA);
        this.events.close(1000);
      });
    }
  }

  close(): void {
    this.closeCalls += 1;
  }

  terminate(): void {
    this.terminateCalls += 1;
  }
}

/** Records every upstream connection; `onCreate` scripts the handshake outcome. */
export class FakeProviderTransport {
  readonly sockets: FakeProviderSocket[] = [];
  onCreate: (socket: FakeProviderSocket) => void = () => {};

  readonly factory: ProviderSocketFactory = (request, events) => {
    const socket = new FakeProviderSocket(request, events);
    this.sockets.push(socket);
    this.onCreate(socket);
    return socket;
  };
}
