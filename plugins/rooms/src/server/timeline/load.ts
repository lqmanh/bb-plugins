import { z } from "zod";

import type { PendingPrompt } from "../../shared/rooms.ts";
import {
  buildRemovedThreads,
  buildRoomSummary,
  collectThreadReferenceIds,
  fetchThreads,
  loadThreadsAndPurge,
  refusal,
  requireRoom,
  resolveBbPrompt,
  resolveSender,
  type ServerContext,
  type ThreadInfo,
} from "../threads.ts";
import {
  classifyQueuedPrompt,
  isPendingPromptState,
  type QueuedMessage,
  type RawSender,
  type TimelineRow,
} from "./senders.ts";
import { labelFromMetadataRow, labelTurns } from "./labels.ts";
import {
  addRoomSteers,
  continuationParents,
  extractTurnsFromTimeline,
  filterTurnsToRoom,
  toRoomTurn,
  type ExtractedTurn,
  type MembershipInterval,
} from "./turns.ts";

const timelineCursorEntrySchema = z.object({
  anchorSeq: z.number(),
  anchorId: z.string(),
});
const timelineCursorMapSchema = z.record(z.string(), timelineCursorEntrySchema);

type TimelineCursorEntry = z.infer<typeof timelineCursorEntrySchema>;
type TimelineCursorMap = z.infer<typeof timelineCursorMapSchema>;

function encodeTimelineCursor(cursors: TimelineCursorMap): string | null {
  if (Object.keys(cursors).length === 0) return null;
  return Buffer.from(JSON.stringify(cursors), "utf8").toString("base64url");
}

function decodeTimelineCursor(cursor: string): TimelineCursorMap | null {
  try {
    const parsed = timelineCursorMapSchema.safeParse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function fetchTimelinePage(
  ctx: ServerContext,
  threadId: string,
  cursor: TimelineCursorEntry | null,
): Promise<{ rows: TimelineRow[]; olderCursor: TimelineCursorEntry | null }> {
  const response = await ctx.bb.sdk.threads.timeline({
    threadId,
    includeNestedRows: false,
    segmentLimit: 50,
    ...(cursor
      ? { beforeAnchorSeq: cursor.anchorSeq, beforeAnchorId: cursor.anchorId }
      : {}),
  });
  return { rows: response.rows, olderCursor: response.timelinePage.olderCursor };
}

async function fetchTimelinePages(
  ctx: ServerContext,
  info: ThreadInfo,
  startCursor: TimelineCursorEntry | null,
  maxPages: number,
  stop: (extracted: ExtractedTurn[]) => boolean,
): Promise<{
  olderCursor: TimelineCursorEntry | null;
  turns: ExtractedTurn[];
}> {
  const rows: TimelineRow[] = [];
  const extract = () =>
    extractTurnsFromTimeline({
      thread: { id: info.id, status: info.status },
      rows,
    });
  let requestCursor = startCursor;
  let olderCursor: TimelineCursorEntry | null = null;
  let turns: ExtractedTurn[] | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const fetched = await fetchTimelinePage(ctx, info.id, requestCursor);
    rows.unshift(...fetched.rows);
    olderCursor = fetched.olderCursor;
    turns = null;
    if (!olderCursor) break;
    turns = extract();
    if (stop(turns)) break;
    requestCursor = olderCursor;
  }
  return { olderCursor, turns: turns ?? extract() };
}

export async function fetchContextTimeline(
  ctx: ServerContext,
  info: ThreadInfo,
  threshold: number,
): Promise<ExtractedTurn[]> {
  const result = await fetchTimelinePages(ctx, info, null, 100, (extracted) =>
    extracted.some((turn) => turn.startedAt <= threshold),
  );
  return addRoomSteers(result.turns, ctx.store.messageRowsForThread(info.id));
}

export function membershipByThread(
  ctx: ServerContext,
  roomId: string,
): Map<string, MembershipInterval> {
  const result = new Map<string, MembershipInterval>();
  for (const member of ctx.store.listMembers(roomId)) {
    result.set(member.threadId, { addedAt: member.addedAt, removedAt: member.removedAt });
  }
  return result;
}

async function loadThreadTimelines(
  ctx: ServerContext,
  args: {
    membership: Map<string, MembershipInterval>;
    threads: ReadonlyMap<string, ThreadInfo>;
    activeThreadIds: ReadonlySet<string>;
    mode: "latest" | "older";
    cursorMap: TimelineCursorMap | null;
  },
) {
  const { membership, threads, activeThreadIds, mode, cursorMap } = args;
  const threadIds = [...membership.keys()].filter((id) => threads.has(id));
  const loaded = await Promise.all(
    threadIds.map(async (threadId) => {
      const initialCursor = mode === "older" ? (cursorMap?.[threadId] ?? null) : null;
      if (mode === "older" && !initialCursor) return null;
      const info = threads.get(threadId)!;
      const queuedEligible =
        mode === "latest" && activeThreadIds.has(threadId) && !info.archived;
      const [fetched, queued] = await Promise.all([
        fetchTimelinePages(ctx, info, initialCursor, 20, (turns) => turns.length > 0),
        queuedEligible ? ctx.bb.sdk.threads.queuedMessages.list({ threadId }) : null,
      ]);
      return { threadId, fetched, queued };
    }),
  );

  const allTurns: ExtractedTurn[] = [];
  const nextCursors: TimelineCursorMap = {};
  const queuedRows: QueuedMessage[] = [];
  const pendingQueuedIds = new Set<string>();
  let completeSince: number | null = null;

  for (const result of loaded) {
    if (!result) continue;
    const { threadId, fetched, queued } = result;
    const extracted = fetched.turns;
    allTurns.push(...extracted);
    if (fetched.olderCursor) {
      const firstStay = membership.get(threadId)?.addedAt ?? Number.POSITIVE_INFINITY;
      const oldestLoaded = extracted.reduce(
        (min, turn) => Math.min(min, turn.startedAt),
        Number.POSITIVE_INFINITY,
      );
      if (oldestLoaded >= firstStay) {
        nextCursors[threadId] = fetched.olderCursor;
        if (extracted.length > 0) {
          completeSince =
            completeSince === null ? oldestLoaded : Math.max(completeSince, oldestLoaded);
        }
      }
    }
    if (queued) {
      for (const entry of queued) {
        pendingQueuedIds.add(entry.id);
        queuedRows.push(entry);
      }
    }
  }

  return {
    allTurns,
    nextCursors,
    completeSince,
    queuedRows,
    pendingQueuedIds,
  };
}

async function loadSenderThreads(
  ctx: ServerContext,
  turns: ReadonlyArray<ExtractedTurn>,
  queuedRows: ReadonlyArray<QueuedMessage>,
  includeQueued: boolean,
  threads: Map<string, ThreadInfo>,
): Promise<void> {
  const extraThreadIds = new Set<string>();
  const collect = (sender: RawSender, prompt: string): void => {
    if (sender.kind === "thread") extraThreadIds.add(sender.threadId);
    if (sender.kind === "bb") collectThreadReferenceIds(prompt, extraThreadIds);
  };
  for (const turn of turns) collect(turn.sender, turn.prompt);
  if (includeQueued) {
    for (const entry of queuedRows) {
      if (!isPendingPromptState(entry.state)) continue;
      const classified = classifyQueuedPrompt(entry);
      collect(classified.sender, classified.prompt);
    }
  }
  const missingExtraThreadIds = [...extraThreadIds].filter((id) => !threads.has(id));
  if (missingExtraThreadIds.length === 0) return;
  const extraThreads = await fetchThreads(ctx, missingExtraThreadIds);
  for (const [threadId, info] of extraThreads) threads.set(threadId, info);
}

function buildPendingPrompts(
  ctx: ServerContext,
  entries: ReadonlyArray<QueuedMessage>,
  eligibleThreadIds: ReadonlySet<string>,
  threads: ReadonlyMap<string, ThreadInfo>,
): PendingPrompt[] {
  const pending: PendingPrompt[] = [];
  for (const entry of entries) {
    if (!eligibleThreadIds.has(entry.threadId)) continue;
    const state = entry.state;
    if (!isPendingPromptState(state)) continue;
    const classified = classifyQueuedPrompt(entry);
    const sender = resolveSender(classified.sender, threads);
    const row = ctx.store.messageRowsForQueuedId(entry.id);
    pending.push({
      queuedMessageId: entry.id,
      threadId: entry.threadId,
      sender,
      prompt:
        sender.kind === "bb"
          ? resolveBbPrompt(classified.prompt, threads)
          : classified.prompt,
      state,
      sendAt: entry.sendAt,
      createdAt: entry.createdAt,
      retry: entry.payload.kind === "retry",
      label: row ? labelFromMetadataRow(row) : null,
    });
  }
  pending.sort(
    (left, right) =>
      left.createdAt - right.createdAt ||
      left.queuedMessageId.localeCompare(right.queuedMessageId),
  );
  return pending;
}

function isNewsTurn(turn: ExtractedTurn): boolean {
  return (
    !turn.interrupted &&
    (turn.state === "failed" || (turn.state === "done" && turn.finalReply !== null))
  );
}

export async function detectFinishedReplies(
  ctx: ServerContext,
  threadId: string,
): Promise<boolean> {
  const { store, now } = ctx;
  if (!store.hasRoomMessages(threadId)) return false;
  const info = (await fetchThreads(ctx, [threadId])).get(threadId);
  if (!info) return false;
  const fetched = await fetchTimelinePages(ctx, info, null, 20, (turns) =>
    turns.some((turn) => turn.state !== "working"),
  );
  const turns = addRoomSteers(fetched.turns, store.messageRowsForThread(threadId));
  const { roomIds } = labelTurns(ctx, turns);
  let changed = false;
  for (const turn of turns) {
    if (!isNewsTurn(turn)) continue;
    const endedAt = turn.endedAt ?? now();
    for (const roomId of roomIds.get(turn) ?? []) {
      if (store.raiseLastReplyAt(roomId, threadId, endedAt)) changed = true;
    }
  }
  return changed;
}

export async function latestFinishedTurnEndedAt(
  ctx: ServerContext,
  threadId: string,
): Promise<number | null> {
  const info = (await fetchThreads(ctx, [threadId])).get(threadId);
  if (!info) return null;
  const { turns } = await fetchTimelinePages(ctx, info, null, 20, (extracted) =>
    extracted.some((turn) => turn.state !== "working"),
  );
  return turns.filter(isNewsTurn).at(-1)?.endedAt ?? null;
}

export async function loadTimeline(
  ctx: ServerContext,
  roomId: string,
  cursorInput: string | undefined,
) {
  const cursorMap: TimelineCursorMap | null = cursorInput
    ? decodeTimelineCursor(cursorInput)
    : null;
  if (cursorInput && cursorMap === null) {
    refusal("invalid", "Invalid timeline cursor");
  }
  const mode = cursorMap ? "older" : "latest";
  let room = requireRoom(ctx, roomId);
  const memberIds = ctx.store.listMembers(roomId).map((member) => member.threadId);
  const { threads, purgedRooms } = await loadThreadsAndPurge(ctx, memberIds);
  if (purgedRooms.has(roomId)) room = requireRoom(ctx, roomId);
  const activeMembers = ctx.store.listActiveMembers(roomId);
  const membership = membershipByThread(ctx, roomId);
  const activeThreadIds = new Set(activeMembers.map((member) => member.threadId));
  const timeline = await loadThreadTimelines(ctx, {
    membership,
    threads,
    activeThreadIds,
    mode,
    cursorMap,
  });

  let roomTurns = filterTurnsToRoom(timeline.allTurns, membership);
  roomTurns = addRoomSteers(
    roomTurns,
    [...new Set(roomTurns.map((turn) => turn.threadId))].flatMap((threadId) =>
      ctx.store.messageRowsForThread(threadId),
    ),
  );
  await loadSenderThreads(
    ctx,
    roomTurns,
    timeline.queuedRows,
    mode === "latest",
    threads,
  );
  const { labels, steerLabels, roomIds } = labelTurns(
    ctx,
    roomTurns,
    mode === "latest" ? timeline.pendingQueuedIds : undefined,
  );
  const parents = continuationParents(roomTurns);
  const readAtByThread = new Map<string, number>();
  const turns = roomTurns.map((turn) => {
    const resolved = {
      ...turn,
      sender: resolveSender(turn.sender, threads),
      prompt:
        turn.sender.kind === "bb" ? resolveBbPrompt(turn.prompt, threads) : turn.prompt,
    };
    let readAt = readAtByThread.get(turn.threadId);
    if (readAt === undefined) {
      readAt = ctx.store.getReadAt(roomId, turn.threadId);
      readAtByThread.set(turn.threadId, readAt);
    }
    const unread =
      isNewsTurn(turn) &&
      turn.endedAt !== null &&
      turn.endedAt > readAt &&
      (roomIds.get(turn)?.has(roomId) ?? false);
    return toRoomTurn(
      resolved,
      labels.get(turn) ?? null,
      steerLabels.get(turn) ?? new Map(),
      unread,
      parents.get(turn)?.turnId ?? null,
    );
  });

  const eligibleThreadIds = new Set(
    activeMembers
      .filter((member) => {
        const info = threads.get(member.threadId);
        return info !== undefined && !info.archived;
      })
      .map((member) => member.threadId),
  );
  const pending =
    mode === "latest"
      ? buildPendingPrompts(ctx, timeline.queuedRows, eligibleThreadIds, threads)
      : [];
  return {
    room: buildRoomSummary(ctx, room, threads, activeMembers),
    removedThreads: buildRemovedThreads(ctx, roomId, threads),
    turns,
    pending,
    nextCursor: encodeTimelineCursor(timeline.nextCursors),
    completeSince: timeline.completeSince,
  };
}
