import { describe, expect, it } from "vitest";

import { groupTurns } from "../../src/app/timeline/group-turns.ts";
import type { PendingPrompt, RoomTurn } from "../../src/shared/rooms.ts";

const label = (groupId: string | null, roomId = "room_1") => ({ roomId, groupId });
const turn = (turnId: string, groupId: string | null = null, extra = {}) =>
  ({
    threadId: "thr_a",
    turnId,
    promptMessageId: "m",
    label: label(groupId),
    ...extra,
  }) as unknown as RoomTurn;
const pending = (queuedMessageId: string, groupId: string | null = null, extra = {}) =>
  ({ queuedMessageId, label: label(groupId), ...extra }) as unknown as PendingPrompt;
const group = (turns: RoomTurn[], queued: PendingPrompt[]) =>
  groupTurns(turns, queued, "room_1").map((block) => [
    block.key,
    ...block.turns.map((entry) => entry.turnId),
    ...block.pending.map((entry) => entry.queuedMessageId),
  ]);

describe("groupTurns", () => {
  it("groups one message to several threads, keeping continuations separate", () => {
    const turns = [
      turn("done", "g1"),
      turn("running", "g1"),
      turn("continued", "g1", { promptMessageId: null }),
    ];
    const queued = [
      pending("q1", "g1"),
      pending("q2", null, { label: label(null, "other") }),
      pending("q3", null, { retry: true }),
      pending("q4"),
    ];
    expect(group(turns, queued)).toEqual([
      ["g1", "done", "running", "q1"],
      ["thr_a:continued", "continued"],
      ["q4", "q4"],
    ]);
  });

  it("puts groups that are only queued at the end", () => {
    const queued = [pending("q1", "g1"), pending("q2", "g2"), pending("q3", "g1")];
    expect(group([turn("t1")], queued)).toEqual([
      ["thr_a:t1", "t1"],
      ["g1", "q1", "q3"],
      ["g2", "q2"],
    ]);
  });
});
