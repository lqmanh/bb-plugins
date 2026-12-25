import { describe, expect, it } from "vitest";

import { buildRoomContext } from "../../src/server/context.ts";
import { classifyPromptRow } from "../../src/server/timeline/senders.ts";
import { extractTurnsFromTimeline } from "../../src/server/timeline/turns.ts";
import type {
  ExtractedTurn,
  ExtractedUserMessage,
} from "../../src/server/timeline/turns.ts";
import { systemRow, turn, userRow } from "./support.ts";

const thread = { id: "thr_a", status: "idle" };

function extract(
  rows: Parameters<typeof extractTurnsFromTimeline>[0]["rows"],
  status = "idle",
): ExtractedTurn[] {
  return extractTurnsFromTimeline({
    thread: { ...thread, status },
    rows,
  });
}

function userMessage(
  text: string,
  messageSeq: number,
  arrivedAt: number,
  overrides: Partial<ExtractedUserMessage> = {},
): ExtractedUserMessage {
  return {
    text,
    messageId: `u${messageSeq}`,
    messageSeq,
    arrivedAt,
    initiator: "user",
    kind: "message",
    automation: false,
    ...overrides,
  };
}

function baseTurn(overrides: Partial<ExtractedTurn>): ExtractedTurn {
  return {
    threadId: "thr_claude",
    turnId: "turn_1",
    startedAt: 1_000,
    endedAt: 2_000,
    state: "done",
    interrupted: false,
    error: null,
    sender: { kind: "user" },
    prompt: "",
    promptMessageId: null,
    promptMessageSeq: null,
    sourceSeqStart: 1,
    sourceSeqEnd: 1,
    steers: [],
    userMessages: [],
    finalReply: null,
    ...overrides,
  };
}

const contextThreads = [
  { id: "thr_kimi", title: "kimi", archived: false },
  { id: "thr_ds", title: "ds", archived: false },
  { id: "thr_claude", title: "claude", archived: false },
  { id: "thr_old", title: "old", archived: true },
];

function context(
  overrides: Partial<Parameters<typeof buildRoomContext>[0]> & {
    turns: ExtractedTurn[];
  },
): string {
  return buildRoomContext({
    room: { id: "room_ab12cd34", name: "Login page" },
    recipientThreadId: "thr_ds",
    threads: contextThreads,
    quote: null,
    cutoff: { hasPrevious: false, at: 1_000 },
    ...overrides,
  });
}

describe("room timeline extraction", () => {
  it("groups steered prompts into their joined turn", () => {
    const turns = extract([
      ...turn("thr_a", "turn_a", 1, 100, "start the work", null, { end: 400, endSeq: 3 }),
      userRow({
        turnId: "turn_a",
        seq: 2,
        at: 200,
        text: "also add tests",
        kind: "steer",
      }),
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      turnId: "turn_a",
      prompt: "start the work",
      endedAt: 400,
      state: "done",
      steers: [{ text: "also add tests", messageId: "thr_a:user:2", messageSeq: 2 }],
    });
  });

  it("marks working turns and failed turns with a one-line error", () => {
    const working = extract(
      [userRow({ turnId: "turn_live", seq: 1, at: 100, text: "working on it" })],
      "active",
    );
    expect(working[0]).toMatchObject({ state: "working", endedAt: null, error: null });
    const failed = extract(
      [
        userRow({ turnId: "turn_fail", seq: 1, at: 100, text: "try" }),
        systemRow({
          turnId: "turn_fail",
          seq: 2,
          at: 160,
          systemKind: "error",
          status: "error",
          title: "Provider error",
          detail: "The provider is overloaded.\nPlease retry.",
        }),
      ],
      "error",
    );
    expect(failed[0]).toMatchObject({
      state: "failed",
      error: "The provider is overloaded. Please retry.",
      endedAt: 160,
    });
  });

  it("joins an accepted prompt without a turn ID to the next turn", () => {
    const joined = extract([
      userRow({ turnId: null, seq: 1, at: 100, text: "first prompt" }),
      ...turn("thr_a", "turn_first", 5, 150, null, "first reply", {
        end: 350,
        endSeq: 8,
        reply: { seq: 8, at: 340 },
      }),
    ]);
    expect(joined).toHaveLength(1);
    expect(joined[0]).toMatchObject({
      turnId: "turn_first",
      prompt: "first prompt",
      promptMessageId: "thr_a:user:1",
      promptMessageSeq: 1,
      state: "done",
      finalReply: { text: "first reply", messageSeq: 8 },
    });
    expect(joined[0]!.userMessages).toHaveLength(1);

    const waiting = extract([
      userRow({ turnId: null, seq: 20, at: 2_000, text: "waiting prompt" }),
    ]);
    expect(waiting[0]).toMatchObject({
      turnId: "message:20",
      prompt: "waiting prompt",
      state: "working",
      endedAt: null,
    });
  });
});

describe("room context", () => {
  it("formats the first message context with threads, still working, and exclusions", () => {
    const turns = [
      baseTurn({
        threadId: "thr_claude",
        turnId: "claude_1",
        userMessages: [
          userMessage("before room", 10, 900),
          userMessage("review the implementation", 40, 1_400),
        ],
        finalReply: {
          text: "The implementation is close. **Fix two things.**",
          messageId: "c2",
          messageSeq: 52,
          arrivedAt: 3_000,
        },
      }),
      baseTurn({
        threadId: "thr_kimi",
        turnId: "kimi_1",
        endedAt: null,
        state: "working",
        userMessages: [userMessage("add a dark version", 61, 2_000)],
      }),
      baseTurn({
        threadId: "thr_kimi",
        turnId: "kimi_auto",
        userMessages: [
          userMessage("[bb automation due:auto_1]\n\nrun the nightly check", 62, 2_100, {
            automation: true,
          }),
        ],
        finalReply: {
          text: "nightly reply",
          messageId: "a3",
          messageSeq: 63,
          arrivedAt: 2_200,
        },
      }),
      baseTurn({
        threadId: "thr_ds",
        turnId: "ds_1",
        userMessages: [userMessage("own prompt", 70, 1_500)],
        finalReply: {
          text: "own reply",
          messageId: "d2",
          messageSeq: 71,
          arrivedAt: 1_700,
        },
      }),
      baseTurn({
        threadId: "thr_claude",
        turnId: "claude_system",
        userMessages: [
          userMessage("Background task finished: npm test", 53, 1_800, {
            initiator: "system",
          }),
        ],
      }),
    ];
    const result = context({ turns });
    expect(result).toBe(
      [
        'Sent from the room "Login page" (room_ab12cd34). Threads in it:',
        "- @thread:thr_kimi kimi",
        "- @thread:thr_ds ds (this thread)",
        "- @thread:thr_claude claude",
        "",
        "New in the room since this thread's last turn:",
        "- User to @thread:thr_claude#msg=40: review the implementation",
        "- User to @thread:thr_kimi#msg=61 (still working): add a dark version",
        "- @thread:thr_kimi#msg=63: nightly reply",
        "- @thread:thr_claude#msg=52: The implementation is close. Fix two things.",
      ].join("\n"),
    );
  });

  it("keeps a reply that arrives at turn end across a context cutoff", () => {
    const turns = extractTurnsFromTimeline({
      thread: { ...thread, id: "thr_ds" },
      rows: turn("thr_ds", "turn_reply", 1, 1_000, "prompt", "reply at end", {
        end: 6_000,
        endSeq: 3,
        reply: { seq: 3, at: 5_000 },
      }),
    });
    expect(turns[0]!.finalReply?.arrivedAt).toBe(6_000);
    const threads = [
      { id: "thr_ds", title: "ds", archived: false },
      { id: "thr_claude", title: "claude", archived: false },
    ];
    const first = context({
      room: { id: "room_ab12cd34", name: "Room" },
      threads,
      turns,
      recipientThreadId: "thr_claude",
      until: 5_500,
    });
    expect(first).not.toContain("reply at end");
    const second = context({
      room: { id: "room_ab12cd34", name: "Room" },
      threads,
      turns,
      recipientThreadId: "thr_claude",
      cutoff: { hasPrevious: true, at: 5_500 },
      until: 7_000,
    });
    expect(second).toContain(
      "New in the room since this thread's last turn:\n- @thread:thr_ds#msg=3: reply at end",
    );
  });

  it("cuts lines at 100 chars and lists only the 10 newest with an earlier count", () => {
    const turns: ExtractedTurn[] = [];
    for (let index = 0; index < 12; index += 1) {
      const seq = 100 + index;
      const text =
        index === 11
          ? `**${"x".repeat(120)}**`
          : `message ${index} with\nnew  lines and [a link](https://example.com)`;
      turns.push(
        baseTurn({
          threadId: "thr_kimi",
          turnId: `turn_${index}`,
          startedAt: 2_000 + index * 10,
          endedAt: 2_005 + index * 10,
          userMessages: [userMessage(text, seq, 2_000 + index * 10)],
        }),
      );
    }
    const result = context({ turns });
    const lines = result.slice(result.indexOf("New in the room")).split("\n").slice(1);
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe("- 2 earlier messages");
    expect(lines.at(-1)).toMatch(/^- User to @thread:thr_kimi#msg=111: x+…$/);
    expect(lines.at(-1)!.split(": ").slice(1).join(": ")).toHaveLength(101);
  });
});

describe("sender extraction", () => {
  it("classifies prompt rows for users, agents, automations and notices", () => {
    const row = (text: string, extra: Partial<Parameters<typeof userRow>[0]> = {}) =>
      userRow({ turnId: "t", seq: 1, text, ...extra });
    const result = (value: ReturnType<typeof userRow>) => {
      const { sender, prompt, automation } = classifyPromptRow(value);
      return [
        sender.kind,
        sender.kind === "thread" ? sender.threadId : null,
        sender.kind === "thread" ? sender.threadName : null,
        prompt,
        automation,
      ];
    };
    expect(result(row("hello"))).toEqual(["user", null, null, "hello", false]);
    expect(result(row("[bb automation due:auto_123]\n\nRun the nightly check"))).toEqual([
      "automation",
      null,
      null,
      "Run the nightly check",
      true,
    ]);
    expect(
      result(
        row("[bb message from thread:thr_sender]\n\nPlease review this", {
          initiator: "agent",
          senderThreadId: "thr_sender",
        }),
      ),
    ).toEqual(["thread", "thr_sender", null, "Please review this", false]);
    expect(
      result(row("[bb system]\n\nSomething happened.", { initiator: "system" })),
    ).toEqual(["bb", null, null, "Something happened.", false]);
    expect(
      result(
        row("[bb system]\n\nChild completed.", {
          initiator: "system",
          systemMessageKind: "child-completed",
          systemMessageSubject: {
            kind: "thread",
            threadId: "thr_child",
            threadName: "Child task",
          },
        }),
      ),
    ).toEqual(["thread", "thr_child", "Child task", "Finished", false]);
  });
});
