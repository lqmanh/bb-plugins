import { useEffect, type RefObject } from "react";

import type { PendingPrompt, RoomThread, RoomTurn } from "../../shared/rooms.ts";
import { Button } from "../components/ui/button";
import { groupTurns } from "./group-turns.ts";
import { Turn, type ReplyAction } from "./turn.tsx";

export function RoomTimeline(props: {
  roomId: string;
  threads: ReadonlyMap<string, RoomThread>;
  turns: readonly RoomTurn[];
  pending: readonly PendingPrompt[];
  sendableIds: ReadonlySet<string>;
  onReply: (action: ReplyAction) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  olderFailed: boolean;
  loadOlder: () => void | Promise<void>;
  dropOlder: () => void;
}) {
  const { roomId, threads, turns, pending, sendableIds, onReply, scrollRef } = props;
  const blocks = groupTurns(turns, pending, roomId);
  const latestReplyTurnIds = new Map(
    turns.filter((turn) => turn.finalReply).map((turn) => [turn.threadId, turn.turnId]),
  );
  const loadOrDropOlder = () => {
    const element = scrollRef.current;
    if (!element) return;
    // scrollTop is 0 at the bottom of the room and negative above it.
    if (element.scrollTop > -1 && element.scrollHeight > 10 * element.clientHeight) {
      props.dropOlder();
    }
    if (props.olderFailed) return;
    const top = element.scrollHeight - element.clientHeight + element.scrollTop;
    if (top <= 400) void props.loadOlder();
  };
  // After every render, because a loaded page can add too little to scroll.
  useEffect(loadOrDropOlder);
  return (
    <div
      ref={scrollRef}
      onScroll={loadOrDropOlder}
      data-room-scroll=""
      className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto bg-background text-foreground"
    >
      <div className="mb-auto mx-auto flex w-full max-w-190 flex-col gap-4 px-6 py-4 pb-12">
        {props.olderFailed ? (
          <div
            role="alert"
            className="flex items-center justify-center gap-2 text-xs text-destructive-text"
          >
            <span>Couldn't load older messages</span>
            <Button variant="outline" size="sm" onClick={() => void props.loadOlder()}>
              Retry
            </Button>
          </div>
        ) : null}
        {blocks.length === 0 ? (
          <p className="py-4 text-center text-sm text-subtle-foreground">
            Nothing here yet. New messages in these threads will show up here.
          </p>
        ) : (
          blocks.map((block) => (
            <Turn
              key={block.key}
              block={block}
              threads={threads}
              latestReplyTurnIds={latestReplyTurnIds}
              sendableIds={sendableIds}
              onReply={onReply}
            />
          ))
        )}
      </div>
    </div>
  );
}
