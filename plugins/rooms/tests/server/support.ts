import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";

import plugin from "../../src/server/index.ts";
import type { QueuedMessage, TimelineRow } from "../../src/server/timeline/senders.ts";

export interface FakeThread {
  id: string;
  title: string | null;
  projectId: string;
  archivedAt?: number | null;
  status?: "active" | "idle" | "error" | "pending" | "starting" | "stopping";
  hasPendingInteraction?: boolean;
}

interface FakeTimelinePage {
  rows: TimelineRow[];
  olderCursor?: { anchorSeq: number; anchorId: string } | null;
}

interface FakeQueuedMessage {
  id: string;
  content?: unknown[];
  createdAt?: number;
  payload?: unknown;
}

export interface FakeHostOptions {
  now?: number;
  threads?: FakeThread[];
}

function toQueuedMessage(threadId: string, entry: FakeQueuedMessage): QueuedMessage {
  return {
    content: entry.content ?? [],
    createdAt: entry.createdAt ?? 0,
    id: entry.id,
    initiator: "user",
    originPluginId: null,
    payload: entry.payload ?? { kind: "inline" },
    sendAt: null,
    senderThreadId: null,
    state: "queued",
    systemNotice: null,
    threadId,
  } as unknown as QueuedMessage;
}

export function createRoomsTestHost(options: FakeHostOptions = {}) {
  let currentTime = options.now ?? 1_000_000;
  const threads = new Map<string, FakeThread>();
  for (const thread of options.threads ?? []) threads.set(thread.id, thread);
  const latestTimeline = new Map<string, FakeTimelinePage>();
  const olderTimeline = new Map<string, FakeTimelinePage>();
  const queuedByThread = new Map<string, FakeQueuedMessage[]>();
  const messages = new Map<string, Map<number, Record<string, unknown>>>();
  let nextSequence = 100;
  let sendHandler: (args: Record<string, unknown>) => unknown = () => ({
    ok: true,
    delivery: "sent",
    messageSequence: nextSequence++,
  });
  let timelineGate: (() => Promise<void> | void) | undefined;

  function timelinePage(
    threadId: string,
    cursor: { anchorSeq: number; anchorId: string } | null,
  ): unknown {
    const page = cursor
      ? olderTimeline.get(`${threadId}:${cursor.anchorSeq}:${cursor.anchorId}`)
      : latestTimeline.get(threadId);
    return {
      rows: page?.rows ?? [],
      timelinePage: { olderCursor: page?.olderCursor ?? null },
    };
  }

  let activeHost = createFakePluginHost({
    pluginId: "rooms",
    sdk: {
      threads: {
        list: async (args: { threadIds?: readonly string[] }) => {
          const ids = args.threadIds ?? [...threads.keys()];
          const result: unknown[] = [];
          for (const id of ids) {
            const thread = threads.get(id);
            if (!thread) continue;
            result.push({
              id: thread.id,
              title: thread.title,
              titleFallback: null,
              projectId: thread.projectId,
              providerId: "claude",
              archivedAt: thread.archivedAt ?? null,
              deletedAt: null,
              status: thread.status ?? "idle",
              latestAttentionAt: 0,
              hasPendingInteraction: thread.hasPendingInteraction ?? false,
            });
          }
          return result;
        },
        timeline: async (args: {
          threadId: string;
          beforeAnchorSeq?: number;
          beforeAnchorId?: string;
        }) => {
          await Promise.resolve();
          if (timelineGate) await timelineGate();
          return timelinePage(
            args.threadId,
            args.beforeAnchorId !== undefined && args.beforeAnchorSeq !== undefined
              ? { anchorSeq: args.beforeAnchorSeq, anchorId: args.beforeAnchorId }
              : null,
          );
        },
        queuedMessages: {
          list: async (args: { threadId: string }) =>
            (queuedByThread.get(args.threadId) ?? []).map((entry) =>
              toQueuedMessage(args.threadId, entry),
            ),
        },
        message: async (args: { threadId: string; seq: number }) => {
          const message = messages.get(args.threadId)?.get(args.seq);
          if (!message) throw new Error("message_not_found");
          return { message, before: [], after: [] };
        },
        send: async (args: Record<string, unknown>) => sendHandler(args),
        markRead: async () => ({ ok: true }),
      },
    } as never,
  });

  const api = {
    get host() {
      return activeHost;
    },
    setNow(value: number) {
      currentTime = value;
    },
    getThread(id: string): FakeThread | undefined {
      return threads.get(id);
    },
    deleteThreadFromSdk(id: string) {
      threads.delete(id);
    },
    setTimeline(threadId: string, page: FakeTimelinePage) {
      latestTimeline.set(threadId, page);
    },
    setOlderTimeline(
      threadId: string,
      cursor: { anchorSeq: number; anchorId: string },
      page: FakeTimelinePage,
    ) {
      olderTimeline.set(`${threadId}:${cursor.anchorSeq}:${cursor.anchorId}`, page);
    },
    setQueued(threadId: string, entries: FakeQueuedMessage[]) {
      queuedByThread.set(threadId, entries);
    },
    setMessage(threadId: string, seq: number, message: Record<string, unknown>) {
      let bySeq = messages.get(threadId);
      if (!bySeq) {
        bySeq = new Map();
        messages.set(threadId, bySeq);
      }
      bySeq.set(seq, message);
    },
    setSendHandler(handler: (args: Record<string, unknown>) => unknown) {
      sendHandler = handler;
    },
    setTimelineGate(gate: (() => Promise<void> | void) | undefined) {
      timelineGate = gate;
    },
    async load() {
      plugin(activeHost.bb, { now: () => currentTime });
    },
    async reload() {
      activeHost = await activeHost.harness.lifecycle.reload((bb) =>
        plugin(bb, { now: () => currentTime }),
      );
    },
    async callRpc(method: string, input: unknown) {
      return activeHost.harness.behavior.callRpc(method, input);
    },
    async dispose() {
      await activeHost.harness.lifecycle.dispose();
    },
    invalidations() {
      return activeHost.harness.inspection.experimental_rpcInvalidations;
    },
  };
  return api;
}

type UserTimelineRow = Extract<TimelineRow, { kind: "conversation"; role: "user" }>;
type AssistantTimelineRow = Extract<
  TimelineRow,
  { kind: "conversation"; role: "assistant" }
>;
type TurnTimelineRow = Extract<TimelineRow, { kind: "turn" }>;
type SystemTimelineRow = Extract<TimelineRow, { kind: "system" }>;

export interface UserRowOptions {
  threadId?: string;
  turnId: string | null;
  seq: number;
  text: string;
  at?: number;
  initiator?: UserTimelineRow["initiator"];
  senderThreadId?: string | null;
  systemMessageKind?: UserTimelineRow["systemMessageKind"];
  systemMessageSubject?: UserTimelineRow["systemMessageSubject"];
  kind?: UserTimelineRow["turnRequest"]["kind"];
}

export function userRow(args: UserRowOptions): UserTimelineRow {
  const threadId = args.threadId ?? "thr_a";
  const at = args.at ?? 1_000;
  return {
    attachments: null,
    createdAt: at,
    id: `${threadId}:user:${args.seq}`,
    initiator: args.initiator ?? "user",
    kind: "conversation",
    mentions: [],
    messageSeq: args.seq,
    role: "user",
    senderThreadId: args.senderThreadId ?? null,
    sourceSeqEnd: args.seq,
    sourceSeqStart: args.seq,
    startedAt: at,
    systemMessageKind: args.systemMessageKind ?? "unlabeled",
    systemMessageSubject: args.systemMessageSubject ?? null,
    text: args.text,
    threadId,
    turnId: args.turnId,
    turnRequest: {
      isGrouped: false,
      kind: args.kind ?? "message",
      status: "accepted",
    },
  };
}

export function assistantRow(args: {
  threadId?: string;
  turnId: string | null;
  seq: number;
  text: string;
  at?: number;
}): AssistantTimelineRow {
  const threadId = args.threadId ?? "thr_a";
  const at = args.at ?? 1_000;
  return {
    attachments: null,
    createdAt: at,
    id: `${threadId}:assistant:${args.seq}`,
    kind: "conversation",
    messageSeq: args.seq,
    role: "assistant",
    sourceSeqEnd: args.seq,
    sourceSeqStart: args.seq,
    startedAt: at,
    text: args.text,
    threadId,
    turnId: args.turnId,
    turnRequest: null,
  };
}

export function systemRow(args: {
  threadId?: string;
  turnId: string | null;
  seq: number;
  title: string;
  at?: number;
  detail?: string | null;
  status?: SystemTimelineRow["status"];
  systemKind?: "debug" | "error" | "reconnect";
}): SystemTimelineRow {
  const threadId = args.threadId ?? "thr_a";
  const at = args.at ?? 1_000;
  return {
    createdAt: at,
    detail: args.detail ?? null,
    id: `${threadId}:system:${args.seq}`,
    kind: "system",
    sourceSeqEnd: args.seq,
    sourceSeqStart: args.seq,
    startedAt: at,
    status: args.status ?? null,
    systemKind: args.systemKind ?? "debug",
    threadId,
    title: args.title,
    turnId: args.turnId,
  };
}

function turnRow(args: {
  threadId?: string;
  turnId: string;
  seq: number;
  at?: number;
  end?: number | null;
  endSeq?: number;
  status?: TurnTimelineRow["status"];
}): TurnTimelineRow {
  const threadId = args.threadId ?? "thr_a";
  const at = args.at ?? 1_000;
  const status = args.status ?? "completed";
  const completedAt =
    args.end !== undefined ? args.end : status === "pending" ? null : at;
  return {
    children: null,
    completedAt,
    createdAt: completedAt ?? at,
    id: `${threadId}:turn:${args.turnId}:${args.seq}`,
    kind: "turn",
    sourceSeqEnd: args.endSeq ?? args.seq + 1,
    sourceSeqStart: args.seq,
    startedAt: at,
    status,
    summaryCount: 0,
    threadId,
    turnId: args.turnId,
  };
}

interface TurnOptions {
  end?: number | null;
  endSeq?: number;
  status?: TurnTimelineRow["status"];
  reply?: { seq?: number; at?: number };
}

export function turn(
  threadId: string,
  turnId: string,
  seq: number,
  at: number,
  prompt: string | null = null,
  reply: string | null = null,
  options: TurnOptions = {},
): TimelineRow[] {
  const status = options.status ?? "completed";
  const end = options.end !== undefined ? options.end : status === "pending" ? null : at;
  const endSeq = options.endSeq ?? seq + 1;
  const rows: TimelineRow[] = [
    turnRow({
      threadId,
      turnId,
      seq,
      at,
      end,
      endSeq,
      status,
    }),
  ];
  if (prompt !== null) {
    rows.push(userRow({ threadId, turnId, seq, at, text: prompt }));
  }
  if (reply !== null) {
    rows.push(
      assistantRow({
        threadId,
        turnId,
        seq: options.reply?.seq ?? endSeq,
        at: options.reply?.at ?? end ?? at,
        text: reply,
      }),
    );
  }
  return rows;
}
