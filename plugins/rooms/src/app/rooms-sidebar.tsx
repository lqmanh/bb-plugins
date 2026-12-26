import {
  experimental_Icon as Icon,
  useBbNavigate,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";

import { IconTooltip } from "./components/icon-tooltip.tsx";
import { Button } from "./components/ui/button";
import { cn } from "./lib/utils";
import { NEW_ROOM_SUBPATH, ROOMS_PATH } from "./lib/routes.ts";
import { useRoomsQuery } from "./use-rooms-query.ts";

export function RoomsSidebar({ subPath }: PluginNavPanelProps) {
  const roomsQuery = useRoomsQuery();
  const navigate = useBbNavigate();
  const open = (path: string) => navigate.toPluginPanel(ROOMS_PATH, { subPath: path });
  const rooms = roomsQuery.data?.rooms.filter((room) => room.open) ?? [];

  return (
    <nav
      aria-label="Rooms"
      className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-2"
    >
      <div className="flex h-8 shrink-0 items-center justify-between pl-2">
        <h2 className="text-xs font-normal text-subtle-foreground">Rooms</h2>
        <IconTooltip label="New room">
          <Button
            variant="ghost"
            size="icon"
            aria-label="New room"
            className="size-8 text-subtle-foreground"
            onClick={() => open(NEW_ROOM_SUBPATH)}
          >
            <Icon name="Plus" aria-hidden="true" className="size-4" />
          </Button>
        </IconTooltip>
      </div>
      {rooms.map((room) => (
        <Button
          key={room.id}
          variant="ghost"
          size="sm"
          aria-current={room.id === subPath ? "page" : undefined}
          className={cn(
            "h-8 w-full shrink-0 justify-start px-2 text-sm font-normal",
            room.id === subPath
              ? "bg-state-hover text-foreground"
              : "text-subtle-foreground hover:text-foreground",
          )}
          onClick={() => open(room.id)}
        >
          <span className="min-w-0 flex-1 truncate text-left">{room.name}</span>
        </Button>
      ))}
    </nav>
  );
}
