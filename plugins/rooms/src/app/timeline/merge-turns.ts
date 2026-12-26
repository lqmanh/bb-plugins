import type { RoomTurn } from "../../shared/rooms.ts";

export interface TimelineState {
  turns: RoomTurn[];
  cursor: string | null;
  completeSince: number | null;
}

export interface TimelinePage {
  turns: readonly RoomTurn[];
  nextCursor: string | null;
  completeSince: number | null;
}

export const turnKey = (turn: RoomTurn) => `${turn.threadId}:${turn.turnId}`;
const byStartedAt = (left: RoomTurn, right: RoomTurn) => left.startedAt - right.startedAt;

export function mergeNewestPage(
  state: TimelineState | null,
  page: TimelinePage,
): TimelineState {
  const { nextCursor: cursor, completeSince } = page;
  const fresh = { turns: [...page.turns], cursor, completeSince };
  if (!state) return fresh;
  const oldest = new Map<string, number>();
  for (const { threadId, startedAt } of page.turns) {
    oldest.set(threadId, Math.min(startedAt, oldest.get(threadId) ?? startedAt));
  }
  const pageKeys = new Set(page.turns.map(turnKey));
  const kept = state.turns.filter((turn) => {
    if (pageKeys.has(turnKey(turn))) return false;
    const at = oldest.get(turn.threadId);
    return (
      at === undefined || (!turn.turnId.startsWith("message:") && turn.startedAt < at)
    );
  });
  const connected = new Set(
    state.turns.filter((turn) => pageKeys.has(turnKey(turn))).map((t) => t.threadId),
  );
  // A thread got more new turns than fit on a page, so the ones in between are missing.
  if (kept.some((turn) => oldest.has(turn.threadId) && !connected.has(turn.threadId))) {
    return fresh;
  }
  return { ...state, turns: [...kept, ...page.turns].sort(byStartedAt) };
}

export function mergeOlderPage(state: TimelineState, page: TimelinePage): TimelineState {
  const byKey = new Map(state.turns.map((turn) => [turnKey(turn), turn]));
  for (const turn of page.turns) byKey.set(turnKey(turn), turn);
  return {
    turns: [...byKey.values()].sort(byStartedAt),
    cursor: page.nextCursor,
    completeSince: page.completeSince,
  };
}

export function selectVisibleTurns(
  state: TimelineState,
  threads: { has(threadId: string): boolean },
): RoomTurn[] {
  return state.turns.filter(
    (turn) =>
      threads.has(turn.threadId) &&
      (state.completeSince === null || turn.startedAt >= state.completeSince),
  );
}
