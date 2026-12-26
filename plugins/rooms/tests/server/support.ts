import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";

import plugin from "../../src/server/index.ts";
import type { QueuedMessage, TimelineRow } from "../../src/server/timeline/senders.ts";

interface FakeThread {
  id: string;
  title: string;
  archivedAt?: number;
  status?: "active";
  hasPendingInteraction?: boolean;
}

interface FakePage {
  rows: TimelineRow[];
  pendingSteers: TimelineRow[];
  older?: number;
}

type FakeQueuedMessage = Pick<QueuedMessage, "id" | "createdAt"> & {
  content?: unknown[];
  payload?: unknown;
};

/** Rows are written without a thread; the fake stamps the one they are set on. */
function stampThread<T extends TimelineRow>(threadId: string, row: T): T {
  const stamped = { ...row, threadId, id: `${threadId}:${row.id}` };
  if (stamped.kind === "turn" && stamped.children) {
    stamped.children = stamped.children.map((child) => stampThread(threadId, child));
  }
  return stamped;
}

export function createRoomsTestHost() {
  let currentTime = 1_000;
  const threads = new Map<string, FakeThread>([
    ["thr_a", { id: "thr_a", title: "Alpha" }],
    ["thr_b", { id: "thr_b", title: "Beta" }],
    ["thr_c", { id: "thr_c", title: "Gamma" }],
  ]);
  const pages = new Map<string, FakePage>();
  const queued = new Map<string, FakeQueuedMessage[]>();
  const messages = new Map<string, TimelineRow>();
  let nextSequence = 100;
  let sendHandler: (args: { threadId: string }) => unknown = () => ({
    delivery: "sent",
    messageSequence: nextSequence++,
  });
  let commands: unknown[] = [];
  let timelineGate: () => unknown = () => undefined;

  let host = createFakePluginHost({
    pluginId: "rooms",
    sdk: {
      threads: {
        list: async ({ threadIds }: { threadIds: readonly string[] }) =>
          threadIds.flatMap((id) => {
            const thread = threads.get(id);
            if (!thread) return [];
            return [
              {
                titleFallback: null,
                projectId: "proj_1",
                providerId: "claude",
                environmentId: null,
                archivedAt: null,
                deletedAt: null,
                status: "idle",
                hasPendingInteraction: false,
                ...thread,
              },
            ];
          }),
        timeline: async (args: { threadId: string; beforeAnchorSeq?: number }) => {
          await timelineGate();
          const page = pages.get(`${args.threadId}:${args.beforeAnchorSeq ?? "newest"}`);
          return {
            rows: page?.rows ?? [],
            pendingSteers: page?.pendingSteers ?? [],
            timelinePage: {
              olderCursor:
                page?.older === undefined
                  ? null
                  : { anchorSeq: page.older, anchorId: `anchor:${page.older}` },
            },
          };
        },
        queuedMessages: {
          list: async ({ threadId }: { threadId: string }) =>
            (queued.get(threadId) ?? []).map((entry) => ({
              content: [],
              initiator: "user",
              originPluginId: null,
              payload: { kind: "inline" },
              sendAt: null,
              senderThreadId: null,
              state: "queued",
              systemNotice: null,
              threadId,
              ...entry,
            })),
        },
        message: async ({ threadId, seq }: { threadId: string; seq: number }) => {
          const message = messages.get(`${threadId}:${seq}`);
          if (!message) throw new Error("message_not_found");
          return { message };
        },
        send: async (args: { threadId: string }) => sendHandler(args),
        markRead: async () => ({ ok: true }),
      },
      projects: { commands: async () => ({ commands }) },
    } as never,
  });
  const load = (bb: typeof host.bb) => plugin(bb, { now: () => currentTime });
  load(host.bb);

  return {
    get host() {
      return host;
    },
    thread: (id: string) => threads.get(id)!,
    deleteThread: (id: string) => threads.delete(id),
    setNow(value: number) {
      currentTime = value;
    },
    /** `page` is the older page behind that cursor, and `older` the cursor after it. */
    setTimeline(
      threadId: string,
      rows: TimelineRow[],
      options: { page?: number; older?: number; pendingSteers?: TimelineRow[] } = {},
    ) {
      const stamp = (row: TimelineRow) => stampThread(threadId, row);
      pages.set(`${threadId}:${options.page ?? "newest"}`, {
        rows: rows.map(stamp),
        pendingSteers: (options.pendingSteers ?? []).map(stamp),
        older: options.older,
      });
    },
    setQueued(threadId: string, entries: FakeQueuedMessage[]) {
      queued.set(threadId, entries);
    },
    setMessage(threadId: string, seq: number, row: TimelineRow) {
      messages.set(`${threadId}:${seq}`, row);
    },
    setSendHandler(handler: typeof sendHandler) {
      sendHandler = handler;
    },
    setCommands(list: unknown[]) {
      commands = list;
    },
    setTimelineGate(gate: typeof timelineGate) {
      timelineGate = gate;
    },
    async reload() {
      host = await host.harness.lifecycle.reload(load);
    },
    callRpc: (method: string, input: unknown) =>
      host.harness.behavior.callRpc(method, input),
    callsTo: (method: string) =>
      host.harness.inspection.sdk.callsTo(method as never) as unknown[][],
    invalidations: () => host.harness.inspection.experimental_rpcInvalidations.length,
    dispose: () => host.harness.lifecycle.dispose(),
  };
}

type UserRow = Extract<TimelineRow, { kind: "conversation"; role: "user" }>;
type AssistantRow = Extract<TimelineRow, { kind: "conversation"; role: "assistant" }>;
type SystemRow = Extract<TimelineRow, { kind: "system" }>;
type TurnRow = Extract<TimelineRow, { kind: "turn" }>;

const base = <T extends string | null>(
  id: string,
  turnId: T,
  seq: number,
  at: number,
) => ({
  id: `${id}:${seq}`,
  threadId: "thr_a",
  turnId,
  sourceSeqStart: seq,
  sourceSeqEnd: seq,
  startedAt: at,
  createdAt: at,
});

type UserRowOptions = Partial<Omit<UserRow, "kind" | "turnRequest">> &
  Partial<Pick<UserRow["turnRequest"], "kind" | "status">>;

export function userRow(
  turnId: string | null,
  seq: number,
  at: number,
  text: string,
  { kind = "message", status = "accepted", ...rest }: UserRowOptions = {},
): UserRow {
  return {
    ...base("user", turnId, seq, at),
    kind: "conversation",
    role: "user",
    messageSeq: seq,
    text,
    attachments: null,
    mentions: [],
    initiator: "user",
    senderThreadId: null,
    systemMessageKind: "unlabeled",
    systemMessageSubject: null,
    turnRequest: { isGrouped: false, kind, status },
    ...rest,
  };
}

export function assistantRow(
  turnId: string,
  seq: number,
  at: number,
  text: string,
): AssistantRow {
  return {
    ...base("assistant", turnId, seq, at),
    kind: "conversation",
    role: "assistant",
    messageSeq: seq,
    text,
    attachments: null,
    turnRequest: null,
  };
}

export function errorRow(
  turnId: string,
  seq: number,
  at: number,
  detail: string,
): SystemRow {
  return {
    ...base("system", turnId, seq, at),
    kind: "system",
    systemKind: "error",
    status: "error",
    title: "Provider error",
    detail,
  };
}

/** A turn that ends 100 ms after it starts, unless it is still pending. */
export function turn(
  turnId: string,
  seq: number,
  at: number,
  prompt: string | null = null,
  reply: string | null = null,
  options: {
    end?: number;
    status?: TurnRow["status"];
    children?: TurnRow["children"];
    replySeq?: number;
    replyAt?: number;
  } = {},
): TimelineRow[] {
  const { status = "completed", replySeq = seq + 1 } = options;
  const end = status === "pending" ? null : (options.end ?? at + 100);
  const rows: TimelineRow[] = [
    {
      ...base("turn", turnId, seq, at),
      kind: "turn",
      sourceSeqEnd: replySeq,
      completedAt: end,
      createdAt: end ?? at,
      status,
      summaryCount: 0,
      children: options.children ?? null,
    },
  ];
  if (prompt !== null) rows.push(userRow(turnId, seq, at, prompt));
  if (reply !== null) {
    rows.push(assistantRow(turnId, replySeq, options.replyAt ?? end ?? at, reply));
  }
  return rows;
}
