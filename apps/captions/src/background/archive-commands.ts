/**
 * Turns a validated saved-transcript panel command into the reply for the requesting port
 * (Task 11). Kept free of browser APIs so it is tested with the real archive.
 */
import { PROTOCOL_VERSION } from "@accessibility/core/speech-protocol";
import type { ArchiveOperation, OpenedTranscript } from "../transcript/archive-view";
import type { ArchiveResult, TranscriptArchive } from "../transcript/transcript-archive";
import type { PanelCommand, PanelEvent } from "../protocol/runtime-messages";

export type ArchiveCommand = Extract<PanelCommand, { type: "archive.open" | "bookmark.create" | "bookmark.remove" }>;

export function isArchiveCommand(command: PanelCommand): command is ArchiveCommand {
  return command.type === "archive.open" || command.type === "bookmark.create" || command.type === "bookmark.remove";
}

export async function handleArchiveCommand(
  archive: Pick<TranscriptArchive, "open" | "addBookmark" | "removeBookmark">,
  command: ArchiveCommand,
): Promise<PanelEvent> {
  let operation: ArchiveOperation;
  let result: ArchiveResult<OpenedTranscript>;
  switch (command.type) {
    case "archive.open":
      operation = "open";
      result = await archive.open(command.documentId);
      break;
    case "bookmark.create": {
      operation = "add-bookmark";
      const label = command.label?.trim();
      result = await archive.addBookmark(command.documentId, command.blockId, label === "" ? undefined : label);
      break;
    }
    case "bookmark.remove":
      operation = "remove-bookmark";
      result = await archive.removeBookmark(command.documentId, command.bookmarkId);
      break;
  }
  return result.ok
    ? { type: "archive.transcript", protocolVersion: PROTOCOL_VERSION, requestId: command.requestId, operation, transcript: result.value }
    : {
        type: "archive.failed",
        protocolVersion: PROTOCOL_VERSION,
        requestId: command.requestId,
        operation,
        documentId: command.documentId,
        failure: result.failure,
      };
}
