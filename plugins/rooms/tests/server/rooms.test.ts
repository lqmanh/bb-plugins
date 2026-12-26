import { afterEach, describe, expect, it } from "vitest";

import type {
  RoomSummary,
  RoomThread,
  RoomTurn,
  PendingPrompt,
  SendMessageOutput,
} from "../../src/shared/rooms.ts";
import { assistantRow, createRoomsTestHost, turn, userRow } from "./support.ts";

type Host = ReturnType<typeof createRoomsTestHost>;
type Part = { type: string; text: string; visibility?: string };

const hosts: Host[] = [];

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.dispose();
});

function deferred() {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

function setup(): Host {
  const fake = createRoomsTestHost();
  hosts.push(fake);
  return fake;
}

const createRoom = async (fake: Host, threadIds: string[], name = "Room") =>
  ((await fake.callRpc("createRoom", { name, threadIds })) as RoomSummary).id;

const firstRoom = async (fake: Host) =>
  ((await fake.callRpc("listRooms", null)) as { rooms: RoomSummary[] }).rooms[0]!;

const send = async (
  fake: Host,
  roomId: string,
  threadIds: string[],
  text: string,
  extra: Record<string, unknown> = {},
) =>
  (await fake.callRpc("sendMessage", {
    roomId,
    threadIds,
    input: [{ type: "text", text }],
    mode: "auto",
    ...extra,
  })) as SendMessageOutput;

async function timeline(fake: Host, roomId: string, cursor?: string | null) {
  const input = cursor ? { roomId, cursor } : { roomId };
  const result = (await fake.callRpc("timeline", input)) as {
    room: RoomSummary;
    removedThreads: RoomThread[];
    turns: RoomTurn[];
    pending: PendingPrompt[];
    nextCursor: string | null;
    completeSince: number | null;
  };
  return {
    ...result,
    turnIds: result.turns.map((entry) => entry.turnId),
    turn: (turnId: string) => result.turns.find((entry) => entry.turnId === turnId),
  };
}

const sentInputs = (fake: Host) =>
  fake.callsTo("threads.send").map((call) => (call[0] as { input: Part[] }).input);
const lastContext = (fake: Host) => sentInputs(fake).at(-1)!.at(-1)!.text;

const emit = (
  fake: Host,
  event: Parameters<Host["host"]["harness"]["behavior"]["emitThreadEvent"]>[0],
  threadId = "thr_a",
) =>
  fake.host.harness.behavior.emitThreadEvent(event, {
    thread: { id: threadId },
    entry: { id: "q_1", threadId, state: "claimed" },
  } as never);

const markRead = (fake: Host, roomId: string, readAt: number) =>
  fake.callRpc("markRead", { roomId, threadId: "thr_a", readAt });

const answered = turn("ta", 100, 2_100, "question", "answer");

/** Asks Alpha from the room at 2,000 and gets the answer at 2,200. */
async function ask(fake: Host, roomId: string) {
  fake.setNow(2_000);
  await send(fake, roomId, ["thr_a"], "question");
  fake.setTimeline("thr_a", answered);
}

describe("rooms", () => {
  it("shows turns from the time a thread was in the room, and what is working", async () => {
    const fake = setup();
    fake.thread("thr_a").status = "active";
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    fake.setTimeline("thr_a", [
      ...turn("a1", 1, 2_000, "first", "answer one"),
      ...turn("a2", 10, 6_000, "still working", null, { status: "pending" }),
    ]);
    fake.setTimeline("thr_b", [
      ...turn("before", 1, 500, "before", "reply"),
      ...turn("during", 5, 3_000, "during", "late reply", { end: 9_000 }),
      ...turn("after", 7, 7_000, "after", "reply"),
    ]);
    fake.setNow(5_000);
    await fake.callRpc("removeThread", { roomId: room, threadId: "thr_b" });
    const current = await timeline(fake, room);
    expect(current.turnIds).toEqual(["a1", "during", "a2"]);
    expect(current.room.working).toBe(true);
    expect(current.room.threads.map((t) => t.threadId)).toEqual(["thr_a"]);
    expect(current.removedThreads.map((t) => t.threadId)).toEqual(["thr_b"]);
  });

  it("orders threads by latest message, then added order", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b", "thr_c"]);
    const order = async () => (await firstRoom(fake)).threads.map((t) => t.threadId);
    fake.setNow(2_000);
    await send(fake, room, ["thr_c"], "hello");
    expect(await order()).toEqual(["thr_c", "thr_a", "thr_b"]);
    fake.setNow(3_000);
    await send(fake, room, ["thr_b"], "hello");
    expect(await order()).toEqual(["thr_b", "thr_c", "thr_a"]);
  });

  it("keeps archived threads readable and drops deleted ones", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    fake.setTimeline("thr_a", turn("a1", 1, 1_100, "prompt", "reply"));
    fake.setTimeline("thr_b", turn("b1", 1, 1_300, "prompt", "reply"));
    fake.thread("thr_a").archivedAt = 2_000;
    let current = await timeline(fake, room);
    expect(current.turnIds).toEqual(["a1", "b1"]);
    expect(current.room.threads.map((t) => t.archived)).toEqual([true, false]);
    await expect(send(fake, room, ["thr_a"], "no")).rejects.toThrow(/archived/i);
    fake.deleteThread("thr_b");
    current = await timeline(fake, room);
    expect(current.turnIds).toEqual(["a1"]);
    expect(current.room.threads.map((t) => t.threadId)).toEqual(["thr_a"]);
    await expect(send(fake, room, ["thr_b"], "gone")).rejects.toThrow(/deleted/i);
  });

  it("refreshes only once after a thread starts or a queued prompt is sent", async () => {
    const fake = setup();
    await createRoom(fake, ["thr_a"]);
    const refreshes = async () => {
      const before = fake.invalidations();
      await emit(fake, "experimental_thread.events");
      return fake.invalidations() - before;
    };
    expect(await refreshes()).toBe(0);
    for (const event of ["thread.active", "message.dispatched"] as const) {
      await emit(fake, event);
      expect(await refreshes()).toBe(1);
      expect(await refreshes()).toBe(0);
    }
  });

  it("clears needs you once a question is answered, also after a restart", async () => {
    const fake = setup();
    await createRoom(fake, ["thr_a"]);
    const asks = [() => emit(fake, "interaction.pending"), () => fake.reload()];
    for (const notice of asks) {
      fake.thread("thr_a").hasPendingInteraction = true;
      await notice();
      expect((await firstRoom(fake)).needsYou).toBe(true);
      fake.thread("thr_a").hasPendingInteraction = false;
      const before = fake.invalidations();
      await emit(fake, "experimental_thread.events");
      expect(fake.invalidations()).toBe(before + 1);
      expect((await firstRoom(fake)).needsYou).toBe(false);
    }
  });
});

describe("sending", () => {
  it("passes on the draft and a quoted reply, and labels the turn with the quote", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    fake.setTimeline("thr_b", turn("b1", 40, 1_200, "review", "Looks\nclose."));
    fake.setMessage("thr_b", 41, assistantRow("b1", 41, 1_300, "Looks\nclose."));
    fake.setNow(2_000);
    const quote = { threadId: "thr_b", messageSeq: 41, name: "Beta", text: "Cached" };
    const pluginSubmission = { pluginId: "drafts", data: { draftId: "d1" } };
    await send(fake, room, ["thr_a"], "apply it", { quote, pluginSubmission });
    expect(fake.callsTo("threads.send")[0]![0]).toMatchObject({ pluginSubmission });
    expect(sentInputs(fake)[0]!.at(-1)!.visibility).toBe("agent-only");
    expect(lastContext(fake)).toContain(
      "The user quoted @thread:thr_b#msg=41: Looks close.",
    );
    expect(lastContext(fake)).not.toContain("- @thread:thr_b#msg=41");
    fake.setTimeline("thr_a", turn("a1", 100, 2_100, "apply it", "done"));
    expect((await timeline(fake, room)).turn("a1")?.label?.quote).toEqual(quote);
  });

  it("sends a command without context, and an unknown one as a normal message", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    const command = {
      name: "compact",
      source: "command",
      origin: "builtin",
      argumentHint: "<instructions>",
    };
    fake.setCommands([command]);
    fake.setTimeline("thr_b", turn("b1", 1, 1_500, "earlier message", "reply"));
    fake.setNow(2_000);
    await send(fake, room, ["thr_a"], "/compact");
    const resource = { kind: "command", trigger: "/", label: "compact", ...command };
    expect(sentInputs(fake)[0]).toEqual([
      { type: "text", text: "/compact", mentions: [{ start: 0, end: 8, resource }] },
    ]);
    expect(fake.callsTo("projects.commands")[0]).toEqual([
      { projectId: "proj_1", provider: "claude" },
    ]);
    await send(fake, room, ["thr_a"], "/word");
    expect(sentInputs(fake)[1]![0]).toEqual({ type: "text", text: "/word" });
    expect(lastContext(fake)).toContain("earlier message");
  });

  it("keeps read and context positions when a thread is removed and added again", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    const first = turn("b1", 1, 1_100, "first prompt", "first reply");
    fake.setTimeline("thr_b", first);
    await ask(fake, room);
    expect(lastContext(fake)).toContain("first prompt");
    await emit(fake, "thread.idle");
    await markRead(fake, room, 2_200);
    fake.setNow(4_000);
    await fake.callRpc("removeThread", { roomId: room, threadId: "thr_a" });
    fake.setNow(5_000);
    await fake.callRpc("addThread", { roomId: room, threadId: "thr_a" });
    fake.setTimeline("thr_a", [...answered, ...turn("gap", 105, 4_500, "gap", "reply")]);
    fake.setTimeline("thr_b", [
      ...first,
      ...turn("b2", 3, 2_500, "second prompt", "second reply"),
    ]);
    await send(fake, room, ["thr_a"], "two");
    expect(lastContext(fake)).not.toContain("first prompt");
    expect(lastContext(fake)).toContain("second prompt");
    expect(lastContext(fake)).toContain("second reply");
    await emit(fake, "thread.idle");
    const current = await timeline(fake, room);
    expect(current.turnIds).toEqual(["b1", "ta", "b2", "gap"]);
    expect(current.room.threads).toHaveLength(2);
    expect(current.turn("ta")?.unread).toBe(false);
  });

  it("labels a queued prompt before and after it is sent, but not a typed copy", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    const queue = async (id: string, text: string, at: number) => {
      fake.setSendHandler(() => ({ delivery: "queued", queuedMessage: { id } }));
      fake.setNow(at);
      const result = await send(fake, room, ["thr_a"], text, { mode: "queue-if-active" });
      expect(result).toEqual([
        { threadId: "thr_a", delivery: "queued", queuedMessageId: id },
      ]);
      fake.setQueued("thr_a", [
        { id, content: [{ type: "text", text }], createdAt: at },
        { id: "q_retry", payload: { kind: "retry" }, createdAt: at + 1 },
      ]);
    };
    await queue("q_1", "queued prompt", 2_000);
    const label = { roomId: room, roomName: "Room", groupId: null, quote: null };
    expect((await timeline(fake, room)).pending).toMatchObject([
      { queuedMessageId: "q_1", prompt: "queued prompt", retry: false, label },
      { queuedMessageId: "q_retry", retry: true },
    ]);
    fake.setQueued("thr_a", []);
    await emit(fake, "message.dispatched");
    fake.setTimeline("thr_a", turn("a1", 700, 2_500, "queued prompt\n", "done"));
    const sent = await timeline(fake, room);
    expect(sent.pending).toEqual([]);
    expect(sent.turns[0]?.label).toEqual(label);

    await queue("q_2", "continue", 4_000);
    fake.setTimeline("thr_a", turn("typed", 40, 4_100, "continue", "reply"));
    fake.setSendHandler(() => ({ delivery: "sent", messageSequence: 100 }));
    await send(fake, room, ["thr_b"], "reads the other timelines");
    expect((await timeline(fake, room)).turns[0]?.label).toBeNull();
  });

  it("labels a sent message that came back without a sequence", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a"]);
    fake.setSendHandler(() => {
      fake.setNow(3_000);
      return { delivery: "sent", messageSequence: null };
    });
    fake.setNow(2_000);
    await send(fake, room, ["thr_a"], "hello");
    fake.setTimeline("thr_a", turn("a1", 50, 2_500, "hello", "got it"));
    expect((await timeline(fake, room)).turns[0]?.label?.roomId).toBe(room);
  });

  it("reports partial failures and refuses when every send fails", async () => {
    const fake = setup();
    fake.thread("thr_c").archivedAt = 500;
    const room = await createRoom(fake, ["thr_a", "thr_b", "thr_c"]);
    fake.setSendHandler(({ threadId }) => {
      if (threadId === "thr_b") throw new Error("send exploded");
      return { delivery: "sent", messageSequence: 101 };
    });
    expect(await send(fake, room, ["thr_a", "thr_b", "thr_c"], "hello")).toEqual([
      { threadId: "thr_a", delivery: "sent", messageSequence: 101 },
      { threadId: "thr_b", delivery: "failed", error: "send exploded" },
      {
        threadId: "thr_c",
        delivery: "failed",
        error: expect.stringMatching(/archived/i),
      },
    ]);
    await expect(send(fake, room, ["thr_b", "thr_c"], "again")).rejects.toThrow(
      /send exploded/,
    );
  });

  it("groups a message to several threads and doesn't repeat it as context", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    fake.setNow(2_000);
    await send(fake, room, ["thr_a", "thr_b"], "shared prompt");
    const [toA, toB] = sentInputs(fake).map((input) => input.at(-1)!.text);
    expect(toA).toContain("\n\nAlso sent to @thread:thr_b");
    expect(toB).toContain("\n\nAlso sent to @thread:thr_a");
    fake.setTimeline("thr_a", turn("a1", 100, 2_100, "shared prompt", "alpha reply"));
    fake.setNow(3_000);
    await send(fake, room, ["thr_b"], "follow up");
    expect(lastContext(fake)).not.toMatch(/Also sent to|shared prompt/);
    expect(lastContext(fake)).toContain("- @thread:thr_a#msg=101: alpha reply");
    fake.setTimeline("thr_b", [
      ...turn("b1", 101, 2_100, "shared prompt", "beta reply"),
      ...turn("b2", 102, 3_100, "follow up", "solo reply"),
    ]);
    const current = await timeline(fake, room);
    const groupId = current.turn("a1")?.label?.groupId;
    expect(groupId).toBeTruthy();
    expect(current.turn("b1")?.label?.groupId).toBe(groupId);
    expect(current.turn("b2")?.label?.groupId).toBeNull();
  });

  it("stores each recipient's message while a slower send is still pending", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    const slow = deferred();
    fake.setSendHandler(({ threadId }) =>
      threadId === "thr_b" ? slow.promise : { delivery: "sent", messageSequence: 100 },
    );
    fake.setTimeline("thr_a", answered);
    fake.setNow(2_000);
    const sending = send(fake, room, ["thr_a", "thr_b"], "question");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await emit(fake, "thread.idle");
    expect((await timeline(fake, room)).room.unread).toBe(true);
    slow.resolve({ delivery: "sent", messageSequence: 200 });
    expect((await sending).map((r) => r.threadId)).toEqual(["thr_a", "thr_b"]);
  });
});

describe("unread replies", () => {
  const unread = async (fake: Host, roomId: string) => {
    const { room, turns } = await timeline(fake, roomId);
    expect(turns.some((entry) => entry.unread)).toBe(room.unread);
    return room.unread;
  };

  it("marks a reply unread only in the room that asked, until it is read", async () => {
    const fake = setup();
    const asked = await createRoom(fake, ["thr_a"]);
    const other = await createRoom(fake, ["thr_a"]);
    await ask(fake, asked);
    await emit(fake, "thread.idle");
    // bb marks a thread read when a message is sent to it, which must not count.
    fake.setNow(3_000);
    await emit(fake, "experimental_thread.read");
    expect(await unread(fake, asked)).toBe(true);
    expect(await unread(fake, other)).toBe(false);
    for (let read = 0; read < 2; read += 1) {
      await markRead(fake, asked, 2_200);
      await emit(fake, "thread.idle");
      expect(await unread(fake, asked)).toBe(false);
      expect(fake.callsTo("threads.markRead")).toHaveLength(1);
    }
  });

  it("marks the native thread read only after other rooms and newer replies are read", async () => {
    const fake = setup();
    const asked = await createRoom(fake, ["thr_a"]);
    const other = await createRoom(fake, ["thr_a"]);
    const nativeReads = () => fake.callsTo("threads.markRead").length;
    await ask(fake, asked);
    await emit(fake, "thread.idle");
    fake.setNow(3_000);
    await send(fake, other, ["thr_a"], "question");
    const rows = [...answered, ...turn("tb", 101, 3_100, "question", "answer")];
    fake.setTimeline("thr_a", rows);
    await emit(fake, "thread.idle");
    await markRead(fake, asked, 3_200);
    expect(nativeReads()).toBe(0);
    await markRead(fake, other, 3_200);
    expect(nativeReads()).toBe(1);
    fake.setTimeline("thr_a", [...rows, ...turn("tc", 103, 3_400, null, "newer")]);
    await markRead(fake, asked, 3_300);
    expect(nativeReads()).toBe(1);
    await markRead(fake, asked, 3_500);
    expect(nativeReads()).toBe(2);
  });

  it("marks a failure unread, and again each reply that continues it", async () => {
    const fake = setup();
    const asked = await createRoom(fake, ["thr_a"]);
    const other = await createRoom(fake, ["thr_a"]);
    await ask(fake, asked);
    const rows = turn("ta", 100, 2_100, "question", null, { status: "error" });
    fake.setTimeline("thr_a", rows);
    await emit(fake, "thread.failed");
    expect(await unread(fake, asked)).toBe(true);
    expect(await unread(fake, other)).toBe(false);
    await markRead(fake, asked, 2_200);
    expect(await unread(fake, asked)).toBe(false);
    rows.push(
      ...turn("tb", 110, 2_300, null, null, { status: "error" }),
      ...turn("tc", 120, 2_500, null, "final answer"),
    );
    fake.setTimeline("thr_a", rows);
    await emit(fake, "thread.idle");
    const label = { roomId: asked };
    expect((await timeline(fake, asked)).turns).toMatchObject([
      { turnId: "ta", continues: null, label, unread: false },
      { turnId: "tb", continues: "ta", label },
      { turnId: "tc", continues: "tb", label, unread: true },
    ]);
  });

  it("marks the reply unread after a message was added to a turn already running", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_b"]);
    fake.setNow(5_000);
    await fake.callRpc("addThread", { roomId: room, threadId: "thr_a" });
    await send(fake, room, ["thr_a"], "also this", { mode: "steer" });
    fake.setTimeline("thr_a", [
      ...turn("busy", 90, 4_000, "typed task", "done", { end: 6_000 }),
      userRow("busy", 100, 5_100, "also this", { kind: "steer" }),
    ]);
    await emit(fake, "thread.idle");
    expect(await unread(fake, room)).toBe(true);
  });

  it("doesn't mark an interrupted turn unread", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a"]);
    await ask(fake, room);
    const status = "interrupted";
    fake.setTimeline("thr_a", turn("ta", 100, 2_100, "question", null, { status }));
    await emit(fake, "thread.failed");
    expect(await unread(fake, room)).toBe(false);
  });

  it("stays read when the native thread is read while the reply is being detected", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a"]);
    await ask(fake, room);
    fake.setNow(8_000);
    const started = deferred();
    const release = deferred();
    fake.setTimelineGate(() => {
      started.resolve();
      return release.promise;
    });
    const idle = emit(fake, "thread.idle");
    await started.promise;
    await emit(fake, "experimental_thread.read");
    release.resolve();
    await idle;
    expect(await unread(fake, room)).toBe(false);
  });

  it("catches up on replies that finished while the plugin was off", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a"]);
    await ask(fake, room);
    await fake.reload();
    const { inspection, behavior } = fake.host.harness;
    await behavior.runService(inspection.registrations.services[0]!.name).done;
    expect(await unread(fake, room)).toBe(true);
  });
});

describe("loading the timeline", () => {
  it("shows a turn without a prompt as bb's and loads older pages only when needed", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a"]);
    const background = turn("bg", 10, 2_000, null, "background report");
    fake.setTimeline("thr_a", background, { older: 10 });
    fake.setTimeline("thr_a", turn("old", 1, 1_500, "old", "old reply"), { page: 10 });
    expect((await timeline(fake, room)).turns).toMatchObject([
      {
        turnId: "bg",
        sender: { kind: "bb" },
        prompt: "",
        promptMessageId: null,
        finalReply: { text: "background report" },
      },
    ]);
    expect(fake.callsTo("threads.timeline")).toHaveLength(1);
    fake.setTimeline("thr_a", [], { older: 10 });
    expect((await timeline(fake, room)).turnIds).toEqual(["old"]);
    expect(fake.callsTo("threads.timeline")).toHaveLength(3);
  });

  it("keeps the last reply when a turn spans pages", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    fake.setTimeline("thr_b", turn("b1", 52, 3_000, null, "final reply"), { older: 50 });
    fake.setTimeline("thr_b", turn("b1", 40, 1_200, "review", "early reply"), {
      page: 50,
    });
    fake.setNow(4_000);
    await send(fake, room, ["thr_a"], "please");
    expect(lastContext(fake)).toContain("@thread:thr_b#msg=53: final reply");
  });

  it("stops paging before a thread joined and says since when it is complete", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a", "thr_b"]);
    const pagedThreads = (cursor: string | null) =>
      Object.keys(JSON.parse(Buffer.from(cursor!, "base64url").toString()) as object);
    fake.setTimeline("thr_a", turn("a_new", 10, 3_000, null, "reply"), { older: 10 });
    fake.setTimeline("thr_a", turn("a_old", 1, 1_000, null, "reply"), {
      page: 10,
      older: 1,
    });
    fake.setTimeline("thr_b", turn("b_new", 5, 2_500, null, "reply"), { older: 5 });
    fake.setTimeline("thr_b", turn("b_before", 1, 500, null, "reply"), { page: 5 });
    fake.setTimeline("thr_c", turn("c_before", 7, 5_000, null, "reply"), { older: 7 });
    fake.setNow(10_000);
    await fake.callRpc("addThread", { roomId: room, threadId: "thr_c" });
    const first = await timeline(fake, room);
    expect(first.turnIds).toEqual(["b_new", "a_new"]);
    expect(first.completeSince).toBe(3_000);
    expect(pagedThreads(first.nextCursor)).toEqual(["thr_a", "thr_b"]);
    const second = await timeline(fake, room, first.nextCursor);
    expect(second.turnIds).toEqual(["a_old"]);
    expect(second.completeSince).toBe(1_000);
    expect(pagedThreads(second.nextCursor)).toEqual(["thr_a"]);
  });

  it("shows an added message on the running turn before and after it is picked up", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a"]);
    await send(fake, room, ["thr_a"], "also this", { mode: "steer" });
    const running = turn("a1", 90, 2_000, "typed", null, { status: "pending" });
    const added = (status: "pending" | "accepted") =>
      userRow("a1", 100, 2_100, "also this", { kind: "steer", status });
    const expected = {
      prompt: "typed",
      state: "working",
      steers: [
        { prompt: "also this", sender: { kind: "user" }, label: { roomId: room } },
      ],
    };
    fake.setTimeline("thr_a", running, { pendingSteers: [added("pending")] });
    expect((await timeline(fake, room)).turns).toMatchObject([expected]);
    fake.setTimeline("thr_a", [...running, added("accepted")]);
    expect((await timeline(fake, room)).turns).toMatchObject([expected]);
  });

  it("shows who added a message that bb folded into the turn", async () => {
    const fake = setup();
    const room = await createRoom(fake, ["thr_a"]);
    const children = [
      userRow("a1", 100, 2_100, "[bb message from thread:thr_b]\n\nAdd a label", {
        initiator: "agent",
        senderThreadId: "thr_b",
        kind: "steer",
      }),
      userRow("a1", 101, 2_200, "[bb system]\n\nChild completed.", {
        initiator: "system",
        systemMessageKind: "child-completed",
        systemMessageSubject: { kind: "thread", threadId: "thr_c", threadName: "Child" },
        kind: "steer",
      }),
      userRow("a1", 102, 2_300, "[bb automation due:auto_1]\n\nRun the check", {
        kind: "steer",
      }),
    ];
    const status = "pending";
    fake.setTimeline("thr_a", turn("a1", 90, 2_000, "typed", null, { status, children }));
    const sender = { kind: "thread", providerId: "claude", canOpen: true };
    expect((await timeline(fake, room)).turns[0]?.steers).toMatchObject([
      {
        prompt: "Add a label",
        sender: { ...sender, threadId: "thr_b", title: "Beta" },
        label: null,
      },
      { prompt: "Finished", sender: { ...sender, threadId: "thr_c", title: "Gamma" } },
      { prompt: "Run the check", sender: { kind: "automation" } },
    ]);
  });
});
