/**
 * One-shot open requests held by the service worker between the toolbar click and the Reader
 * page asking for its content. Held in memory only: a request lost in a service-worker restart is
 * answered with `unknown_request`, which the page shows as a recoverable error.
 */
import {
  READER_PROTOCOL_VERSION,
  looksLikeReaderMessage,
  parseReaderMessage,
  readerReadySchema,
  type MessageRejection,
  type ReaderContent,
  type ReaderOpenMessage,
  type ReaderOpenReply,
} from "../protocol/runtime-messages";

/** Enough for repeated clicks; the oldest unanswered request is dropped beyond this. */
export const MAX_PENDING_OPEN_REQUESTS = 16;

export interface OpenRequests {
  /**
   * Records a request for the tab the user invoked Reader on, with that tab's extraction outcome,
   * and returns the message to deliver.
   */
  register(sourceTabId: number | null, content: ReaderContent): ReaderOpenMessage;
  /** Answers a `reader.ready` message. Each request is delivered at most once. */
  answer(raw: unknown): ReadyAnswer;
}

export type ReadyAnswer =
  | { readonly kind: "reply"; readonly reply: ReaderOpenReply }
  /** Not a Reader message; another listener may own it. */
  | { readonly kind: "ignored" }
  | { readonly kind: "rejected"; readonly rejection: MessageRejection };

export function createOpenRequests(createId: () => string): OpenRequests {
  const pending = new Map<string, ReaderOpenMessage>();
  return {
    register(sourceTabId, content) {
      const message: ReaderOpenMessage = {
        type: "reader.open",
        protocolVersion: READER_PROTOCOL_VERSION,
        requestId: createId(),
        sourceTabId: sourceTabId !== null && Number.isInteger(sourceTabId) && sourceTabId >= 0 ? sourceTabId : null,
        content,
      };
      pending.set(message.requestId, message);
      while (pending.size > MAX_PENDING_OPEN_REQUESTS) {
        const oldest = pending.keys().next();
        if (oldest.done === true) break;
        pending.delete(oldest.value);
      }
      return message;
    },
    answer(raw) {
      if (!looksLikeReaderMessage(raw)) return { kind: "ignored" };
      const parsed = parseReaderMessage(readerReadySchema, raw);
      if (!parsed.ok) return { kind: "rejected", rejection: parsed.rejection };
      const { requestId } = parsed.value;
      const message = pending.get(requestId);
      if (message === undefined) {
        return {
          kind: "reply",
          reply: { type: "reader.open-failed", protocolVersion: READER_PROTOCOL_VERSION, requestId, reason: "unknown_request" },
        };
      }
      pending.delete(requestId);
      return { kind: "reply", reply: message };
    },
  };
}
