import { useEffect, useRef, useState } from "react";
import { experimental_useRpcQuery, useRpc } from "@get-bb/plugin-sdk/app";

import { roomsRpcContract } from "../../shared/rooms.ts";
import {
  mergeNewestPage,
  mergeOlderPage,
  selectVisibleTurns,
  type TimelineState,
} from "./merge-turns.ts";

export function useRoomTimeline(roomId: string) {
  const query = experimental_useRpcQuery({
    contract: roomsRpcContract,
    method: "timeline",
    input: { roomId },
  });
  const rpc = useRpc<typeof roomsRpcContract>();
  const [state, setState] = useState<TimelineState | null>(null);
  const [olderFailed, setOlderFailed] = useState(false);
  const loadingRef = useRef(false);

  useEffect(() => {
    if (!query.data) return;
    const page = query.data;
    setState((previous) => mergeNewestPage(previous, page));
  }, [query.data]);

  const loadOlder = async () => {
    const cursor = state?.cursor;
    if (!cursor || loadingRef.current) return;
    loadingRef.current = true;
    setOlderFailed(false);
    try {
      const page = await rpc.call("timeline", { roomId, cursor });
      // Older turns may have been dropped meanwhile, and this page wouldn't connect.
      setState((previous) =>
        previous?.cursor === cursor ? mergeOlderPage(previous, page) : previous,
      );
    } catch {
      setOlderFailed(true);
    } finally {
      loadingRef.current = false;
    }
  };

  /** Goes back to the newest page, because every update redraws all loaded turns. */
  const dropOlder = () => {
    const page = query.data;
    if (!page) return;
    setState((previous) =>
      previous && previous.turns.length > page.turns.length
        ? mergeNewestPage(null, page)
        : previous,
    );
  };

  const threads = new Map(
    [...(query.data?.room.threads ?? []), ...(query.data?.removedThreads ?? [])].map(
      (thread) => [thread.threadId, thread],
    ),
  );
  const turns = state ? selectVisibleTurns(state, threads) : undefined;

  return {
    room: query.data?.room,
    newestTurns: query.data?.turns ?? [],
    upToDate: query.data !== undefined && !query.isFetching,
    threads,
    turns,
    pending: query.data?.pending ?? [],
    error: query.error?.message,
    refetch: query.refetch,
    olderFailed,
    loadOlder,
    dropOlder,
  };
}
