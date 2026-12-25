import { describe, expect, it } from "vitest";

import {
  mergeNewestPage,
  mergeOlderPage,
  selectVisibleTurns,
} from "../../src/app/timeline/merge-turns.ts";
import type { RoomTurn } from "../../src/shared/rooms.ts";

const turn = (turnId: string, startedAt: number, threadId = "thr_1") =>
  ({ threadId, turnId, startedAt }) as unknown as RoomTurn;

describe("merge-turns", () => {
  it("replaces a provisional prompt and keeps older turns dropped from the page", () => {
    const old = turn("turn_old", 100);
    const provisional = turn("message:temp", 200);
    const real = turn("turn_real", 300);
    const state = { turns: [provisional, old], cursor: null, completeSince: null };

    const result = mergeNewestPage(state, {
      turns: [real],
      nextCursor: null,
      completeSince: null,
    });

    expect(result.turns.map((t) => t.turnId)).toEqual(["turn_old", "turn_real"]);
  });

  it("hides turns before completeSince until an older page arrives", () => {
    const old = turn("turn_old", 100);
    const recent = turn("turn_recent", 300);
    const state = { turns: [old, recent], cursor: "cursor-1", completeSince: 250 };
    const ids = new Set(["thr_1"]);

    expect(selectVisibleTurns(state, ids).map((t) => t.turnId)).toEqual(["turn_recent"]);

    const older = mergeOlderPage(state, {
      turns: [old],
      nextCursor: null,
      completeSince: null,
    });
    expect(selectVisibleTurns(older, ids).map((t) => t.turnId)).toEqual([
      "turn_old",
      "turn_recent",
    ]);
  });
});
