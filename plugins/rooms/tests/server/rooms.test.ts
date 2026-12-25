import { afterEach, describe, expect, it } from "vitest";

import {
  assistantRow,
  createRoomsTestHost,
  turn,
  userRow,
  type FakeHostOptions,
  type FakeThread,
} from "./support.ts";

const hosts: Array<ReturnType<typeof createRoomsTestHost>> = [];

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.dispose();
});

type Host = ReturnType<typeof createRoomsTestHost>;
type Row = Record<string, unknown>;

const baseThreads = (): FakeThread[] => [
  { id: "thr_a", title: "Alpha", projectId: "proj_1" },
  { id: "thr_b", title: "Beta", projectId: "proj_2" },
];

const dsAndClaude = (): FakeThread[] => [
  { id: "thr_ds", title: "ds", projectId: "proj_1" },
  { id: "thr_claude", title: "claude", projectId: "proj_1" },
];

async function setup(options: FakeHostOptions = {}) {
  const fake = createRoomsTestHost({ threads: baseThreads(), now: 1_000, ...options });
  hosts.push(fake);
  await fake.load();
  return fake;
}

async function createRoom(fake: Host, name: string, threadIds: string[]) {
  return (await fake.callRpc("createRoom", { name, threadIds })) as Row & { id: string };
}

async function send(
  fake: Host,
  roomId: string,
  threadIds: string | string[],
  text: string,
  mode = "auto",
  extra: Row = {},
) {
  return (await fake.callRpc("sendMessage", {
    roomId,
    threadIds: typeof threadIds === "string" ? [threadIds] : threadIds,
    input: [{ type: "text", text }],
    mode,
    ...extra,
  })) as Row[];
}

async function timeline(fake: Host, roomId: string, cursor?: string) {
  return (await fake.callRpc("timeline", cursor ? { roomId, cursor } : { roomId })) as {
    room: Row;
    removedThreads: Row[];
    turns: Row[];
    pending: Row[];
    nextCursor: string | null;
    completeSince: number | null;
  };
}

async function listRooms(fake: Host) {
  return (await fake.callRpc("listRooms", null)) as {
    rooms: Array<Row & { threads: Row[] }>;
  };
}

type SentInputPart = { type?: string; text?: string; visibility?: string };

function sentInputs(fake: Host): SentInputPart[][] {
  return fake.host.harness.inspection.sdk
    .callsTo("threads.send")
    .map((call) => (call[0] as { input: SentInputPart[] }).input);
}

const emit = (
  fake: Host,
  event: Parameters<Host["host"]["harness"]["behavior"]["emitThreadEvent"]>[0],
  threadId: string,
) =>
  fake.host.harness.behavior.emitThreadEvent(event, {
    thread: { id: threadId },
    entry: { id: "q_1", threadId, state: "claimed" },
  } as never);

const markRead = (fake: Host, roomId: string, threadId: string, readAt: number) =>
  fake.callRpc("markRead", { roomId, threadId, readAt });

async function ask(fake: Host, roomId: string) {
  await send(fake, roomId, "thr_a", "question");
  fake.setTimeline("thr_a", {
    rows: turn("thr_a", "ta", 100, 2_100, "question", "answer", { end: 2_200 }),
  });
  await emit(fake, "thread.idle", "thr_a");
}

describe("rooms RPC", () => {
  it("reads turns during membership with a removed thread and working cues", async () => {
    const fake = await setup({
      threads: [
        { ...baseThreads()[0]!, status: "active", hasPendingInteraction: true },
        baseThreads()[1]!,
      ],
    });
    const room = await createRoom(fake, "Login page", ["thr_a", "thr_b"]);
    fake.setTimeline("thr_a", {
      rows: [
        ...turn("thr_a", "turn_a1", 1, 2_000, "first", "answer one", { end: 2_500 }),
        ...turn("thr_a", "turn_a2", 10, 6_000, "still working", null, {
          status: "pending",
        }),
      ],
    });
    fake.setTimeline("thr_b", {
      rows: [
        ...turn("thr_b", "turn_b0", 1, 500, "before", "before reply", { end: 600 }),
        ...turn("thr_b", "turn_b1", 5, 3_000, "during", "late reply", { end: 9_000 }),
        ...turn("thr_b", "turn_b2", 7, 7_000, "after", "after reply", { end: 7_100 }),
      ],
    });
    fake.setNow(5_000);
    await fake.callRpc("removeThread", { roomId: room.id, threadId: "thr_b" });
    fake.setNow(12_000);
    const current = await timeline(fake, room.id);
    expect(current.turns.map((t) => t.turnId)).toEqual(["turn_a1", "turn_b1", "turn_a2"]);
    expect(current.room.working).toBe(true);
    expect((current.room.threads as Row[]).map((t) => t.threadId)).toEqual(["thr_a"]);
    expect(current.removedThreads).toEqual([
      expect.objectContaining({ threadId: "thr_b", archived: false }),
    ]);
  });

  it("orders room threads by latest message, then added order", async () => {
    const fake = await setup({
      threads: [
        { id: "thr_a", title: "Alpha", projectId: "proj_1" },
        { id: "thr_b", title: "Beta", projectId: "proj_2" },
        { id: "thr_c", title: "Gamma", projectId: "proj_3" },
      ],
    });
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b", "thr_c"]);
    fake.setNow(2_000);
    await send(fake, room.id, "thr_c", "hello");
    expect((await listRooms(fake)).rooms[0]!.threads.map((t) => t.threadId)).toEqual([
      "thr_c",
      "thr_a",
      "thr_b",
    ]);
    fake.setNow(3_000);
    await send(fake, room.id, "thr_b", "hello");
    expect((await listRooms(fake)).rooms[0]!.threads.map((t) => t.threadId)).toEqual([
      "thr_b",
      "thr_c",
      "thr_a",
    ]);
  });
});

describe("sending and room context", () => {
  it("quotes a reply in sent context", async () => {
    const fake = await setup({ threads: dsAndClaude() });
    const room = await createRoom(fake, "Login page", ["thr_ds", "thr_claude"]);
    fake.setTimeline("thr_claude", {
      rows: turn(
        "thr_claude",
        "c1",
        40,
        1_200,
        "review the implementation",
        "Looks close.\nFix two things.",
        { end: 1_300, endSeq: 52, reply: { seq: 52, at: 1_300 } },
      ),
    });
    fake.setMessage(
      "thr_claude",
      52,
      assistantRow({
        threadId: "thr_claude",
        turnId: "c1",
        seq: 52,
        at: 1_300,
        text: "Looks close.\nFix two things.",
      }) as unknown as Row,
    );
    fake.setNow(2_000);
    await send(fake, room.id, "thr_ds", "please apply the feedback", "auto", {
      quote: { threadId: "thr_claude", messageSeq: 52 },
    });
    const part = sentInputs(fake)[0]!.at(-1)!;
    expect(part).toMatchObject({ type: "text", visibility: "agent-only" });
    const context = part.text!;
    expect(context).toContain(
      "The user quoted @thread:thr_claude#msg=52: Looks close. Fix two things.",
    );
    expect(context).not.toContain("- @thread:thr_claude#msg=52: Looks close");
  });

  it("keeps read and context positions when a thread is removed and added again", async () => {
    const fake = await setup({ threads: dsAndClaude() });
    const room = await createRoom(fake, "Room", ["thr_ds", "thr_claude"]);
    const firstTurn = turn("thr_claude", "c1", 1, 1_100, "first prompt", "first reply", {
      end: 1_200,
    });
    fake.setTimeline("thr_claude", { rows: firstTurn });
    fake.setNow(2_000);
    await send(fake, room.id, "thr_ds", "one");
    expect(sentInputs(fake)[0]!.at(-1)!.text!).toContain("first prompt");
    fake.setTimeline("thr_ds", {
      rows: turn("thr_ds", "d1", 100, 2_100, "one", "answer", { end: 2_200 }),
    });
    fake.setNow(3_000);
    await emit(fake, "thread.idle", "thr_ds");
    await markRead(fake, room.id, "thr_ds", 2_200);
    expect((await timeline(fake, room.id)).room.unread).toBe(false);
    fake.setNow(4_000);
    await fake.callRpc("removeThread", { roomId: room.id, threadId: "thr_ds" });
    fake.setNow(5_000);
    await fake.callRpc("addThread", { roomId: room.id, threadId: "thr_ds" });
    fake.setTimeline("thr_ds", {
      rows: [
        ...turn("thr_ds", "d1", 100, 2_100, "one", "answer", { end: 2_200 }),
        ...turn("thr_ds", "gap", 105, 4_500, "gap prompt", "gap reply", { end: 4_600 }),
      ],
    });
    fake.setTimeline("thr_claude", {
      rows: [
        ...firstTurn,
        ...turn("thr_claude", "c2", 3, 2_500, "second prompt", "second reply", {
          end: 2_600,
        }),
      ],
    });
    fake.setNow(6_000);
    await send(fake, room.id, "thr_ds", "two");
    const context = sentInputs(fake).at(-1)!.at(-1)!.text!;
    expect(context).not.toContain("first prompt");
    expect(context).toContain("second prompt");
    expect(context).toContain("second reply");
    await emit(fake, "thread.idle", "thr_ds");
    const current = await timeline(fake, room.id);
    expect(current.turns.map((t) => t.turnId)).toEqual(["c1", "d1", "c2", "gap"]);
    expect(
      (current.room.threads as Row[]).filter((t) => t.threadId === "thr_ds"),
    ).toHaveLength(1);
    expect(current.turns.find((t) => t.turnId === "d1")?.unread).toBe(false);
  });

  it("labels queued prompts, matches them after dispatch, and ignores undispatched ones", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b"]);
    fake.setMessage(
      "thr_claude",
      10,
      userRow({
        threadId: "thr_claude",
        turnId: "c0",
        seq: 10,
        at: 900,
        text: "quoted earlier",
      }) as unknown as Row,
    );
    let queued = true;
    let queuedId = "q_1";
    fake.setSendHandler((args) =>
      queued
        ? {
            ok: true,
            delivery: "queued",
            queuedMessage: {
              id: queuedId,
              threadId: args.threadId,
              content: [],
              state: "queued",
            },
          }
        : { ok: true, delivery: "sent", messageSequence: 100 },
    );
    fake.setNow(2_000);
    expect(
      await send(fake, room.id, "thr_a", "queued prompt", "queue-if-active", {
        quote: { threadId: "thr_claude", messageSeq: 10 },
      }),
    ).toEqual([{ threadId: "thr_a", delivery: "queued", queuedMessageId: "q_1" }]);
    fake.setQueued("thr_a", [
      { id: "q_1", content: [{ type: "text", text: "queued prompt" }], createdAt: 2_000 },
      { id: "q_retry", payload: { kind: "retry" }, createdAt: 2_001 },
    ]);
    const first = await timeline(fake, room.id);
    expect(first.pending.find((p) => p.queuedMessageId === "q_1")).toMatchObject({
      prompt: "queued prompt",
      retry: false,
      label: {
        roomId: room.id,
        roomName: "Room",
        groupId: null,
        quote: { threadId: "thr_claude", messageSeq: 10 },
      },
    });
    expect(first.pending.find((p) => p.queuedMessageId === "q_retry")).toMatchObject({
      retry: true,
    });
    fake.setQueued("thr_a", []);
    fake.setNow(3_000);
    await emit(fake, "message.dispatched", "thr_a");
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "turn_q", 700, 2_500, "queued prompt\n", "done queued", {
        end: 2_600,
      }),
    });
    const afterDispatch = await timeline(fake, room.id);
    expect(afterDispatch.pending).toEqual([]);
    expect(afterDispatch.turns[0]?.label).toMatchObject({
      roomId: room.id,
      quote: { threadId: "thr_claude", messageSeq: 10 },
    });

    queuedId = "q_continue";
    fake.setNow(4_000);
    await send(fake, room.id, "thr_a", "continue", "queue-if-active");
    fake.setQueued("thr_a", [
      {
        id: "q_continue",
        content: [{ type: "text", text: "continue" }],
        createdAt: 4_000,
      },
    ]);
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "typed", 40, 4_100, "continue", "typed reply", { end: 4_200 }),
    });
    queued = false;
    fake.setNow(4_300);
    await send(fake, room.id, "thr_b", "context trigger");
    expect((await timeline(fake, room.id)).turns[0]?.label).toBeNull();
  });

  it("reports partial failures, saves reached recipients and refuses all failed", async () => {
    const fake = await setup({
      threads: [
        { id: "thr_a", title: "Alpha", projectId: "proj_1" },
        { id: "thr_b", title: "Beta", projectId: "proj_2" },
        { id: "thr_c", title: "Gamma", projectId: "proj_3", archivedAt: 500 },
      ],
    });
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b", "thr_c"]);
    fake.setSendHandler((args) => {
      if (args.threadId === "thr_b") throw new Error("send exploded");
      return { ok: true, delivery: "sent", messageSequence: 101 };
    });
    fake.setNow(2_000);
    expect(await send(fake, room.id, ["thr_a", "thr_b", "thr_c"], "hello")).toEqual([
      { threadId: "thr_a", delivery: "sent", messageSequence: 101 },
      { threadId: "thr_b", delivery: "failed", error: "send exploded" },
      {
        threadId: "thr_c",
        delivery: "failed",
        error: expect.stringMatching(/archived/i),
      },
    ]);
    expect(
      (await listRooms(fake)).rooms.find((entry) => entry.id === room.id)
        ?.lastRecipientThreadIds,
    ).toEqual(["thr_a"]);
    await expect(send(fake, room.id, ["thr_b", "thr_c"], "again")).rejects.toThrow(
      /send exploded/,
    );
  });

  it("shares one group id across a multi-thread send and leaves single sends ungrouped", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b"]);
    fake.setNow(2_000);
    const group = await send(fake, room.id, ["thr_a", "thr_b"], "group prompt");
    const seqA = group[0]!.messageSequence as number;
    const seqB = group[1]!.messageSequence as number;
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "ta", seqA, 2_100, "group prompt", "a reply", { end: 2_200 }),
    });
    fake.setTimeline("thr_b", {
      rows: turn("thr_b", "tb", seqB, 2_100, "group prompt", "b reply", { end: 2_200 }),
    });
    let current = await timeline(fake, room.id);
    const labelA = current.turns.find((t) => t.turnId === "ta")?.label as Row;
    const labelB = current.turns.find((t) => t.turnId === "tb")?.label as Row;
    expect(labelA.groupId).toBeTruthy();
    expect(labelB.groupId).toBe(labelA.groupId);

    fake.setNow(3_000);
    const single = await send(fake, room.id, "thr_a", "single prompt");
    const seqSingle = single[0]!.messageSequence as number;
    fake.setTimeline("thr_a", {
      rows: [
        ...turn("thr_a", "ta", seqA, 2_100, "group prompt", "a reply", { end: 2_200 }),
        ...turn("thr_a", "ts", seqSingle, 3_100, "single prompt", "solo", {
          end: 3_200,
        }),
      ],
    });
    current = await timeline(fake, room.id);
    expect(current.turns.find((t) => t.turnId === "ts")?.label).toMatchObject({
      groupId: null,
    });
  });

  it("adds the other recipients to group context and skips repeated group prompts later", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b"]);
    fake.setNow(2_000);
    const group = await send(fake, room.id, ["thr_a", "thr_b"], "shared prompt");
    const contexts = sentInputs(fake)
      .slice(0, 2)
      .map((parts) => parts.at(-1)!.text!);
    expect(contexts[0]).toContain("\n\nAlso sent to @thread:thr_b");
    expect(contexts[1]).toContain("\n\nAlso sent to @thread:thr_a");
    const seqA = group[0]!.messageSequence as number;
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "ta", seqA, 2_100, "shared prompt", "alpha reply", {
        end: 2_200,
      }),
    });
    fake.setNow(3_000);
    await send(fake, room.id, "thr_b", "follow up");
    const laterContext = sentInputs(fake).at(-1)!.at(-1)!.text!;
    expect(laterContext).not.toContain("Also sent to");
    expect(laterContext).not.toContain("shared prompt");
    expect(laterContext).toContain("- @thread:thr_a#msg=");
    expect(laterContext).toContain("alpha reply");
  });

  it("stores each recipient's message while a slower send is still pending", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b"]);
    let releaseB!: (value: unknown) => void;
    const slowB = new Promise((resolve) => (releaseB = resolve));
    fake.setSendHandler((args) => {
      if (args.threadId === "thr_b") return slowB;
      return { ok: true, delivery: "sent", messageSequence: 100 };
    });
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "ta", 100, 2_100, "hello", "alpha reply", { end: 2_200 }),
    });
    fake.setNow(2_000);
    const pending = send(fake, room.id, ["thr_a", "thr_b"], "hello");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await emit(fake, "thread.idle", "thr_a");
    const current = await timeline(fake, room.id);
    releaseB({ ok: true, delivery: "sent", messageSequence: 200 });
    const results = await pending;
    expect(results.map((result) => result.threadId)).toEqual(["thr_a", "thr_b"]);
    expect(current.room.unread).toBe(true);
  });
});

describe("archive and live updates", () => {
  it("marks archived threads readable and drops deleted threads", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b"]);
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "a1", 1, 1_100, "alpha prompt", "alpha reply", { end: 1_200 }),
    });
    fake.setTimeline("thr_b", {
      rows: turn("thr_b", "b1", 1, 1_300, "beta prompt", "beta reply", { end: 1_400 }),
    });
    fake.getThread("thr_a")!.archivedAt = 2_000;
    fake.setNow(2_500);
    let current = await timeline(fake, room.id);
    expect(current.turns.map((t) => t.turnId)).toEqual(["a1", "b1"]);
    expect(
      (current.room.threads as Row[]).find((t) => t.threadId === "thr_a"),
    ).toMatchObject({
      archived: true,
    });
    await expect(send(fake, room.id, "thr_a", "no")).rejects.toThrow(/archived/i);
    fake.deleteThreadFromSdk("thr_b");
    fake.setNow(3_000);
    current = await timeline(fake, room.id);
    expect(current.turns.map((t) => t.turnId)).toEqual(["a1"]);
    expect((current.room.threads as Row[]).map((t) => t.threadId)).toEqual(["thr_a"]);
    await expect(send(fake, room.id, "thr_b", "gone")).rejects.toThrow(
      /deleted|not found/i,
    );
  });

  it("refreshes thread events only once after active or dispatched", async () => {
    const fake = await setup();
    await createRoom(fake, "Room", ["thr_a"]);
    const count = () => fake.invalidations().length;
    const before = count();
    await emit(fake, "experimental_thread.events", "thr_a");
    expect(count()).toBe(before);
    await emit(fake, "thread.active", "thr_a");
    const afterActive = count();
    await emit(fake, "experimental_thread.events", "thr_a");
    expect(count()).toBe(afterActive + 1);
    await emit(fake, "experimental_thread.events", "thr_a");
    expect(count()).toBe(afterActive + 1);
    await emit(fake, "message.dispatched", "thr_a");
    const afterDispatch = count();
    await emit(fake, "experimental_thread.events", "thr_a");
    expect(count()).toBe(afterDispatch + 1);
    await emit(fake, "experimental_thread.events", "thr_a");
    expect(count()).toBe(afterDispatch + 1);
  });

  it("clears needs you after an interaction is answered, including after a restart", async () => {
    const fake = await setup();
    await createRoom(fake, "Room", ["thr_a"]);
    const thread = fake.getThread("thr_a")!;
    const needsYou = async () => (await listRooms(fake)).rooms[0]!.needsYou;
    thread.hasPendingInteraction = true;
    await emit(fake, "interaction.pending", "thr_a");
    expect(await needsYou()).toBe(true);
    thread.hasPendingInteraction = false;
    let before = fake.invalidations().length;
    await emit(fake, "experimental_thread.events", "thr_a");
    expect(fake.invalidations().length).toBe(before + 1);
    expect(await needsYou()).toBe(false);
    thread.hasPendingInteraction = true;
    await fake.reload();
    expect(await needsYou()).toBe(true);
    thread.hasPendingInteraction = false;
    before = fake.invalidations().length;
    await emit(fake, "experimental_thread.events", "thr_a");
    expect(fake.invalidations().length).toBe(before + 1);
    expect(await needsYou()).toBe(false);
  });
});

describe("read state per reply", () => {
  it("marks a reply unread only in the asking room and keeps it read when events repeat", async () => {
    const fake = await setup();
    const asked = await createRoom(fake, "Asked", ["thr_a"]);
    const other = await createRoom(fake, "Other", ["thr_a"]);
    fake.setNow(3_000);
    await ask(fake, asked.id);
    await emit(fake, "experimental_thread.read", "thr_a");
    let askedTimeline = await timeline(fake, asked.id);
    const otherTimeline = await timeline(fake, other.id);
    expect(askedTimeline.room.unread).toBe(true);
    expect(askedTimeline.turns[0]?.unread).toBe(true);
    expect(otherTimeline.room.unread).toBe(false);
    expect(otherTimeline.turns[0]?.unread).toBe(false);
    await markRead(fake, asked.id, "thr_a", 2_200);
    expect(fake.host.harness.inspection.sdk.callsTo("threads.markRead")).toHaveLength(1);
    askedTimeline = await timeline(fake, asked.id);
    expect(askedTimeline.room.unread).toBe(false);
    expect(askedTimeline.turns[0]?.unread).toBe(false);
    await emit(fake, "thread.idle", "thr_a");
    expect((await timeline(fake, asked.id)).turns[0]?.unread).toBe(false);
    await markRead(fake, asked.id, "thr_a", 2_200);
    expect(fake.host.harness.inspection.sdk.callsTo("threads.markRead")).toHaveLength(1);
  });

  it("calls native markRead only after other rooms and newer replies are read", async () => {
    const fake = await setup();
    const asked = await createRoom(fake, "Asked", ["thr_a"]);
    const other = await createRoom(fake, "Other", ["thr_a"]);
    const nativeReads = () =>
      fake.host.harness.inspection.sdk.callsTo("threads.markRead").length;
    fake.setNow(2_000);
    await ask(fake, asked.id);
    const first = turn("thr_a", "ta", 100, 2_100, "question", "answer", { end: 2_200 });
    fake.setNow(3_000);
    await send(fake, other.id, "thr_a", "question");
    const rows = [
      ...first,
      ...turn("thr_a", "tb", 101, 3_100, "question", "answer", { end: 3_200 }),
    ];
    fake.setTimeline("thr_a", { rows });
    await emit(fake, "thread.idle", "thr_a");
    await markRead(fake, asked.id, "thr_a", 3_200);
    expect(nativeReads()).toBe(0);
    await markRead(fake, other.id, "thr_a", 3_200);
    expect(nativeReads()).toBe(1);
    fake.setTimeline("thr_a", {
      rows: [...rows, ...turn("thr_a", "tc", 102, 3_400, null, "newer", { end: 3_500 })],
    });
    await markRead(fake, asked.id, "thr_a", 3_300);
    expect(nativeReads()).toBe(1);
    await markRead(fake, asked.id, "thr_a", 3_500);
    expect(nativeReads()).toBe(2);
  });

  it("shows a turn that started before a busy thread was added and marks its reply unread", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_b"]);
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "busy", 90, 4_000, "typed task", null, {
        status: "pending",
        endSeq: 110,
      }),
    });
    fake.setNow(5_000);
    await fake.callRpc("addThread", { roomId: room.id, threadId: "thr_a" });
    fake.setNow(5_100);
    await send(fake, room.id, "thr_a", "steer into busy", "steer");
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "busy", 90, 4_000, "typed task", "done", {
        end: 6_000,
        endSeq: 110,
      }),
    });
    fake.setNow(6_100);
    await emit(fake, "thread.idle", "thr_a");
    let current = await timeline(fake, room.id);
    expect(current.turns[0]).toMatchObject({
      state: "done",
      unread: true,
      steers: [expect.objectContaining({ text: "steer into busy", messageSeq: 100 })],
    });
    expect(current.room.unread).toBe(true);
    await markRead(fake, room.id, "thr_a", 6_000);
    current = await timeline(fake, room.id);
    expect(current.room.unread).toBe(false);
    expect(current.turns[0]?.unread).toBe(false);
  });

  it("shows a failure unread only in the asking room and keeps the label through retries", async () => {
    const fake = await setup();
    const asked = await createRoom(fake, "Asked", ["thr_a"]);
    const other = await createRoom(fake, "Other", ["thr_a"]);
    const expected = {
      roomId: asked.id,
      roomName: "Asked",
      groupId: null,
      quote: null,
    };
    fake.setNow(2_000);
    await send(fake, asked.id, "thr_a", "question");
    const failedRows = turn("thr_a", "ta_fail", 100, 2_100, "question", null, {
      status: "error",
      end: 2_200,
    });
    fake.setTimeline("thr_a", { rows: failedRows });
    await emit(fake, "thread.failed", "thr_a");
    expect((await timeline(fake, asked.id)).room.unread).toBe(true);
    expect((await timeline(fake, other.id)).room.unread).toBe(false);
    fake.setTimeline("thr_a", {
      rows: [
        ...failedRows,
        ...turn("thr_a", "tb_fail", 110, 2_300, null, null, {
          status: "error",
          end: 2_400,
        }),
        ...turn("thr_a", "tc_done", 120, 2_500, null, "final answer", {
          end: 2_600,
        }),
      ],
    });
    await emit(fake, "thread.idle", "thr_a");
    const current = await timeline(fake, asked.id);
    expect(current.turns.find((t) => t.turnId === "tb_fail")).toMatchObject({
      label: expected,
      continues: "ta_fail",
    });
    expect(current.turns.find((t) => t.turnId === "tc_done")).toMatchObject({
      label: expected,
      continues: "tb_fail",
      unread: true,
    });
    await markRead(fake, asked.id, "thr_a", 2_600);
    expect((await timeline(fake, asked.id)).room.unread).toBe(false);
  });

  it("does not mark an interrupted turn asked from the room unread", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a"]);
    await send(fake, room.id, "thr_a", "question");
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "ti", 100, 2_100, "question", null, {
        status: "interrupted",
        end: 2_200,
      }),
    });
    await emit(fake, "thread.failed", "thr_a");
    const current = await timeline(fake, room.id);
    expect(current.turns[0]?.unread).toBe(false);
    expect(current.room.unread).toBe(false);
  });

  it("marks a background continuation unread again only after a read reply", async () => {
    const fake = await setup();
    const asked = await createRoom(fake, "Asked", ["thr_a"]);
    fake.setNow(2_000);
    await ask(fake, asked.id);
    await markRead(fake, asked.id, "thr_a", 2_200);
    expect((await timeline(fake, asked.id)).room.unread).toBe(false);
    fake.setTimeline("thr_a", {
      rows: [
        ...turn("thr_a", "ta", 100, 2_100, "question", "answer", { end: 2_200 }),
        ...turn("thr_a", "tb", 110, 3_300, null, "tests passed", { end: 3_500 }),
      ],
    });
    fake.setNow(4_000);
    await emit(fake, "thread.idle", "thr_a");
    let current = await timeline(fake, asked.id);
    const first = current.turns.find((t) => t.turnId === "ta");
    const background = current.turns.find((t) => t.turnId === "tb");
    expect(background).toMatchObject({
      continues: "ta",
      unread: true,
      label: first?.label,
    });
    expect(current.room.unread).toBe(true);
    await markRead(fake, asked.id, "thr_a", 3_500);
    await emit(fake, "thread.idle", "thr_a");
    current = await timeline(fake, asked.id);
    expect(current.turns.find((t) => t.turnId === "tb")?.unread).toBe(false);
  });

  it("skips unread when the native thread is read while detection is loading", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a"]);
    fake.setNow(2_000);
    await send(fake, room.id, "thr_a", "question");
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "ta", 100, 2_100, "question", "answer", { end: 2_200 }),
    });
    fake.setNow(8_000);
    let releaseTimeline!: () => void;
    const blocked = new Promise<void>((resolve) => (releaseTimeline = resolve));
    let timelineStarted!: () => void;
    const started = new Promise<void>((resolve) => (timelineStarted = resolve));
    fake.setTimelineGate(async () => {
      timelineStarted();
      await blocked;
    });
    const idle = emit(fake, "thread.idle", "thr_a");
    await started;
    await emit(fake, "experimental_thread.read", "thr_a");
    releaseTimeline();
    await idle;
    fake.setTimelineGate(undefined);
    const current = await timeline(fake, room.id);
    expect(current.room.unread).toBe(false);
    expect(current.turns[0]?.unread).toBe(false);
  });

  it("catches up outstanding replies when the background service starts", async () => {
    const fake = await setup();
    const room = await createRoom(fake, "Room", ["thr_a"]);
    fake.setNow(2_000);
    await send(fake, room.id, "thr_a", "question");
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "ta", 100, 2_100, "question", "answer", { end: 2_200 }),
    });
    await fake.reload();
    fake.setNow(3_000);
    const service = fake.host.harness.inspection.registrations.services[0]!.name;
    await fake.host.harness.behavior.runService(service).done;
    const current = await timeline(fake, room.id);
    expect(current.room.unread).toBe(true);
    expect(current.turns[0]?.unread).toBe(true);
  });
});

describe("timeline paging, cursors, steers and context fixes", () => {
  it("returns a turn without a user row as bb and pages back only when needed", async () => {
    const fake = await setup({ threads: [baseThreads()[0]!] });
    const room = await createRoom(fake, "Room", ["thr_a"]);
    const cursor = { anchorSeq: 10, anchorId: "timeline-window:10" };
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "turn_bg", 10, 2_000, null, "background report", {
        end: 2_100,
      }),
      olderCursor: cursor,
    });
    fake.setOlderTimeline("thr_a", cursor, {
      rows: turn("thr_a", "turn_old", 1, 1_500, "old", "old reply", { end: 1_600 }),
    });
    const current = await timeline(fake, room.id);
    expect(current.turns).toEqual([
      expect.objectContaining({
        turnId: "turn_bg",
        sender: { kind: "bb" },
        prompt: "",
        promptMessageId: null,
        finalReply: expect.objectContaining({ text: "background report" }),
      }),
    ]);
    const calls = () => fake.host.harness.inspection.sdk.callsTo("threads.timeline");
    expect(calls()).toHaveLength(1);
    fake.setTimeline("thr_a", { rows: [], olderCursor: cursor });
    expect((await timeline(fake, room.id)).turns.map((t) => t.turnId)).toEqual([
      "turn_old",
    ]);
    expect(calls()).toHaveLength(3);
  });

  it("keeps row order when a turn spans timeline pages", async () => {
    const fake = await setup({ threads: dsAndClaude() });
    const room = await createRoom(fake, "Room", ["thr_ds", "thr_claude"]);
    const cursor = { anchorSeq: 50, anchorId: "c1:50" };
    fake.setTimeline("thr_claude", {
      rows: turn("thr_claude", "c1", 52, 3_000, null, "final reply", { end: 3_000 }),
      olderCursor: cursor,
    });
    fake.setOlderTimeline("thr_claude", cursor, {
      rows: turn("thr_claude", "c1", 40, 1_200, "review", "early reply", {
        end: 3_000,
        endSeq: 51,
        reply: { seq: 51, at: 1_500 },
      }),
    });
    fake.setNow(4_000);
    await send(fake, room.id, "thr_ds", "please");
    const context = sentInputs(fake)[0]!.at(-1)!.text!;
    expect(context).toContain("@thread:thr_claude#msg=53: final reply");
  });

  it("drops cursors before the first room stay and returns completeSince", async () => {
    const fake = await setup({
      threads: [
        { id: "thr_a", title: "Alpha", projectId: "proj_1" },
        { id: "thr_b", title: "Beta", projectId: "proj_2" },
        { id: "thr_late", title: "Late", projectId: "proj_3" },
      ],
    });
    const room = await createRoom(fake, "Room", ["thr_a", "thr_b"]);
    const cursorA = { anchorSeq: 10, anchorId: "a:10" };
    const cursorB = { anchorSeq: 5, anchorId: "b:5" };
    const cursorKeys = (cursor: string | null) =>
      Object.keys(JSON.parse(Buffer.from(cursor!, "base64url").toString()) as object);
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "a_new", 10, 3_000, null, "a new reply", { end: 3_100 }),
      olderCursor: cursorA,
    });
    fake.setOlderTimeline("thr_a", cursorA, {
      rows: turn("thr_a", "a_join", 1, 1_000, null, "a join reply", { end: 1_100 }),
      olderCursor: { anchorSeq: 1, anchorId: "a:1" },
    });
    fake.setTimeline("thr_b", {
      rows: turn("thr_b", "b_new", 5, 2_500, null, "b new reply", { end: 2_600 }),
      olderCursor: cursorB,
    });
    fake.setOlderTimeline("thr_b", cursorB, {
      rows: turn("thr_b", "b_before", 1, 500, null, "b before reply", { end: 600 }),
    });
    fake.setTimeline("thr_late", {
      rows: turn("thr_late", "late_old", 7, 5_000, null, "late old reply", {
        end: 5_100,
      }),
      olderCursor: { anchorSeq: 7, anchorId: "late:7" },
    });
    fake.setNow(10_000);
    await fake.callRpc("addThread", { roomId: room.id, threadId: "thr_late" });
    const first = await timeline(fake, room.id);
    expect(first.turns.map((t) => t.turnId)).toEqual(["b_new", "a_new"]);
    expect(first.completeSince).toBe(3_000);
    expect(cursorKeys(first.nextCursor)).toEqual(["thr_a", "thr_b"]);
    const second = await timeline(fake, room.id, first.nextCursor!);
    expect(second.turns.map((t) => t.turnId)).toEqual(["a_join"]);
    expect(second.completeSince).toBe(1_000);
    expect(cursorKeys(second.nextCursor)).toEqual(["thr_a"]);
  });

  it("shows a room steer after its turn finishes", async () => {
    const fake = await setup({ threads: [baseThreads()[0]!] });
    const room = await createRoom(fake, "Room", ["thr_a"]);
    fake.setNow(1_800);
    await send(fake, room.id, "thr_a", "room steer", "steer");
    fake.setTimeline("thr_a", {
      rows: turn("thr_a", "turn_1", 90, 2_000, "typed in thread", "first reply", {
        endSeq: 110,
      }),
    });
    const current = await timeline(fake, room.id);
    expect(current.turns[0]).toMatchObject({
      prompt: "typed in thread",
      steers: [
        {
          text: "room steer",
          messageId: "thr_a:user:100",
          messageSeq: 100,
          label: { roomId: room.id, roomName: "Room", groupId: null, quote: null },
        },
      ],
    });
  });

  it("matches a sent message without a sequence using the pre-send timestamp", async () => {
    const fake = await setup({ threads: [baseThreads()[0]!] });
    const room = await createRoom(fake, "Room", ["thr_a"]);
    fake.setSendHandler(() => {
      fake.setNow(3_000);
      return { ok: true, delivery: "sent", messageSequence: null };
    });
    fake.setNow(2_000);
    await send(fake, room.id, "thr_a", "sent without seq");
    fake.setTimeline("thr_a", {
      rows: [
        ...turn("thr_a", "turn_sent", 50, 2_400, null, "got it", { end: 2_600 }),
        userRow({
          threadId: "thr_a",
          turnId: "turn_sent",
          seq: 50,
          at: 2_500,
          text: "sent without seq",
        }),
      ],
    });
    expect((await timeline(fake, room.id)).turns[0]?.label).toEqual({
      roomId: room.id,
      roomName: "Room",
      groupId: null,
      quote: null,
    });
  });
});
