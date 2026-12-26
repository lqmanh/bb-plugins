import { Fragment, useState } from "react";
import { experimental_Icon as Icon, useBbNavigate } from "@get-bb/plugin-sdk/app";

import type {
  PendingPrompt,
  RoomLabel,
  RoomThread,
  TurnSender,
} from "../../shared/rooms.ts";
import { ClampedText } from "../components/clamped-text.tsx";
import { ProviderLogo } from "../components/provider-logo.tsx";
import { QuoteLine } from "../components/quote-line.tsx";
import { ThreadMarkdown } from "../components/thread-markdown.tsx";
import { ThreadName } from "../components/thread-name.tsx";
import { ThreadLink } from "../components/thread-link.tsx";
import { GUTTER_CLASS } from "../lib/classes";
import { cn } from "../lib/utils";
import { ReplyButton, WaitingTag } from "./reply.tsx";

const header = "flex min-h-6 items-center gap-2 pr-6 text-xs text-subtle-foreground";
// bb keeps line breaks in prompts, but its plugin Markdown has no option for it.
// Breaks inside list items are still joined.
const promptText = "[&_p]:whitespace-pre-line";
const icons = {
  user: ["UserRound", "You"],
  automation: ["Repeat", "Automation"],
  bb: ["Info", "bb"],
} as const;
export type PromptRecipient = {
  threadId: string;
  messageSeq: number | null;
};

export function Prompt(props: {
  sender: TurnSender;
  prompt: string;
  quote: RoomLabel["quote"];
  recipients: PromptRecipient[];
  waiting: PendingPrompt | null;
  threads: ReadonlyMap<string, RoomThread>;
  onReply?: () => void;
}) {
  const { sender, prompt, quote, recipients, waiting, threads } = props;
  const { onReply } = props;
  const navigate = useBbNavigate();
  const [showAll, setShowAll] = useState(false);
  const openSender =
    sender.kind === "thread" && sender.canOpen
      ? () => navigate.toThread(sender.threadId)
      : undefined;
  const openRecipient = (r: PromptRecipient) =>
    navigate.toThread(
      r.threadId,
      r.messageSeq === null ? undefined : { messageSeq: r.messageSeq },
    );
  const all = recipients.length < 5 || showAll;
  const shown = all ? recipients : recipients.slice(0, 3);
  const wrap = all && recipients.length >= 5;
  return (
    <div className="group relative min-w-0 pl-8">
      <ThreadLink onClick={openSender} className={cn(GUTTER_CLASS, "top-2")}>
        {sender.kind === "thread" ? (
          <ProviderLogo providerId={sender.providerId} label={sender.title} />
        ) : (
          <Icon
            name={icons[sender.kind][0]}
            aria-label={icons[sender.kind][1]}
            className="size-4"
          />
        )}
      </ThreadLink>
      {onReply ? (
        <div className="absolute right-2 top-2 z-10">
          <ReplyButton onClick={onReply} />
        </div>
      ) : null}
      <div className="min-w-0 rounded-md bg-surface-recessed px-4 py-2">
        <div
          className={cn(header, wrap ? "flex-wrap" : "overflow-hidden whitespace-nowrap")}
        >
          {sender.kind === "thread" ? (
            <ThreadLink onClick={openSender}>
              <ThreadName title={sender.title} />
            </ThreadLink>
          ) : null}
          <span className="shrink-0">to</span>
          {shown.map((recipient, index) => {
            const thread = threads.get(recipient.threadId);
            if (!thread) return null;
            return (
              <Fragment key={recipient.threadId}>
                {index > 0 ? <span className="-ml-2 shrink-0">,</span> : null}
                <ThreadLink
                  onClick={() => openRecipient(recipient)}
                  className="flex min-w-0 items-center gap-2"
                >
                  <ProviderLogo providerId={thread.providerId} />
                  <ThreadName title={thread.title} />
                </ThreadLink>
              </Fragment>
            );
          })}
          {!all ? (
            <ThreadLink
              aria-expanded={false}
              onClick={() => setShowAll(true)}
              className="shrink-0"
            >
              {recipients.length - 3} more
            </ThreadLink>
          ) : null}
          {waiting ? <WaitingTag state={waiting.state} sendAt={waiting.sendAt} /> : null}
        </div>
        {quote ? (
          <QuoteLine
            quote={quote}
            onOpen={() =>
              navigate.toThread(quote.threadId, { messageSeq: quote.messageSeq })
            }
            className="my-1"
          />
        ) : null}
        {sender.kind === "bb" ? (
          <p className="whitespace-pre-wrap break-words text-xs text-subtle-foreground">
            {prompt}
          </p>
        ) : (
          <ClampedText>
            <ThreadMarkdown
              thread={threads.get(recipients[0]?.threadId ?? "")}
              content={prompt}
              className={promptText}
            />
          </ClampedText>
        )}
      </div>
    </div>
  );
}
