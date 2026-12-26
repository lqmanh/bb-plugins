import type { RoomLabel, RoomTurn, TurnSender } from "../../shared/rooms.ts";
import { oneLine } from "../text.ts";
import {
  classifyPromptRow,
  isUserRow,
  rawSender,
  type AssistantRow,
  type PromptClassification,
  type RawSender,
  type SystemRow,
  type TimelineRow,
  type TurnRow,
  type UserRow,
} from "./senders.ts";

export interface MembershipInterval {
  addedAt: number;
  removedAt: number | null;
}

export interface ExtractedUserMessage {
  text: string;
  prompt: string;
  sender: RawSender;
  messageId: string;
  messageSeq: number;
  arrivedAt: number;
  kind: "message" | "steer";
}

export interface ExtractedSteer {
  prompt: string;
  sentAt: number;
  messageId: string;
  messageSeq: number;
  sender: RawSender;
}

export interface ExtractedTurn {
  threadId: string;
  turnId: string;
  startedAt: number;
  endedAt: number | null;
  state: "working" | "done" | "failed";
  interrupted: boolean;
  error: string | null;
  sender: RawSender;
  prompt: string;
  promptMessageId: string | null;
  promptMessageSeq: number | null;
  steers: ExtractedSteer[];
  userMessages: ExtractedUserMessage[];
  finalReply: {
    text: string;
    messageId: string;
    messageSeq: number;
    arrivedAt: number;
  } | null;
}

export function continuationParents(
  turns: ReadonlyArray<ExtractedTurn>,
): Map<ExtractedTurn, ExtractedTurn> {
  const last = new Map<string, ExtractedTurn>();
  const parents = new Map<ExtractedTurn, ExtractedTurn>();
  for (const turn of turns) {
    const before = last.get(turn.threadId);
    if (turn.promptMessageId === null && before) parents.set(turn, before);
    last.set(turn.threadId, turn);
  }
  return parents;
}

function steersFromMessages(
  messages: ReadonlyArray<ExtractedUserMessage>,
  promptMessageId: string | null,
): ExtractedSteer[] {
  return messages
    .filter((message) => message.messageId !== promptMessageId)
    .map(({ prompt, arrivedAt, messageId, messageSeq, sender }) => ({
      prompt,
      sentAt: arrivedAt,
      messageId,
      messageSeq,
      sender,
    }));
}

type ResolvedExtractedTurn = Omit<ExtractedTurn, "sender" | "steers"> & {
  sender: TurnSender;
  steers: Array<Omit<ExtractedSteer, "sender"> & { sender: TurnSender }>;
};

interface TurnMeta {
  status: TurnRow["status"];
  startedAt: number;
  completedAt: number | null;
  sourceSeqStart: number;
}

function isAssistantRow(row: TimelineRow): row is AssistantRow {
  return row.kind === "conversation" && row.role === "assistant";
}

function isRejectedUserRow(row: UserRow): boolean {
  return row.turnRequest.status === "rejected";
}

function isRunningThreadStatus(status: string): boolean {
  return (
    status === "active" ||
    status === "starting" ||
    status === "stopping" ||
    status === "pending"
  );
}

function mergeTurnMeta(meta: TurnMeta | undefined, row: TurnRow): TurnMeta {
  const completedAt =
    row.completedAt === null
      ? (meta?.completedAt ?? null)
      : Math.max(meta?.completedAt ?? row.completedAt, row.completedAt);
  return {
    status: row.status,
    startedAt: meta ? Math.min(meta.startedAt, row.startedAt) : row.startedAt,
    completedAt,
    sourceSeqStart: meta
      ? Math.min(meta.sourceSeqStart, row.sourceSeqStart)
      : row.sourceSeqStart,
  };
}

function rawTurnKey(row: TimelineRow): string | null {
  if (row.turnId) return row.turnId;
  if (isUserRow(row) && !isRejectedUserRow(row)) return `message:${row.messageSeq}`;
  return null;
}

interface DraftUserEntry {
  message: ExtractedUserMessage;
  row: UserRow;
  classified: PromptClassification;
}

function selectRootEntry(entries: DraftUserEntry[]): DraftUserEntry | null {
  return entries.find((entry) => entry.message.kind === "message") ?? entries[0] ?? null;
}

function buildUserEntry(row: UserRow): DraftUserEntry {
  const classified = classifyPromptRow(row);
  return {
    row,
    classified,
    message: {
      text: row.text,
      prompt: classified.prompt,
      sender: classified.sender,
      messageId: row.id,
      messageSeq: row.messageSeq,
      arrivedAt: row.createdAt,
      kind: row.turnRequest.kind === "steer" ? "steer" : "message",
    },
  };
}

/** Extract room-ready turns from one thread's timeline rows. */
export function extractTurnsFromTimeline(args: {
  thread: { id: string; status: string };
  rows: ReadonlyArray<TimelineRow>;
}): ExtractedTurn[] {
  const { thread, rows } = args;
  const turnMeta = new Map<string, TurnMeta>();
  const groups = new Map<string, { standalone: boolean; rows: TimelineRow[] }>();
  for (const row of rows) {
    if (row.kind === "turn") {
      turnMeta.set(row.turnId, mergeTurnMeta(turnMeta.get(row.turnId), row));
    }
    const key = rawTurnKey(row);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { standalone: row.turnId === null, rows: [row] });
  }

  const draft = [...groups.entries()].map(([turnId, { standalone, rows: groupRows }]) => {
    const meta = turnMeta.get(turnId);
    const userEntries = groupRows
      .filter((row): row is UserRow => isUserRow(row) && !isRejectedUserRow(row))
      .map(buildUserEntry);
    const rootEntry = selectRootEntry(userEntries);
    const root = rootEntry?.message ?? null;
    const replyRow = groupRows.filter(isAssistantRow).at(-1);
    const errorRow = groupRows
      .filter(
        (row): row is SystemRow =>
          row.kind === "system" && (row.systemKind === "error" || row.status === "error"),
      )
      .at(-1);
    const errorText = errorRow
      ? oneLine(errorRow.detail?.trim() || errorRow.title) || null
      : null;

    let earliestStartedAt = Number.POSITIVE_INFINITY;
    let earliestSeq = Number.POSITIVE_INFINITY;
    let lastArrival = 0;
    for (const row of groupRows) {
      earliestStartedAt = Math.min(earliestStartedAt, row.startedAt);
      earliestSeq = Math.min(earliestSeq, row.sourceSeqStart);
      lastArrival = Math.max(lastArrival, row.createdAt);
    }
    const startedAt = meta?.startedAt ?? root?.arrivedAt ?? earliestStartedAt;
    const sourceSeqStart = meta?.sourceSeqStart ?? earliestSeq;

    return {
      turnId,
      meta,
      standalone,
      joined: false,
      userEntries,
      rootEntry,
      replyRow,
      errorRow,
      errorText,
      startedAt,
      sourceSeqStart,
      lastArrival,
    };
  });

  for (let index = 0; index < draft.length; index += 1) {
    const item = draft[index]!;
    if (!item.standalone || item.userEntries.length === 0) continue;
    if (item.rootEntry?.row.turnRequest.status !== "accepted") continue;
    const nextTurn = draft
      .slice(index + 1)
      .find(
        (candidate) =>
          !candidate.standalone && candidate.sourceSeqStart >= item.sourceSeqStart,
      );
    if (!nextTurn || nextTurn.userEntries.length > 0) continue;
    nextTurn.userEntries = item.userEntries;
    nextTurn.rootEntry = item.rootEntry;
    item.joined = true;
  }
  const included = draft.filter((item) => !item.joined);
  const latestIndex = included.length - 1;

  return included.map((item, index) => {
    const { meta } = item;
    let state: ExtractedTurn["state"] = "done";
    let interrupted = false;
    let error: string | null = null;
    if (meta?.status === "pending") {
      state = "working";
    } else if (
      meta?.status === "error" ||
      meta?.status === "interrupted" ||
      (meta === undefined && item.errorRow)
    ) {
      state = "failed";
      interrupted = meta?.status === "interrupted";
      error =
        item.errorText ??
        (meta?.status === "interrupted" ? "Turn interrupted" : "Turn failed");
    } else if (meta === undefined) {
      if (
        (item.standalone && item.rootEntry !== null) ||
        (index === latestIndex && isRunningThreadStatus(thread.status))
      ) {
        state = "working";
      } else if (index === latestIndex && thread.status === "error") {
        state = "failed";
        error = item.errorText ?? "Turn failed";
      }
    }
    let endedAt: number | null = null;
    if (state !== "working") {
      const terminalTime =
        meta?.completedAt ??
        (state === "failed" ? item.errorRow?.createdAt : item.replyRow?.createdAt) ??
        null;
      endedAt =
        terminalTime ?? (item.lastArrival > 0 ? item.lastArrival : item.startedAt);
    }
    const finalReply =
      state === "done" && item.replyRow
        ? {
            text: item.replyRow.text,
            messageId: item.replyRow.id,
            messageSeq: item.replyRow.messageSeq,
            arrivedAt: endedAt ?? item.replyRow.createdAt,
          }
        : null;
    const rootEntry = item.rootEntry;
    const root = rootEntry?.message ?? null;
    const classified = rootEntry?.classified ?? null;
    const userMessages = item.userEntries.map((entry) => entry.message);
    return {
      threadId: thread.id,
      turnId: item.turnId,
      startedAt: item.startedAt,
      endedAt,
      state,
      interrupted,
      error,
      sender: classified?.sender ?? rawSender("bb"),
      prompt: classified?.prompt ?? "",
      promptMessageId: root?.messageId ?? null,
      promptMessageSeq: root?.messageSeq ?? null,
      steers: steersFromMessages(userMessages, root?.messageId ?? null),
      userMessages,
      finalReply,
    };
  });
}

export function filterTurnsToRoom<
  T extends { threadId: string; startedAt: number; endedAt: number | null },
>(
  turns: ReadonlyArray<T>,
  intervalsByThread: ReadonlyMap<string, MembershipInterval>,
): T[] {
  return turns
    .filter((turn) => {
      const interval = intervalsByThread.get(turn.threadId);
      return (
        interval !== undefined &&
        (turn.endedAt ?? Number.POSITIVE_INFINITY) >= interval.addedAt &&
        (interval.removedAt === null || turn.startedAt < interval.removedAt)
      );
    })
    .sort((left, right) => left.startedAt - right.startedAt);
}

export function toRoomTurn(
  turn: ResolvedExtractedTurn,
  label: RoomLabel | null,
  messageLabels: ReadonlyMap<string, RoomLabel | null>,
  unread: boolean,
  continues: string | null,
): RoomTurn {
  return {
    threadId: turn.threadId,
    turnId: turn.turnId,
    continues,
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    state: turn.state,
    error: turn.error,
    unread,
    sender: turn.sender,
    prompt: turn.prompt,
    promptMessageId: turn.promptMessageId,
    promptMessageSeq: turn.promptMessageSeq,
    steers: turn.steers.map((steer) => ({
      ...steer,
      label: messageLabels.get(steer.messageId) ?? null,
    })),
    finalReply: turn.finalReply
      ? {
          text: turn.finalReply.text,
          messageId: turn.finalReply.messageId,
          messageSeq: turn.finalReply.messageSeq,
        }
      : null,
    label,
  };
}
