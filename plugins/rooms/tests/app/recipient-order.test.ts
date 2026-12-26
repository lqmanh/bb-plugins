import { describe, expect, it } from "vitest";

import {
  lastRecipients,
  lastWrittenByThread,
  pickRecipientRow,
  sortSendableThreads,
} from "../../src/app/composer/recipient-order.ts";
import type { PendingPrompt, RoomThread, RoomTurn } from "../../src/shared/rooms.ts";

const threads = ["thr_a", "thr_b", "thr_c", "thr_d", "thr_e"].map((threadId) => ({
  threadId,
})) as unknown as RoomThread[];
const user = { kind: "user" };
const agent = { kind: "thread" };
const label = (groupId: string) => ({ roomId: "room_1", roomName: "Room", groupId });
const turn = (threadId: string, startedAt: number, extra = {}) =>
  ({
    threadId,
    startedAt,
    sender: user,
    label: null,
    steers: [],
    ...extra,
  }) as unknown as RoomTurn;
const pending = (threadId: string, createdAt: number, extra = {}) =>
  ({
    threadId,
    createdAt,
    sender: user,
    label: null,
    ...extra,
  }) as unknown as PendingPrompt;
const pick = (turns: RoomTurn[], queued: PendingPrompt[] = []) => {
  const written = lastWrittenByThread(turns, queued);
  const ordered = sortSendableThreads(threads, written);
  return {
    order: ordered.map((thread) => thread.threadId),
    recipients: lastRecipients(ordered, written),
  };
};

describe("recipient order", () => {
  it("starts with the thread the user last wrote to anywhere, rest in room order", () => {
    const { order, recipients } = pick(
      [
        turn("thr_d", 100),
        turn("thr_c", 50, { steers: [{ sender: user, sentAt: 300, label: null }] }),
        turn("thr_e", 900, { sender: agent }),
      ],
      [pending("thr_b", 200)],
    );
    expect(order).toEqual(["thr_c", "thr_b", "thr_d", "thr_a", "thr_e"]);
    expect(recipients).toEqual(["thr_c"]);
  });

  it("picks every thread of the last message, until the user writes to one of them", () => {
    const group = { label: label("grp_1") };
    const sent = [turn("thr_a", 100, group), turn("thr_d", 100, group)];
    expect(pick(sent, [pending("thr_b", 100, group)]).recipients).toEqual([
      "thr_a",
      "thr_b",
      "thr_d",
    ]);
    expect(pick([...sent, turn("thr_d", 200)]).recipients).toEqual(["thr_d"]);
  });

  it("picks nobody when the user hasn't written yet", () => {
    expect(pick([turn("thr_a", 100, { sender: agent })]).recipients).toEqual([]);
  });

  it("lets a selected thread outside the top three take the last free place", () => {
    const ordered = ["thr_b", "thr_c", "thr_d", "thr_a", "thr_e"];
    const result = pickRecipientRow(ordered, ["thr_b", "thr_d", "thr_e"]);
    expect(result.shown).toEqual(["thr_b", "thr_e", "thr_d"]);
    expect(result.hidden).toEqual(["thr_c", "thr_a"]);
  });
});
