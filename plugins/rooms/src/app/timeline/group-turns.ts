import type { PendingPrompt, RoomTurn } from "../../shared/rooms.ts";
import { turnKey } from "./merge-turns.ts";

export interface TurnBlock {
  key: string;
  turns: RoomTurn[];
  pending: PendingPrompt[];
}

export function groupTurns(
  turns: readonly RoomTurn[],
  pending: readonly PendingPrompt[],
  roomId: string,
): TurnBlock[] {
  const blocks: TurnBlock[] = [];
  const turnBlocks = new Map<string, TurnBlock>();
  for (const turn of turns) {
    const groupId = turn.promptMessageId !== null ? (turn.label?.groupId ?? null) : null;
    const key = groupId ?? turnKey(turn);
    let block = turnBlocks.get(key);
    if (!block) {
      block = { key, turns: [], pending: [] };
      turnBlocks.set(key, block);
      blocks.push(block);
    }
    block.turns.push(turn);
  }
  const pendingOnly: TurnBlock[] = [];
  const pendingBlocks = new Map<string, TurnBlock>();
  for (const entry of pending) {
    if (!entry.label || entry.label.roomId !== roomId || entry.retry) continue;
    const key = entry.label.groupId ?? entry.queuedMessageId;
    let block = turnBlocks.get(key) ?? pendingBlocks.get(key);
    if (!block) {
      block = { key, turns: [], pending: [] };
      pendingBlocks.set(key, block);
      pendingOnly.push(block);
    }
    block.pending.push(entry);
  }
  return [...blocks, ...pendingOnly];
}
