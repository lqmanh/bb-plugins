import { useState, type FormEvent } from "react";
import {
  experimental_showErrorToast,
  experimental_useRpcMutation,
  experimental_useSidebarThreads,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";

import { roomsRpcContract } from "../shared/rooms.ts";
import { ProviderLogo } from "./components/provider-logo.tsx";
import { CenteredSpinner } from "./components/spinner.tsx";
import { ThreadName } from "./components/thread-name.tsx";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";
import { Input } from "./components/ui/input";
import { ROOMS_PATH } from "./lib/routes.ts";
import { cn } from "./lib/utils";
import { useRoomsQuery } from "./use-rooms-query.ts";

export function NewRoom() {
  const sidebar = experimental_useSidebarThreads();
  const roomsQuery = useRoomsQuery();
  const navigate = useBbNavigate();
  const createRoom = experimental_useRpcMutation({
    contract: roomsRpcContract,
    method: "createRoom",
  });
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [name, setName] = useState("");

  const projects = new Map(sidebar.projects.map((project) => [project.id, project.name]));
  const needle = search.trim().toLowerCase();
  const available = sidebar.threads
    .filter((thread) => !thread.isHidden)
    .map((thread) => ({ thread, projectName: projects.get(thread.projectId) ?? "" }))
    .filter(({ thread, projectName }) =>
      `${thread.displayTitle} ${projectName}`.toLowerCase().includes(needle),
    )
    .sort((left, right) => right.thread.updatedAt - left.thread.updatedAt);
  const visible = available.slice(0, 50);
  const placeholder =
    selectedIds
      .map((id) => sidebar.threads.find((thread) => thread.id === id)?.displayTitle)
      .filter(Boolean)
      .join(", ") || "Room name";

  const toggle = (threadId: string) =>
    setSelectedIds((ids) =>
      ids.includes(threadId) ? ids.filter((id) => id !== threadId) : [...ids, threadId],
    );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    createRoom.mutate({ name: name.trim() || placeholder, threadIds: selectedIds }).then(
      async (room) => {
        await roomsQuery.refetch();
        navigate.toPluginPanel(ROOMS_PATH, { subPath: room.id, replace: true });
      },
      (error) =>
        experimental_showErrorToast({ error, fallbackMessage: "Couldn't create room" }),
    );
  };

  return (
    <div className="h-full overflow-y-auto bg-background text-foreground">
      <form
        onSubmit={submit}
        className="mx-auto flex w-full max-w-[512px] flex-col gap-4 px-6 py-8"
      >
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-2">
            <span className="text-xs text-subtle-foreground">Threads</span>
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search threads in any project"
            />
          </label>
          <div
            role="group"
            aria-label="Threads"
            className="flex max-h-64 flex-col gap-1 overflow-y-auto"
          >
            {sidebar.status === "loading" ? (
              <CenteredSpinner />
            ) : sidebar.status === "error" ? (
              <p role="alert" className="p-2 text-xs text-destructive-text">
                Couldn't load threads
              </p>
            ) : visible.length === 0 ? (
              <p className="p-2 text-xs text-subtle-foreground">No threads found</p>
            ) : (
              visible.map(({ thread, projectName }) => (
                <label
                  key={thread.id}
                  className={cn(
                    "flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-state-hover",
                    selectedIds.includes(thread.id) && "bg-state-hover",
                  )}
                >
                  <Checkbox
                    checked={selectedIds.includes(thread.id)}
                    onCheckedChange={() => toggle(thread.id)}
                  />
                  <ProviderLogo providerId={thread.providerId} />
                  <span className="min-w-0 flex-1">
                    <ThreadName title={thread.displayTitle} />
                  </span>
                  <span className="shrink-0 text-xs text-subtle-foreground">
                    {projectName}
                  </span>
                </label>
              ))
            )}
          </div>
          {available.length > 50 ? (
            <p className="text-xs text-subtle-foreground">Showing 50. Search for more.</p>
          ) : null}
        </div>
        <label className="flex flex-col gap-2">
          <span className="text-xs text-subtle-foreground">Name</span>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={placeholder}
          />
        </label>
        <div>
          <Button disabled={selectedIds.length === 0 || createRoom.isPending}>
            Create room
          </Button>
        </div>
      </form>
    </div>
  );
}
