import { memo, type ComponentProps } from "react";
import {
  Markdown,
  experimental_Icon as Icon,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";

import type { RoomThread, RoomTurn } from "../../shared/rooms.ts";
import { ClampedText } from "../components/clamped-text.tsx";
import { ProviderLogo } from "../components/provider-logo.tsx";
import { Spinner } from "../components/spinner.tsx";
import { ThreadName } from "../components/thread-name.tsx";
import { cn } from "../lib/utils";

const gutter =
  "absolute left-0 flex h-6 w-4 items-center justify-center text-subtle-foreground";
// bb keeps line breaks in prompts, but its plugin Markdown has no option for it.
// Breaks inside list items are still joined.
const promptText = "[&_p]:whitespace-pre-line";
const senderIcons = {
  user: { name: "UserRound", label: "You" },
  automation: { name: "Repeat", label: "Automation" },
  bb: { name: "Info", label: "bb" },
} as const;

/** A button, or plain content when there is nothing to open. */
function ThreadLink({ onClick, className, children }: ComponentProps<"button">) {
  if (!onClick) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "min-w-0 cursor-pointer text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        className,
      )}
    >
      {children}
    </button>
  );
}

function SenderAvatar({ sender }: { sender: RoomTurn["sender"] }) {
  if (sender.kind === "thread") {
    return <ProviderLogo providerId={sender.providerId} label={sender.title} />;
  }
  const icon = senderIcons[sender.kind];
  return <Icon name={icon.name} aria-label={icon.label} className="size-4" />;
}

function Prompt({ turn, thread }: { turn: RoomTurn; thread: RoomThread }) {
  const navigate = useBbNavigate();
  const { sender, promptMessageSeq } = turn;
  const openSender =
    sender.kind === "thread" && sender.canOpen
      ? () => navigate.toThread(sender.threadId)
      : undefined;
  const openPrompt = () =>
    navigate.toThread(
      thread.threadId,
      promptMessageSeq === null ? undefined : { messageSeq: promptMessageSeq },
    );

  return (
    <div className="relative pl-8">
      <ThreadLink onClick={openSender} className={cn(gutter, "top-2")}>
        <SenderAvatar sender={sender} />
      </ThreadLink>
      <div className="rounded-md bg-surface-recessed px-4 py-2">
        <div className="flex min-h-6 items-center gap-2 overflow-hidden whitespace-nowrap text-xs text-subtle-foreground">
          {sender.kind === "thread" ? (
            <ThreadLink onClick={openSender}>
              <ThreadName title={sender.title} />
            </ThreadLink>
          ) : null}
          <span className="shrink-0">to</span>
          <ThreadLink onClick={openPrompt} className="flex items-center gap-2">
            <ProviderLogo providerId={thread.providerId} />
            <ThreadName title={thread.title} />
          </ThreadLink>
        </div>
        {sender.kind === "bb" ? (
          <p className="whitespace-pre-wrap break-words text-xs text-subtle-foreground">
            {turn.prompt}
          </p>
        ) : (
          <ClampedText>
            <Markdown content={turn.prompt} className={promptText} />
          </ClampedText>
        )}
      </div>
    </div>
  );
}

function Reply({ turn, thread, isLatest }: TurnProps) {
  const navigate = useBbNavigate();
  const reply = turn.finalReply;
  const openReply = () =>
    navigate.toThread(
      thread.threadId,
      reply ? { messageSeq: reply.messageSeq } : undefined,
    );

  return (
    <div className="relative pl-8">
      <ThreadLink onClick={openReply} className={cn(gutter, "top-0")}>
        <ProviderLogo providerId={thread.providerId} label={thread.title} />
      </ThreadLink>
      <div className="flex min-h-6 items-center gap-2 overflow-hidden whitespace-nowrap">
        <ThreadLink onClick={openReply} className="text-sm text-subtle-foreground">
          <ThreadName title={thread.title} />
        </ThreadLink>
        {turn.state === "working" ? <Spinner label="Working" className="size-4" /> : null}
      </div>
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
          <Markdown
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

type TurnProps = { turn: RoomTurn; thread: RoomThread; isLatest: boolean };
export const Turn = memo(function Turn(props: TurnProps) {
  const { turn, thread } = props;
  return (
    <article className="flex flex-col gap-2">
      {turn.promptMessageId !== null ? <Prompt turn={turn} thread={thread} /> : null}
      {turn.state !== "done" || turn.finalReply ? <Reply {...props} /> : null}
    </article>
  );
});
