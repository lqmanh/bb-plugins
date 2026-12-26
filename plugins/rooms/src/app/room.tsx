import { useRef, useState } from "react";
import { useComposers } from "@get-bb/plugin-sdk/app";

import type { RoomQuote } from "../shared/rooms.ts";
import {
  lastRecipients,
  lastWrittenByThread,
  sortSendableThreads,
} from "./composer/recipient-order.ts";
import { RoomComposer } from "./composer/room-composer.tsx";
import { CenteredSpinner, LoadError } from "./components/spinner.tsx";
import { RoomTimeline } from "./timeline/room-timeline.tsx";
import type { ReplyAction } from "./timeline/turn.tsx";
import { useRoomTimeline } from "./timeline/use-room-timeline.ts";

export function Room({ roomId }: { roomId: string }) {
  const {
    room,
    threads,
    turns,
    newestTurns,
    pending,
    upToDate,
    error,
    refetch,
    olderFailed,
    loadOlder,
    dropOlder,
  } = useRoomTimeline(roomId);
  const composers = useComposers();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [quote, setQuote] = useState<RoomQuote | null>(null);
  const written = lastWrittenByThread(newestTurns, pending);
  const sendable = sortSendableThreads(
    room?.threads.filter((thread) => !thread.archived) ?? [],
    written,
  );
  const sendableIds = new Set(sendable.map((thread) => thread.threadId));
  const usable = (ids: readonly string[]) => ids.filter((id) => sendableIds.has(id));
  const recipients =
    [
      chosen ?? [],
      lastRecipients(sendable, written),
      sendable.slice(0, 1).map((thread) => thread.threadId),
    ]
      .map(usable)
      .find((ids) => ids.length > 0) ?? [];
  // Settle on the first up-to-date answer, so messages sent elsewhere can't switch
  // the recipient while the user is typing.
  if (chosen === null && upToDate) setChosen(recipients);
  const handleReply = (action: ReplyAction) => {
    setQuote(action.quote);
    setChosen(action.recipients);
    composers.find((composer) => composer.scope.kind === "threads")?.focus();
  };
  const scrollToBottom = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  if (!room || !turns) {
    return error ? <LoadError message={error} onRetry={refetch} /> : <CenteredSpinner />;
  }
  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <RoomTimeline
        roomId={roomId}
        threads={threads}
        turns={turns}
        pending={pending}
        sendableIds={sendableIds}
        onReply={handleReply}
        scrollRef={scrollRef}
        olderFailed={olderFailed}
        loadOlder={loadOlder}
        dropOlder={dropOlder}
      />
      {sendable.length > 0 ? (
        <div className="mx-auto w-full max-w-190 shrink-0 px-6 pb-4">
          <RoomComposer
            roomId={roomId}
            sendable={sendable}
            recipients={recipients}
            onRecipientsChange={setChosen}
            quote={quote}
            onQuoteChange={setQuote}
            scrollToBottom={scrollToBottom}
          />
        </div>
      ) : null}
    </div>
  );
}
