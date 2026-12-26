import { Fragment } from "react";

import type { RoomQuote, RoomThread, RoomTurn, TurnSender } from "../../shared/rooms.ts";
import { cutContextText } from "../../shared/text.ts";
import type { TurnBlock } from "./group-turns.ts";
import { Prompt, type PromptRecipient } from "./prompt.tsx";
import { PendingReply, Reply } from "./reply.tsx";

export interface ReplyAction {
  quote: RoomQuote;
  recipients: string[];
}

function senderName(sender: TurnSender): string {
  if (sender.kind === "user") return "You";
  if (sender.kind === "automation") return "Automation";
  if (sender.kind === "bb") return "bb";
  return sender.title;
}

export function Turn(props: {
  block: TurnBlock;
  threads: ReadonlyMap<string, RoomThread>;
  latestReplyTurnIds: ReadonlyMap<string, string>;
  sendableIds: ReadonlySet<string>;
  onReply: (action: ReplyAction) => void;
}) {
  const { block, threads, latestReplyTurnIds, sendableIds, onReply } = props;
  const promptTurns = block.turns.filter((turn) => turn.promptMessageId !== null);
  const first = promptTurns[0] ?? block.pending[0];
  const waiting = promptTurns.length === 0 ? (block.pending[0] ?? null) : null;
  const recipients: PromptRecipient[] = [
    ...promptTurns.map((turn) => ({
      threadId: turn.threadId,
      messageSeq: turn.promptMessageSeq,
    })),
    ...block.pending.map((pending) => ({ threadId: pending.threadId, messageSeq: null })),
  ];
  const refTurn = promptTurns.find(
    (turn) => turn.promptMessageSeq !== null && sendableIds.has(turn.threadId),
  );
  const replyTo = (
    threadId: string,
    messageSeq: number,
    name: string,
    text: string,
    recipientIds: readonly string[],
  ) => {
    const recipients = recipientIds.filter((id) => sendableIds.has(id));
    if (recipients.length === 0) return undefined;
    return () =>
      onReply({
        quote: { threadId, messageSeq, name, text: cutContextText(text) },
        recipients,
      });
  };
  const promptReply =
    first && refTurn
      ? replyTo(
          refTurn.threadId,
          refTurn.promptMessageSeq!,
          senderName(first.sender),
          first.prompt,
          recipients.map((recipient) => recipient.threadId),
        )
      : undefined;
  const replyView = (turn: RoomTurn) => {
    const thread = threads.get(turn.threadId);
    if (!thread) return null;
    const reply = turn.finalReply;
    const showReply = turn.state !== "done" || reply !== null;
    if (!showReply && turn.steers.length === 0) return null;
    return (
      <Fragment key={`${turn.threadId}:${turn.turnId}`}>
        {turn.steers.map((steer) => (
          <Prompt
            key={steer.messageId}
            sender={steer.sender}
            prompt={steer.prompt}
            quote={steer.label?.quote ?? null}
            recipients={[{ threadId: turn.threadId, messageSeq: steer.messageSeq }]}
            waiting={null}
            threads={threads}
            onReply={replyTo(
              turn.threadId,
              steer.messageSeq,
              senderName(steer.sender),
              steer.prompt,
              [turn.threadId],
            )}
          />
        ))}
        {showReply ? (
          <Reply
            turn={turn}
            thread={thread}
            isLatest={latestReplyTurnIds.get(turn.threadId) === turn.turnId}
            onReply={
              reply
                ? replyTo(turn.threadId, reply.messageSeq, thread.title, reply.text, [
                    turn.threadId,
                  ])
                : undefined
            }
          />
        ) : null}
      </Fragment>
    );
  };
  return (
    <article className="flex min-w-0 flex-col gap-2">
      {first ? (
        <Prompt
          sender={first.sender}
          prompt={first.prompt}
          quote={first.label?.quote ?? null}
          recipients={recipients}
          waiting={waiting}
          threads={threads}
          onReply={promptReply}
        />
      ) : null}
      {block.turns.map(replyView)}
      {block.pending.map((pending) => {
        if (waiting) return null;
        const thread = threads.get(pending.threadId);
        return thread ? (
          <PendingReply
            key={`pending:${pending.threadId}`}
            pending={pending}
            thread={thread}
          />
        ) : null;
      })}
    </article>
  );
}
