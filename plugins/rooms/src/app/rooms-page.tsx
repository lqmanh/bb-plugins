import { useEffect } from "react";
import { useBbNavigate, type PluginNavPanelProps } from "@get-bb/plugin-sdk/app";

import { CenteredSpinner, LoadError } from "./components/spinner.tsx";
import { NEW_ROOM_SUBPATH, ROOMS_PATH } from "./lib/routes.ts";
import { NewRoom } from "./new-room.tsx";
import { RoomTimeline } from "./timeline/room-timeline.tsx";
import { useRoomsQuery } from "./use-rooms-query.ts";

export function useRoomsPageTitle({ subPath }: PluginNavPanelProps) {
  const roomsQuery = useRoomsQuery();
  if (subPath === NEW_ROOM_SUBPATH) return { title: "New room" };
  const room = roomsQuery.data?.rooms.find((entry) => entry.id === subPath);
  return room ? { title: room.name } : null;
}

export function RoomsPage({ subPath }: PluginNavPanelProps) {
  const roomsQuery = useRoomsQuery();
  const navigate = useBbNavigate();
  const rooms = roomsQuery.data?.rooms;

  useEffect(() => {
    if (subPath !== "" || !rooms) return;
    const target = rooms.find((room) => room.open)?.id ?? NEW_ROOM_SUBPATH;
    navigate.toPluginPanel(ROOMS_PATH, { subPath: target, replace: true });
  }, [subPath, rooms, navigate]);

  if (subPath === NEW_ROOM_SUBPATH) return <NewRoom />;
  if (subPath === "") {
    return roomsQuery.error && !rooms ? (
      <LoadError message={roomsQuery.error.message} onRetry={roomsQuery.refetch} />
    ) : (
      <CenteredSpinner />
    );
  }
  if (rooms && !rooms.some((room) => room.id === subPath)) {
    return (
      <div className="flex h-full items-center justify-center bg-background p-4 text-sm text-subtle-foreground">
        This room doesn't exist any more.
      </div>
    );
  }
  return <RoomTimeline key={subPath} roomId={subPath} />;
}
