import type { RoomLabel } from "../shared/rooms.ts";
import { CONTEXT_MESSAGE_LIMIT, cutContextText } from "./text.ts";
import type { ExtractedTurn } from "./timeline/turns.ts";

interface ContextThread {
  id: string;
  title: string;
  archived: boolean;
}

export function buildRoomContext(args: {
  room: { id: string; name: string };
  recipientThreadId: string;
  threads: ReadonlyArray<ContextThread>;
  turns: ReadonlyArray<ExtractedTurn>;
  quote: { threadId: string; messageSeq: number; text: string } | null;
  cutoff: { hasPrevious: boolean; at: number };
  until?: number;
  alsoSentTo?: ReadonlyArray<string>;
  suppressGroups?: ReadonlySet<string>;
  labels?: ReadonlyMap<ExtractedTurn, RoomLabel | null>;
  steerLabels?: ReadonlyMap<ExtractedTurn, Map<string, RoomLabel | null>>;
}): string {
  const { room, recipientThreadId, quote, cutoff, until } = args;
  const included = (arrivedAt: number): boolean =>
    (cutoff.hasPrevious ? arrivedAt > cutoff.at : arrivedAt >= cutoff.at) &&
    (until === undefined || arrivedAt <= until);
  const quoted = quote === null ? null : `${quote.threadId}:${quote.messageSeq}`;
  interface ContextLine {
    arrivedAt: number;
    threadId: string;
    messageSeq: number;
    line: string;
  }
  const lines: ContextLine[] = [];
  const seen = new Set<string>();
  const addLine = (
    arrivedAt: number,
    threadId: string,
    messageSeq: number,
    line: string,
  ): void => {
    const ref = `${threadId}:${messageSeq}`;
    if (ref === quoted || seen.has(ref)) return;
    seen.add(ref);
    lines.push({ arrivedAt, threadId, messageSeq, line });
  };
  for (const turn of args.turns) {
    if (turn.threadId === recipientThreadId) continue;
    for (const message of turn.userMessages) {
      if (
        message.initiator !== "user" ||
        message.automation ||
        !included(message.arrivedAt)
      ) {
        continue;
      }
      const label =
        message.messageId === turn.promptMessageId
          ? args.labels?.get(turn)
          : args.steerLabels?.get(turn)?.get(message.messageId);
      if (label?.groupId && args.suppressGroups?.has(label.groupId)) continue;
      const working = turn.state === "working" ? " (still working)" : "";
      addLine(
        message.arrivedAt,
        turn.threadId,
        message.messageSeq,
        `- User to @thread:${turn.threadId}#msg=${message.messageSeq}${working}: ${cutContextText(message.text)}`,
      );
    }
    if (turn.finalReply && included(turn.finalReply.arrivedAt)) {
      addLine(
        turn.finalReply.arrivedAt,
        turn.threadId,
        turn.finalReply.messageSeq,
        `- @thread:${turn.threadId}#msg=${turn.finalReply.messageSeq}: ${cutContextText(turn.finalReply.text)}`,
      );
    }
  }
  lines.sort(
    (left, right) =>
      left.arrivedAt - right.arrivedAt ||
      left.threadId.localeCompare(right.threadId) ||
      left.messageSeq - right.messageSeq,
  );

  const threadLines = args.threads
    .filter((thread) => !thread.archived)
    .map(
      (thread) =>
        `- @thread:${thread.id} ${thread.title}${thread.id === recipientThreadId ? " (this thread)" : ""}`,
    );
  const parts: string[] = [
    `Sent from the room "${room.name}" (${room.id}). Threads in it:\n${threadLines.join("\n")}`,
  ];
  if (args.alsoSentTo?.length) {
    parts.push(`Also sent to ${args.alsoSentTo.map((id) => `@thread:${id}`).join(", ")}`);
  }
  if (quote) {
    const ref = `The user quoted @thread:${quote.threadId}#msg=${quote.messageSeq}`;
    const text = cutContextText(quote.text);
    parts.push(text.length > 0 ? `${ref}: ${text}` : ref);
  }
  if (lines.length > 0) {
    const older = Math.max(0, lines.length - CONTEXT_MESSAGE_LIMIT);
    const body = [
      ...(older > 0 ? [`- ${older} earlier messages`] : []),
      ...lines.slice(-CONTEXT_MESSAGE_LIMIT).map((line) => line.line),
    ];
    parts.push(`New in the room since this thread's last turn:\n${body.join("\n")}`);
  }
  return parts.join("\n\n");
}
