import { describe, expect, it } from "vitest";

import { buildRoomContext } from "../../src/server/context.ts";
import type { RawSender } from "../../src/server/timeline/senders.ts";
import { classifyPromptRow } from "../../src/server/timeline/senders.ts";
import type { ExtractedTurn } from "../../src/server/timeline/turns.ts";
import { extractTurnsFromTimeline } from "../../src/server/timeline/turns.ts";
import { errorRow, turn, userRow } from "./support.ts";

const extract = (
  rows: Parameters<typeof extractTurnsFromTimeline>[0]["rows"],
  status = "idle",
) => extractTurnsFromTimeline({ thread: { id: "thr_a", status }, rows });

describe("reading turns from a timeline", () => {
  it("marks working turns, and failed turns with a one-line error", () => {
    const prompt = userRow("t1", 1, 100, "try");
    expect(extract([prompt], "active")).toMatchObject([
      { state: "working", endedAt: null, error: null },
    ]);
    const status = "pending";
    expect(extract(turn("t1", 1, 100, "try", "so far", { status }))).toMatchObject([
      { state: "working", finalReply: null },
    ]);
    const error = errorRow("t1", 2, 160, "The provider is overloaded.\nPlease retry.");
    expect(extract([prompt, error], "error")).toMatchObject([
      {
        state: "failed",
        error: "The provider is overloaded. Please retry.",
        endedAt: 160,
      },
    ]);
  });

  it("joins an accepted prompt without a turn to the next turn", () => {
    const prompt = userRow(null, 1, 100, "first prompt");
    expect(extract([prompt, ...turn("t1", 5, 150, null, "first reply")])).toMatchObject([
      {
        turnId: "t1",
        prompt: "first prompt",
        promptMessageSeq: 1,
        userMessages: [{ messageSeq: 1 }],
        state: "done",
        finalReply: { text: "first reply" },
      },
    ]);
    expect(extract([prompt])).toMatchObject([
      { turnId: "message:1", prompt: "first prompt", state: "working", endedAt: null },
    ]);
  });

  it("names the sender of a prompt and removes bb's header", () => {
    const classify = (text: string, options: Parameters<typeof userRow>[4] = {}) =>
      classifyPromptRow(userRow("t1", 1, 100, text, options));
    expect(classify("hello")).toEqual({ sender: { kind: "user" }, prompt: "hello" });
    expect(classify("[bb automation due:auto_1]\n\nRun the check")).toEqual({
      sender: { kind: "automation" },
      prompt: "Run the check",
    });
    expect(
      classify("[bb message from thread:thr_b]\n\nReview this", { initiator: "agent" }),
    ).toEqual({
      sender: { kind: "thread", threadId: "thr_b", threadName: null },
      prompt: "Review this",
    });
    expect(
      classify("[bb system]\n\nSomething happened.", { initiator: "system" }),
    ).toEqual({ sender: { kind: "bb" }, prompt: "Something happened." });
    expect(
      classify("[bb system]\n\nChild completed.", {
        initiator: "system",
        systemMessageKind: "child-completed",
        systemMessageSubject: { kind: "thread", threadId: "thr_c", threadName: "Child" },
      }),
    ).toEqual({
      sender: { kind: "thread", threadId: "thr_c", threadName: "Child" },
      prompt: "Finished",
    });
  });
});

describe("room context", () => {
  const roomTurn = (
    threadId: string,
    prompt: [text: string, seq: number, at: number, sender?: RawSender["kind"]],
    reply: [text: string, seq: number, at: number] | null = null,
    state: ExtractedTurn["state"] = "done",
  ) => {
    const [text, messageSeq, arrivedAt, kind = "user"] = prompt;
    return {
      threadId,
      state,
      userMessages: [{ text, messageSeq, arrivedAt, sender: { kind } }],
      finalReply: reply && { text: reply[0], messageSeq: reply[1], arrivedAt: reply[2] },
    } as unknown as ExtractedTurn;
  };
  const context = (
    turns: ExtractedTurn[],
    overrides: Partial<Parameters<typeof buildRoomContext>[0]> = {},
  ) =>
    buildRoomContext({
      room: { id: "room_1", name: "Login page" },
      recipientThreadId: "thr_b",
      threads: [
        { id: "thr_a", title: "Alpha", archived: false },
        { id: "thr_b", title: "Beta", archived: false },
        { id: "thr_c", title: "Gamma", archived: true },
      ],
      turns,
      quote: null,
      cutoff: { hasPrevious: false, at: 1_000 },
      messageLabels: new Map(),
      ...overrides,
    });

  it("lists the threads and what others said, without own or automatic messages", () => {
    const turns = [
      roomTurn("thr_a", ["before the room", 10, 900]),
      roomTurn("thr_a", ["review it", 40, 1_400], ["Close. **Fix two.**", 52, 3_000]),
      roomTurn("thr_a", ["add a dark one", 61, 2_000], null, "working"),
      roomTurn(
        "thr_a",
        ["nightly check", 62, 2_100, "automation"],
        ["nightly reply", 63, 2_200],
      ),
      roomTurn("thr_a", ["Background task finished", 53, 1_800, "bb"]),
      roomTurn("thr_b", ["own prompt", 70, 1_500], ["own reply", 71, 1_700]),
    ];
    expect(context(turns)).toBe(
      [
        'Sent from the room "Login page" (room_1). Threads in it:',
        "- @thread:thr_a Alpha",
        "- @thread:thr_b Beta (this thread)",
        "",
        "New in the room since this thread's last turn:",
        "- User to @thread:thr_a#msg=40: review it",
        "- User to @thread:thr_a#msg=61 (still working): add a dark one",
        "- @thread:thr_a#msg=63: nightly reply",
        "- @thread:thr_a#msg=52: Close. Fix two.",
      ].join("\n"),
    );
  });

  it("counts a reply from when its turn ended, not when it was written", () => {
    const turns = extract(
      turn("t1", 1, 1_000, "prompt", "reply at end", { end: 6_000, replyAt: 5_000 }),
    );
    expect(context(turns, { until: 5_500 })).not.toContain("reply at end");
    const cutoff = { hasPrevious: true, at: 5_500 };
    expect(context(turns, { cutoff })).toContain("- @thread:thr_a#msg=2: reply at end");
  });

  it("cuts lines at 100 characters and quotes at 500, and lists only the 10 newest", () => {
    const turns = Array.from({ length: 12 }, (_, index) =>
      roomTurn("thr_a", [`**${"x".repeat(120)}**`, 100 + index, 2_000 + index]),
    );
    const lines = context(turns).split("last turn:\n")[1]!.split("\n");
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe("- 2 earlier messages");
    expect(lines[10]).toBe(`- User to @thread:thr_a#msg=111: ${"x".repeat(100)}…`);
    const quote = { threadId: "thr_a", messageSeq: 1, text: "y".repeat(600) };
    expect(context([], { quote })).toContain(`#msg=1: ${"y".repeat(500)}…`);
  });
});
