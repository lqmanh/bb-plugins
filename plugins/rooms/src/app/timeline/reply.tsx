import type { ReactNode } from "react";
import { experimental_Icon as Icon, useBbNavigate } from "@get-bb/plugin-sdk/app";

import type { PendingPrompt, RoomThread, RoomTurn } from "../../shared/rooms.ts";
import { ClampedText } from "../components/clamped-text.tsx";
import { IconTooltip } from "../components/icon-tooltip.tsx";
import { ProviderLogo } from "../components/provider-logo.tsx";
import { Spinner } from "../components/spinner.tsx";
import { ThreadMarkdown } from "../components/thread-markdown.tsx";
import { ThreadName } from "../components/thread-name.tsx";
import { ThreadLink } from "../components/thread-link.tsx";
import { buttonVariants } from "../components/ui/button";
import { GUTTER_CLASS } from "../lib/classes";
import { cn } from "../lib/utils";

const replyButtonClass = cn(
  buttonVariants({ variant: "ghost", size: "icon" }),
  "size-6 text-subtle-foreground opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100",
);
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });

function waitTime(sendAt: number): string {
  const date = new Date(sendAt);
  const time = timeFormat.format(date);
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${dayFormat.format(date)} ${time}`;
}

export function WaitingTag({
  state,
  sendAt,
}: {
  state: PendingPrompt["state"];
  sendAt: number | null;
}) {
  const scheduled = state === "scheduled";
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-border px-2 text-xs text-subtle-foreground">
      {scheduled ? <Icon name="Clock" aria-hidden className="size-3.5" /> : null}
      {scheduled && sendAt !== null ? waitTime(sendAt) : "Queued"}
    </span>
  );
}

export function ReplyButton({ onClick }: { onClick: () => void }) {
  return (
    <IconTooltip label="Reply">
      <button
        type="button"
        aria-label="Reply"
        onClick={onClick}
        className={replyButtonClass}
      >
        <Icon name="ArrowTurnBackward" aria-hidden className="size-4" />
      </button>
    </IconTooltip>
  );
}

function Identity({
  thread,
  open,
  children,
}: {
  thread: RoomThread;
  open: () => void;
  children?: ReactNode;
}) {
  return (
    <>
      <ThreadLink onClick={open} className={cn(GUTTER_CLASS, "top-0")}>
        <ProviderLogo providerId={thread.providerId} label={thread.title} />
      </ThreadLink>
      <div className="flex min-h-6 items-center gap-2 overflow-hidden whitespace-nowrap">
        <ThreadLink onClick={open} className="text-sm text-subtle-foreground">
          <ThreadName title={thread.title} />
        </ThreadLink>
        {children}
      </div>
    </>
  );
}

export function Reply(props: {
  turn: RoomTurn;
  thread: RoomThread;
  isLatest: boolean;
  onReply?: () => void;
}) {
  const { turn, thread, isLatest, onReply } = props;
  const navigate = useBbNavigate();
  const reply = turn.finalReply;
  const openReply = () =>
    navigate.toThread(
      thread.threadId,
      reply ? { messageSeq: reply.messageSeq } : undefined,
    );
  return (
    <div className="group relative pl-8">
      {onReply ? (
        <div className="absolute right-0 top-0 z-10">
          <ReplyButton onClick={onReply} />
        </div>
      ) : null}
      <Identity thread={thread} open={openReply}>
        {turn.state === "working" ? <Spinner label="Working" className="size-4" /> : null}
      </Identity>
      {turn.state === "failed" ? (
        <div
          role="alert"
          className="flex items-start gap-2 text-sm text-destructive-text"
        >
          <Icon name="AlertTriangle" aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{turn.error ?? "Turn failed"}</span>
        </div>
      ) : null}
      {reply ? (
        <ClampedText defaultExpanded={isLatest}>
          <ThreadMarkdown
            thread={thread}
            content={reply.text}
            experimental_message={{
              id: reply.messageId,
              threadId: turn.threadId,
              turnId: turn.turnId,
              projectId: thread.projectId,
            }}
          />
        </ClampedText>
      ) : null}
    </div>
  );
}

export function PendingReply({
  pending,
  thread,
}: {
  pending: PendingPrompt;
  thread: RoomThread;
}) {
  const navigate = useBbNavigate();
  return (
    <div className="relative pl-8">
      <Identity thread={thread} open={() => navigate.toThread(thread.threadId)} />
      <div className="mt-1">
        <WaitingTag state={pending.state} sendAt={pending.sendAt} />
      </div>
    </div>
  );
}
