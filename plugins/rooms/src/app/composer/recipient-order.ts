import type {
  PendingPrompt,
  RoomLabel,
  RoomThread,
  RoomTurn,
  TurnSender,
} from "../../shared/rooms.ts";

interface LastWritten {
  at: number;
  groupId: string | null;
}

/** The user's last message to each thread, sent from a room or typed in the thread. */
export function lastWrittenByThread(
  turns: readonly RoomTurn[],
  pending: readonly PendingPrompt[],
): Map<string, LastWritten> {
  const written = new Map<string, LastWritten>();
  const mark = (
    threadId: string,
    message: { sender: TurnSender; label: RoomLabel | null },
    at: number,
  ) => {
    if (message.sender.kind !== "user") return;
    if (at < (written.get(threadId)?.at ?? -Infinity)) return;
    written.set(threadId, { at, groupId: message.label?.groupId ?? null });
  };
  for (const turn of turns) {
    mark(turn.threadId, turn, turn.startedAt);
    for (const steer of turn.steers) mark(turn.threadId, steer, steer.sentAt);
  }
  for (const entry of pending) mark(entry.threadId, entry, entry.createdAt);
  return written;
}

export function sortSendableThreads(
  threads: readonly RoomThread[],
  written: ReadonlyMap<string, LastWritten>,
): RoomThread[] {
  const at = (thread: RoomThread) => written.get(thread.threadId)?.at ?? 0;
  return [...threads].sort((left, right) => at(right) - at(left));
}

/** The thread the user last wrote to, or every thread that message went to. */
export function lastRecipients(
  ordered: readonly RoomThread[],
  written: ReadonlyMap<string, LastWritten>,
): string[] {
  const ids = ordered.map((thread) => thread.threadId);
  const last = written.get(ids[0] ?? "");
  if (!last) return [];
  return last.groupId === null
    ? ids.slice(0, 1)
    : ids.filter((id) => written.get(id)?.groupId === last.groupId);
}

export function pickRecipientRow(
  orderedIds: readonly string[],
  recipients: readonly string[],
): { shown: string[]; hidden: string[] } {
  const shown = orderedIds.slice(0, 3);
  const selected = new Set(recipients);
  for (const id of orderedIds.slice(3)) {
    if (!selected.has(id)) continue;
    const slot = shown.map((top) => !selected.has(top)).lastIndexOf(true);
    if (slot < 0) break;
    shown[slot] = id;
  }
  return { shown, hidden: orderedIds.filter((id) => !shown.includes(id)) };
}
