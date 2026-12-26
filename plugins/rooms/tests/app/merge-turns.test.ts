import { describe, expect, it } from "vitest";

import {
  mergeNewestPage,
  mergeOlderPage,
  selectVisibleTurns,
} from "../../src/app/timeline/merge-turns.ts";
import type { RoomTurn } from "../../src/shared/rooms.ts";

const turn = (turnId: string, startedAt: number) =>
  ({ threadId: "thr_1", turnId, startedAt }) as unknown as RoomTurn;
const state = (turns: RoomTurn[], completeSince: number | null = null) => ({
  turns,
  cursor: null,
  completeSince,
});
const page = (...turns: RoomTurn[]) => ({ turns, nextCursor: null, completeSince: null });

describe("merging timeline pages", () => {
  it("replaces a provisional prompt and keeps older turns dropped from the page", () => {
    const old = turn("turn_old", 100);
    const shared = turn("turn_shared", 150);
    const real = turn("turn_real", 300);
    const held = state([old, shared, turn("message:temp", 200)]);
    expect(mergeNewestPage(held, page(shared, real)).turns).toEqual([old, shared, real]);
  });

  it("starts again from the newest page when a thread's turns no longer connect", () => {
    const other = { ...turn("turn_other", 150), threadId: "thr_2" };
    const held = { ...state([turn("turn_old", 100), other]), cursor: "older" };
    const newest = { ...page(other, turn("turn_new", 300)), nextCursor: "newer" };
    expect(mergeNewestPage(held, newest)).toEqual(mergeNewestPage(null, newest));
  });

  it("replaces a held turn whose start time changed", () => {
    const finished = turn("turn_run", 200);
    const held = state([turn("turn_run", 100)]);
    expect(mergeNewestPage(held, page(finished)).turns).toEqual([finished]);
  });

  it("hides turns before completeSince until an older page arrives", () => {
    const old = turn("turn_old", 100);
    const recent = turn("turn_recent", 300);
    const held = state([old, recent], 250);
    const threads = new Set(["thr_1"]);
    expect(selectVisibleTurns(held, threads)).toEqual([recent]);
    const older = mergeOlderPage(held, page(old));
    expect(selectVisibleTurns(older, threads)).toEqual([old, recent]);
  });
});
