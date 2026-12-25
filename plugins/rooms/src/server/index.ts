import { randomBytes } from "node:crypto";

import type { BbPluginApi } from "@get-bb/plugin-sdk";

import { roomsRpcContract } from "../shared/rooms.ts";
import { sendMessage } from "./send.ts";
import { RoomsStore, STORE_MIGRATIONS } from "./store.ts";
import {
  buildRoomSummary,
  fetchThreads,
  invalidateRooms,
  invalidateThreadRooms,
  loadThreadsAndPurge,
  refusal,
  requireRoom,
  type ServerContext,
} from "./threads.ts";
import {
  detectFinishedReplies,
  latestFinishedTurnEndedAt,
  loadTimeline,
} from "./timeline/load.ts";

interface RoomsPluginDeps {
  now?: () => number;
}

export default function plugin(bb: BbPluginApi, overrides: RoomsPluginDeps = {}) {
  const now = overrides.now ?? Date.now;
  const db = bb.storage.database();
  bb.storage.migrate(db, STORE_MIGRATIONS);
  const store = new RoomsStore(db);
  const READ_IGNORE_MS = 5_000;
  // bb marks a thread read when a message is sent to it, so ignore that briefly.
  const readIgnoreUntil = new Map<string, number>();
  const suppressRead = (threadId: string) => {
    readIgnoreUntil.set(threadId, now() + READ_IGNORE_MS);
  };
  const pendingRefresh = new Set<string>();
  const ctx: ServerContext = { bb, store, now, suppressRead, waitingThreads: new Set() };
  const detectReplies = (threadId: string) =>
    detectFinishedReplies(ctx, threadId).catch((error) => {
      bb.log.warn(`rooms: reply detection failed for ${threadId}: ${String(error)}`);
      return false;
    });
  bb.background.service("reply-catchup", {
    async start() {
      for (const threadId of store.allMemberThreadIds()) {
        if (await detectReplies(threadId)) invalidateThreadRooms(ctx, threadId, true);
      }
    },
  });

  function createRoomId(): string {
    for (;;) {
      const id = `room_${randomBytes(4).toString("hex")}`;
      if (!store.getRoom(id)) return id;
    }
  }

  bb.rpc.register(roomsRpcContract, {
    async listRooms() {
      const threads = (await loadThreadsAndPurge(ctx, store.allMemberThreadIds()))
        .threads;
      return {
        rooms: store
          .listRooms()
          .map((room) =>
            buildRoomSummary(ctx, room, threads, store.listActiveMembers(room.id)),
          ),
      };
    },
    async createRoom(input) {
      if (new Set(input.threadIds).size !== input.threadIds.length) {
        refusal("invalid", "Thread IDs must be unique");
      }
      const threads = await fetchThreads(ctx, input.threadIds);
      for (const threadId of input.threadIds) {
        if (!threads.has(threadId)) {
          refusal("not_found", `Thread ${threadId} was not found or was deleted`);
        }
      }
      const at = now();
      const id = createRoomId();
      store.createRoom({ id, name: input.name, createdAt: at });
      for (const threadId of input.threadIds) store.addMember(id, threadId, at);
      store.setLastRecipients(id, [input.threadIds[0]!]);
      invalidateRooms(ctx, [id], true);
      return buildRoomSummary(
        ctx,
        requireRoom(ctx, id),
        threads,
        store.listActiveMembers(id),
      );
    },
    updateRoom(input) {
      requireRoom(ctx, input.roomId);
      const closedAt =
        input.closed === undefined ? undefined : input.closed ? now() : null;
      store.updateRoom(input.roomId, input.name, closedAt);
      invalidateRooms(ctx, [input.roomId], true);
      return null;
    },
    deleteRoom(input) {
      requireRoom(ctx, input.roomId);
      store.deleteRoom(input.roomId);
      invalidateRooms(ctx, [input.roomId], true);
      return null;
    },
    async addThread(input) {
      requireRoom(ctx, input.roomId);
      if (store.getActiveMember(input.roomId, input.threadId)) return null;
      const threads = await fetchThreads(ctx, [input.threadId]);
      const info = threads.get(input.threadId);
      if (!info) {
        refusal("not_found", `Thread ${input.threadId} was not found or was deleted`);
      }
      store.addMember(input.roomId, input.threadId, now());
      invalidateRooms(ctx, [input.roomId], true);
      return null;
    },
    removeThread(input) {
      const room = requireRoom(ctx, input.roomId);
      if (!store.getActiveMember(input.roomId, input.threadId)) {
        refusal("invalid", `Thread ${input.threadId} is not in room ${room.id}`);
      }
      store.removeMember(input.roomId, input.threadId, now());
      invalidateRooms(ctx, [input.roomId], true);
      return null;
    },
    async markRead(input) {
      requireRoom(ctx, input.roomId);
      if (!store.markThreadRead(input.roomId, input.threadId, input.readAt)) return null;
      if (!store.hasUnreadInOtherRoom(input.threadId, input.roomId)) {
        try {
          const latestEndedAt = await latestFinishedTurnEndedAt(ctx, input.threadId);
          if (latestEndedAt !== null && latestEndedAt <= input.readAt) {
            await bb.sdk.threads.markRead({ threadId: input.threadId });
          }
        } catch (error) {
          bb.log.warn(`rooms: mark read failed for ${input.threadId}: ${String(error)}`);
        }
      }
      invalidateRooms(ctx, [input.roomId], true);
      return null;
    },
    async timeline(input) {
      return await loadTimeline(ctx, input.roomId, input.cursor);
    },
    async sendMessage(input) {
      return await sendMessage(ctx, input);
    },
  });

  const refresh = (threadId: string) => invalidateThreadRooms(ctx, threadId, true);
  bb.events.on("thread.active", ({ thread }) => {
    pendingRefresh.add(thread.id);
    refresh(thread.id);
  });
  bb.events.on("thread.archived", ({ thread }) => refresh(thread.id));
  bb.events.on("thread.unarchived", ({ thread }) => refresh(thread.id));
  bb.events.on("interaction.pending", ({ thread }) => {
    ctx.waitingThreads.add(thread.id);
    refresh(thread.id);
  });
  const detectAndRefresh = async (threadId: string) => {
    await detectReplies(threadId);
    invalidateThreadRooms(ctx, threadId, true);
  };
  bb.events.on("thread.idle", ({ thread }) => detectAndRefresh(thread.id));
  bb.events.on("thread.failed", ({ thread }) => detectAndRefresh(thread.id));
  bb.events.on("thread.deleted", ({ thread }) => {
    pendingRefresh.delete(thread.id);
    ctx.waitingThreads.delete(thread.id);
    invalidateRooms(ctx, store.purgeThread(thread.id), true);
  });
  bb.events.on("message.queued", ({ entry }) => {
    invalidateThreadRooms(ctx, entry.threadId, false);
  });
  bb.events.on("message.dispatched", async ({ entry }) => {
    pendingRefresh.add(entry.threadId);
    store.markQueuedDispatched(entry.id, now());
    suppressRead(entry.threadId);
    invalidateThreadRooms(ctx, entry.threadId, false);
    const changed = await detectReplies(entry.threadId);
    if (changed) invalidateThreadRooms(ctx, entry.threadId, true);
  });
  bb.events.on("message.cancelled", ({ entry }) => {
    store.deleteMessageByQueuedId(entry.id);
    invalidateThreadRooms(ctx, entry.threadId, false);
  });
  bb.events.on("experimental_thread.read", ({ thread }) => {
    if ((readIgnoreUntil.get(thread.id) ?? 0) > now()) return;
    const roomIds = store.roomsForThread(thread.id);
    const at = now();
    let changed = false;
    for (const roomId of roomIds) {
      if (store.markThreadRead(roomId, thread.id, at)) changed = true;
    }
    if (changed) invalidateRooms(ctx, roomIds, true);
  });
  // bb emits no interaction-resolution event, so check waiting threads here.
  bb.events.on("experimental_thread.events", async ({ thread }) => {
    let refresh = pendingRefresh.delete(thread.id);
    if (ctx.waitingThreads.has(thread.id)) {
      const info = (await fetchThreads(ctx, [thread.id])).get(thread.id);
      if (info && !info.hasPendingInteraction) {
        ctx.waitingThreads.delete(thread.id);
        refresh = true;
      }
    }
    if (refresh) invalidateThreadRooms(ctx, thread.id, true);
  });
}
