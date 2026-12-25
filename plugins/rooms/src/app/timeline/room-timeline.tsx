import { useEffect, useRef } from "react";

import { CenteredSpinner, LoadError } from "../components/spinner.tsx";
import { Button } from "../components/ui/button";
import { turnKey } from "./merge-turns.ts";
import { Turn } from "./turn.tsx";
import { useRoomTimeline } from "./use-room-timeline.ts";

export function RoomTimeline({ roomId }: { roomId: string }) {
  const { threads, turns, error, refetch, olderFailed, loadOlder } =
    useRoomTimeline(roomId);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadOlderNearTop = () => {
    const element = scrollRef.current;
    if (!element || olderFailed) return;
    // scrollTop is 0 at the bottom of the room and negative above it.
    const top = element.scrollHeight - element.clientHeight + element.scrollTop;
    if (top <= 400) void loadOlder();
  };
  // After every render, because a loaded page can add too little to scroll.
  useEffect(loadOlderNearTop);

  if (!turns) {
    return error ? <LoadError message={error} onRetry={refetch} /> : <CenteredSpinner />;
  }
  const latestTurnIds = new Map(turns.map((turn) => [turn.threadId, turn.turnId]));

  return (
    <div
      ref={scrollRef}
      onScroll={loadOlderNearTop}
      data-room-scroll=""
      className="flex h-full flex-col-reverse overflow-y-auto bg-background text-foreground"
    >
      <div className="mb-auto mx-auto flex w-full max-w-[760px] flex-col gap-4 px-6 py-4 pb-12">
        {olderFailed ? (
          <div
            role="alert"
            className="flex items-center justify-center gap-2 text-xs text-destructive-text"
          >
            <span>Couldn't load older messages</span>
            <Button variant="outline" size="sm" onClick={() => void loadOlder()}>
              Retry
            </Button>
          </div>
        ) : null}
        {turns.length === 0 ? (
          <p className="py-4 text-center text-sm text-subtle-foreground">
            Nothing here yet. New messages in these threads will show up here.
          </p>
        ) : (
          turns.map((turn) => (
            <Turn
              key={turnKey(turn)}
              turn={turn}
              thread={threads.get(turn.threadId)!}
              isLatest={latestTurnIds.get(turn.threadId) === turn.turnId}
            />
          ))
        )}
      </div>
    </div>
  );
}
