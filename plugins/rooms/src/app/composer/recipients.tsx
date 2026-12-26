import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";

import type { RoomThread } from "../../shared/rooms.ts";
import { IconTooltip } from "../components/icon-tooltip.tsx";
import { ProviderLogo } from "../components/provider-logo.tsx";
import { Spinner } from "../components/spinner.tsx";
import { ThreadName } from "../components/thread-name.tsx";
import { buttonVariants } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { ROW_CLASS } from "../lib/classes";
import { cn } from "../lib/utils";
import { pickRecipientRow } from "./recipient-order.ts";

const rowButton = cn(
  buttonVariants({ variant: "ghost", size: "sm" }),
  "min-w-0 shrink-0 px-2 font-normal text-subtle-foreground aria-pressed:font-medium",
);
// Halves of one button, as in bb's send button. bb's composer loads its own unscoped
// utilities after ours, so overrides need !important.
const leftHalf = "rounded-r-none! pr-1! focus-visible:z-10";
const rightHalf = "rounded-l-none! px-1! focus-visible:z-10";
const narrowWhole = "@max-[35rem]:rounded-md! @max-[35rem]:pr-2!";
const narrowHidden = "@max-[35rem]:hidden!";

function face(thread: RoomThread, tooltip: boolean, nameClass?: string): ReactNode {
  return (
    <>
      <ProviderLogo providerId={thread.providerId} />
      <span className={cn("flex min-w-0 overflow-hidden", nameClass)}>
        <ThreadName title={thread.title} tooltip={tooltip} />
      </span>
      {thread.working ? <Spinner label="Working" className="size-4" /> : null}
    </>
  );
}

export function Recipients({
  sendable,
  recipients,
  onChange,
}: {
  sendable: readonly RoomThread[];
  recipients: readonly string[];
  onChange: (threadIds: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const beforeEveryone = useRef<string[] | null>(null);
  const byId = new Map(sendable.map((thread) => [thread.threadId, thread]));
  const { shown, hidden } = pickRecipientRow(
    sendable.map((thread) => thread.threadId),
    recipients,
  );
  const hasMore = sendable.length > 3;
  const selected = (id: string) => recipients.includes(id);
  const allSelected = sendable.length > 0 && sendable.every((t) => selected(t.threadId));
  const narrowName = recipients.length > 1 ? "@max-[35rem]:sr-only!" : undefined;
  const toggle = (id: string) => {
    if (!selected(id)) onChange([...recipients, id]);
    else if (recipients.length > 1) onChange(recipients.filter((entry) => entry !== id));
  };
  const everyone = () => {
    if (allSelected) {
      const previous = (beforeEveryone.current ?? []).filter((id) => byId.has(id));
      beforeEveryone.current = null;
      onChange(previous.length > 0 ? previous : [sendable[0]!.threadId]);
    } else {
      beforeEveryone.current = [...recipients];
      onChange(sendable.map((thread) => thread.threadId));
    }
  };
  const query = search.trim().toLowerCase();
  const filtered = sendable.filter((thread) =>
    thread.title.toLowerCase().includes(query),
  );

  return (
    <div className="flex min-w-0 items-center gap-1 whitespace-nowrap">
      <span
        className={cn(
          "shrink-0 px-1 text-xs text-subtle-foreground",
          hasMore && narrowHidden,
        )}
      >
        to
      </span>
      {shown.map((threadId) => {
        const thread = byId.get(threadId);
        if (!thread) return null;
        const picked = selected(threadId);
        return (
          <span
            key={threadId}
            className={cn(
              "flex min-w-0 rounded-md",
              !picked && "shrink-0 hover:bg-state-hover",
            )}
          >
            <IconTooltip label={thread.title}>
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => (picked ? toggle(threadId) : onChange([threadId]))}
                className={cn(
                  rowButton,
                  picked ? "shrink" : cn(leftHalf, hasMore && narrowWhole),
                )}
              >
                {face(thread, false, picked ? narrowName : "sr-only!")}
              </button>
            </IconTooltip>
            {!picked ? (
              <IconTooltip label={`Also send to ${thread.title}`}>
                <button
                  type="button"
                  aria-label={`Also send to ${thread.title}`}
                  onClick={() => onChange([...recipients, threadId])}
                  className={cn(rowButton, rightHalf, hasMore && narrowHidden)}
                >
                  <Icon name="Plus" aria-hidden className="size-3.5" />
                </button>
              </IconTooltip>
            ) : null}
          </span>
        );
      })}
      {sendable.length > 1 ? (
        <IconTooltip label="Everyone">
          <button
            type="button"
            aria-label="Everyone"
            aria-pressed={allSelected}
            onClick={everyone}
            className={cn(rowButton, hasMore && narrowHidden)}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-4"
              aria-hidden
            >
              <circle cx="9" cy="8" r="3.5" />
              <path d="M2.5 19.5c.6-3.6 3-5.5 6.5-5.5s5.9 1.9 6.5 5.5M15.5 4.8a3.5 3.5 0 0 1 0 6.4M17.5 14.4c2.2.7 3.6 2.4 4 5.1" />
            </svg>
          </button>
        </IconTooltip>
      ) : null}
      {hasMore ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(
                rowButton,
                "gap-1",
                hidden.some(selected) && "bg-state-active font-medium text-foreground",
              )}
            >
              {hidden.length} more
              <Icon name="ChevronDown" aria-hidden className="size-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" align="start" sideOffset={8} className="w-76 p-2">
            <Input
              type="search"
              aria-label="Search threads"
              placeholder="Search threads"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-8 text-xs"
            />
            <div className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto">
              <label className={cn(ROW_CLASS, "min-h-8")}>
                <Checkbox checked={allSelected} onCheckedChange={everyone} />
                <span>Everyone</span>
              </label>
              {filtered.map((thread) => {
                const checked = selected(thread.threadId);
                const last = checked && recipients.length <= 1;
                return (
                  <label
                    key={thread.threadId}
                    className={cn(ROW_CLASS, "min-h-8", last && "cursor-default")}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={last}
                      onCheckedChange={() => toggle(thread.threadId)}
                    />
                    {face(thread, true)}
                  </label>
                );
              })}
              {filtered.length === 0 ? (
                <p className="px-2 py-4 text-sm text-subtle-foreground">
                  No threads found
                </p>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
