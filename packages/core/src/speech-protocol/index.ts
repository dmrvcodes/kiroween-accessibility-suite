/**
 * `@accessibility/core/speech-protocol`: the Captions speech protocol v1, shared by the Captions
 * extension and the speech gateway. Browser-free, provider-free.
 */
export {
  PROTOCOL_VERSION,
  parseMessage,
  protocolVersionSchema,
  segmentIdSchema,
  sequenceSchema,
  sessionIdSchema,
  timeRangeSchema,
  transcriptEventSchema,
} from "./common";
export type { MessageRejection, ParseResult, ProtocolVersion, TimeRange, TranscriptEvent } from "./common";
export { PCM16_BYTES_PER_SAMPLE, PCM16_CHANNELS, PCM16_ENCODING } from "./pcm16";
export type { Pcm16Format } from "./pcm16";
export {
  CLIENT_END_CODES,
  GATEWAY_END_CODES,
  MAX_GATEWAY_MESSAGE_BYTES,
  MAX_SCHEMA_SAMPLE_RATE_HZ,
  audioFrameHeaderSchema,
  clientStreamEndMessageSchema,
  gatewayClientMessageSchema,
  gatewayServerMessageSchema,
  streamConfigureMessageSchema,
} from "./gateway-messages";
export type {
  AudioFrameHeader,
  ClientEndCode,
  ClientStreamEndMessage,
  GatewayClientMessage,
  GatewayEndCode,
  GatewayEndReason,
  GatewayServerMessage,
  StreamConfigureMessage,
} from "./gateway-messages";
export { INITIAL_SEQUENCE, acceptSequence, createSequenceCounter, createSequenceGuard } from "./sequence-guard";
export type { SequenceGuard, SequenceRejection, SequenceState, SequenceVerdict } from "./sequence-guard";
