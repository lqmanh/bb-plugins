import type { RoomLabel } from "../../shared/rooms.ts";
import type { MessageMetadataRow, RoomsStore } from "../store.ts";
import { continuationParents, type ExtractedTurn } from "./turns.ts";

export function labelFromMetadataRow(row: MessageMetadataRow): RoomLabel {
  return {
    roomId: row.roomId,
    roomName: row.roomName,
    groupId: row.groupId,
    quote:
      row.quoteThreadId !== null && row.quoteMessageSeq !== null
        ? { threadId: row.quoteThreadId, messageSeq: row.quoteMessageSeq }
        : null,
  };
}

export function labelTurns(
  ctx: { store: RoomsStore; now: () => number },
  turns: ReadonlyArray<ExtractedTurn>,
  pendingQueuedIds?: ReadonlySet<string>,
): {
  labels: Map<ExtractedTurn, RoomLabel | null>;
  steerLabels: Map<ExtractedTurn, Map<string, RoomLabel | null>>;
  roomIds: Map<ExtractedTurn, Set<string>>;
} {
  const metadataByThread = new Map<string, MessageMetadataRow[]>();
  const labels = new Map<ExtractedTurn, RoomLabel | null>();
  const steerLabels = new Map<ExtractedTurn, Map<string, RoomLabel | null>>();
  const roomIds = new Map<ExtractedTurn, Set<string>>();
  const parents = continuationParents(turns);
  for (const turn of turns) {
    let metadata = metadataByThread.get(turn.threadId);
    if (!metadata) {
      metadata = ctx.store.messageRowsForThread(turn.threadId);
      metadataByThread.set(turn.threadId, metadata);
    }
    const messageLabels = new Map<string, RoomLabel | null>();
    const turnRooms = new Set<string>();
    for (const message of turn.userMessages) {
      const direct = metadata.find((row) => row.messageSeq === message.messageSeq);
      if (direct) {
        messageLabels.set(message.messageId, labelFromMetadataRow(direct));
        turnRooms.add(direct.roomId);
        continue;
      }
      let match: MessageMetadataRow | null = null;
      for (const entry of metadata) {
        if (entry.messageSeq !== null) continue;
        const pending =
          !pendingQueuedIds ||
          (entry.queuedMessageId !== null && pendingQueuedIds.has(entry.queuedMessageId));
        if (entry.dispatchedAt === null && pending) continue;
        if (
          entry.createdAt > message.arrivedAt ||
          entry.visibleText.trim() !== message.text.trim()
        ) {
          continue;
        }
        if (
          !match ||
          entry.createdAt > match.createdAt ||
          (entry.createdAt === match.createdAt && entry.id > match.id)
        ) {
          match = entry;
        }
      }
      if (match) {
        messageLabels.set(message.messageId, labelFromMetadataRow(match));
        turnRooms.add(match.roomId);
        match.messageSeq = message.messageSeq;
        ctx.store.setMatchedMessageSeq(match.id, message.messageSeq, ctx.now());
      } else {
        messageLabels.set(message.messageId, null);
      }
    }
    const parent = parents.get(turn);
    if (parent) {
      for (const roomId of roomIds.get(parent) ?? []) turnRooms.add(roomId);
    }
    roomIds.set(turn, turnRooms);
    labels.set(
      turn,
      parent
        ? (labels.get(parent) ?? null)
        : turn.promptMessageId !== null
          ? (messageLabels.get(turn.promptMessageId) ?? null)
          : null,
    );
    steerLabels.set(
      turn,
      new Map(
        turn.steers.map((steer) => [
          steer.messageId,
          messageLabels.get(steer.messageId) ?? null,
        ]),
      ),
    );
  }
  return { labels, steerLabels, roomIds };
}
