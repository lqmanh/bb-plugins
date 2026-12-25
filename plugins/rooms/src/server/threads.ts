import { experimental_PluginRpcRefusal, type BbPluginApi } from "@get-bb/plugin-sdk";

import {
  LIST_ROOMS_RPC_TAG,
  roomRpcTag,
  type RoomSummary,
  type RoomThread,
  type TurnSender,
} from "../shared/rooms.ts";
import type { RoomsStore, MemberRow, RoomRow } from "./store.ts";
import { oneLine, replaceThreadReferences, threadDisplayTitle } from "./text.ts";
import type { RawSender } from "./timeline/senders.ts";

export interface ServerContext {
  bb: BbPluginApi;
  store: RoomsStore;
  now: () => number;
  suppressRead: (threadId: string) => void;
  waitingThreads: Set<string>;
}

export interface ThreadInfo {
  id: string;
  title: string;
  projectId: string;
  providerId: string;
  archived: boolean;
  status: string;
  hasPendingInteraction: boolean;
}

type RefusalCode = ConstructorParameters<typeof experimental_PluginRpcRefusal>[0]["code"];

function isWorkingStatus(status: string): boolean {
  return status === "active" || status === "starting";
}

export function refusal(code: RefusalCode, message: string): never {
  throw new experimental_PluginRpcRefusal({ code, message });
}

function toRoomThread(info: ThreadInfo): RoomThread {
  return {
    threadId: info.id,
    title: info.title,
    projectId: info.projectId,
    providerId: info.providerId,
    archived: info.archived,
    working: !info.archived && isWorkingStatus(info.status),
    needsYou: !info.archived && info.hasPendingInteraction,
  };
}

export function invalidateRooms(
  ctx: ServerContext,
  roomIds: Iterable<string>,
  includeList: boolean,
): void {
  const unique = [...new Set(roomIds)];
  if (unique.length === 0) return;
  const tags = unique.map(roomRpcTag);
  if (includeList) tags.unshift(LIST_ROOMS_RPC_TAG);
  ctx.bb.rpc.experimental_invalidate(tags);
}

export function invalidateThreadRooms(
  ctx: ServerContext,
  threadId: string,
  includeList: boolean,
): void {
  invalidateRooms(ctx, ctx.store.roomsForThread(threadId), includeList);
}

export async function fetchThreads(
  ctx: ServerContext,
  threadIds: ReadonlyArray<string>,
): Promise<Map<string, ThreadInfo>> {
  const unique = [...new Set(threadIds)];
  const result = new Map<string, ThreadInfo>();
  for (let offset = 0; offset < unique.length; offset += 200) {
    const chunk = unique.slice(offset, offset + 200);
    const entries = await ctx.bb.sdk.threads.list({
      threadIds: chunk,
      limit: chunk.length,
      includeHidden: true,
    });
    for (const entry of entries) {
      if (entry.deletedAt !== null) continue;
      if (entry.hasPendingInteraction) ctx.waitingThreads.add(entry.id);
      result.set(entry.id, {
        id: entry.id,
        title: threadDisplayTitle({
          id: entry.id,
          title: entry.title,
          titleFallback: entry.titleFallback,
        }),
        projectId: entry.projectId,
        providerId: entry.providerId,
        archived: entry.archivedAt !== null,
        status: entry.status,
        hasPendingInteraction: entry.hasPendingInteraction,
      });
    }
  }
  return result;
}

export function resolveSender(
  sender: RawSender,
  threads: ReadonlyMap<string, ThreadInfo>,
): TurnSender {
  if (sender.kind !== "thread") return { kind: sender.kind };
  const info = threads.get(sender.threadId);
  const nameHint = sender.threadName?.trim() ? sender.threadName : null;
  return {
    kind: "thread",
    threadId: sender.threadId,
    title: info?.title ?? nameHint ?? threadDisplayTitle({ id: sender.threadId }),
    providerId: info?.providerId ?? null,
    canOpen: info !== undefined,
  };
}

export function resolveBbPrompt(
  prompt: string,
  threads: ReadonlyMap<string, ThreadInfo>,
): string {
  if (!prompt.includes("@thread:")) return prompt;
  return oneLine(
    replaceThreadReferences(
      prompt,
      (threadId) => threads.get(threadId)?.title ?? threadDisplayTitle({ id: threadId }),
    ),
  );
}

export function collectThreadReferenceIds(prompt: string, target: Set<string>): void {
  for (const match of prompt.matchAll(/@thread:([A-Za-z0-9_-]+)/g)) {
    const id = match[1];
    if (id) target.add(id);
  }
}

function purgeMissingThreads(
  ctx: ServerContext,
  threads: ReadonlyMap<string, ThreadInfo>,
  threadIds: Iterable<string>,
): Set<string> {
  const rooms = new Set<string>();
  for (const threadId of threadIds) {
    if (threads.has(threadId)) continue;
    for (const roomId of ctx.store.purgeThread(threadId)) rooms.add(roomId);
  }
  return rooms;
}

export async function loadThreadsAndPurge(
  ctx: ServerContext,
  threadIds: ReadonlyArray<string>,
): Promise<{
  threads: Map<string, ThreadInfo>;
  purgedRooms: Set<string>;
}> {
  const unique = [...new Set(threadIds)];
  const threads = await fetchThreads(ctx, unique);
  const purgedRooms = purgeMissingThreads(ctx, threads, unique);
  if (purgedRooms.size > 0) invalidateRooms(ctx, purgedRooms, true);
  return { threads, purgedRooms };
}

export function requireRoom(ctx: ServerContext, roomId: string): RoomRow {
  const room = ctx.store.getRoom(roomId);
  if (!room) refusal("not_found", `Room ${roomId} not found`);
  return room;
}

export function buildRoomSummary(
  ctx: ServerContext,
  room: RoomRow,
  threads: ReadonlyMap<string, ThreadInfo>,
  activeMembers: ReadonlyArray<MemberRow>,
): RoomSummary {
  const entries: RoomThread[] = [];
  // Membership is re-read after threads.list, so a concurrent add can be missing here.
  for (const member of activeMembers) {
    const info = threads.get(member.threadId);
    if (!info) continue;
    entries.push(toRoomThread(info));
  }
  const lastMessagedAt = ctx.store.lastMessagedAtByThread(room.id);
  entries.sort(
    (left, right) =>
      (lastMessagedAt.get(right.threadId) ?? Number.NEGATIVE_INFINITY) -
      (lastMessagedAt.get(left.threadId) ?? Number.NEGATIVE_INFINITY),
  );
  const byId = new Map(entries.map((entry) => [entry.threadId, entry]));
  const saved = room.lastRecipientThreadIds.filter((id) => {
    const entry = byId.get(id);
    return entry !== undefined && !entry.archived;
  });
  const lastRecipientThreadIds =
    saved.length > 0
      ? saved
      : entries
          .filter((entry) => !entry.archived)
          .slice(0, 1)
          .map((entry) => entry.threadId);
  return {
    id: room.id,
    name: room.name,
    open: room.closedAt === null,
    lastRecipientThreadIds,
    threads: entries,
    unread: ctx.store.hasUnreadInRoom(room.id),
    working: entries.some((entry) => entry.working),
    needsYou: entries.some((entry) => entry.needsYou),
  };
}

export function buildRemovedThreads(
  ctx: ServerContext,
  roomId: string,
  threads: ReadonlyMap<string, ThreadInfo>,
): RoomThread[] {
  const result: RoomThread[] = [];
  for (const member of ctx.store.listMembers(roomId)) {
    if (member.removedAt === null) continue;
    const info = threads.get(member.threadId);
    if (info) result.push(toRoomThread(info));
  }
  return result;
}
