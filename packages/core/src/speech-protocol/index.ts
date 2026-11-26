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
  transcriptGapEventSchema,
  TRANSCRIPT_GAP_REASONS,
} from "./common";
export type {
  MessageRejection,
  ParseResult,
  ProtocolVersion,
  TimeRange,
  TranscriptEvent,
  TranscriptGapEvent,
  TranscriptGapReason,
} from "./common";
export { PCM16_BYTES_PER_SAMPLE, PCM16_CHANNELS, PCM16_ENCODING } from "./pcm16";
export type { Pcm16Format } from "./pcm16";
export {
  CLIENT_END_CODES,
  GATEWAY_END_CODES,
  MAX_GATEWAY_MESSAGE_BYTES,
  MAX_SCHEMA_SAMPLE_RATE_HZ,
  MAX_STREAM_CREDENTIAL_LENGTH,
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
export {
  CREDENTIAL_EXCHANGE_ERROR_CODES,
  CREDENTIAL_EXCHANGE_PATH,
  MAX_ACCESS_CODE_LENGTH,
  credentialExchangeErrorSchema,
  credentialExchangeRequestSchema,
  credentialExchangeResponseSchema,
} from "./credential-exchange";
export type {
  CredentialExchangeError,
  CredentialExchangeErrorCode,
  CredentialExchangeRequest,
  CredentialExchangeResponse,
} from "./credential-exchange";
export { GATEWAY_STREAM_PATH } from "./gateway-paths";
export { INITIAL_SEQUENCE, acceptSequence, createSequenceCounter, createSequenceGuard } from "./sequence-guard";
export type { SequenceGuard, SequenceRejection, SequenceState, SequenceVerdict } from "./sequence-guard";
