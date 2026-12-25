import { randomBytes } from "node:crypto";

import type { BbPluginApi } from "@get-bb/plugin-sdk";

import type { SendMessageInput, SendMessageOutput } from "../shared/rooms.ts";
import { buildRoomContext } from "./context.ts";
import { visiblePromptText } from "./text.ts";
import {
  invalidateRooms,
  loadThreadsAndPurge,
  refusal,
  requireRoom,
  type ServerContext,
} from "./threads.ts";
import { fetchContextTimeline, membershipByThread } from "./timeline/load.ts";
import { labelTurns } from "./timeline/labels.ts";
import { classifyPromptRow } from "./timeline/senders.ts";
import { filterTurnsToRoom } from "./timeline/turns.ts";

type SendResult = SendMessageOutput[number];

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

export async function sendMessage(
  ctx: ServerContext,
  input: SendMessageInput,
): Promise<SendMessageOutput> {
  const { bb, store, now } = ctx;
  if (new Set(input.threadIds).size !== input.threadIds.length) {
    refusal("invalid", "Thread IDs must be unique");
  }
  let room = requireRoom(ctx, input.roomId);
  const memberIds = [
    ...new Set([
      ...store.listMembers(room.id).map((member) => member.threadId),
      ...input.threadIds,
    ]),
  ];
  const { threads, purgedRooms } = await loadThreadsAndPurge(ctx, memberIds);
  if (purgedRooms.has(room.id)) room = requireRoom(ctx, room.id);

  const resultsById = new Map<string, SendResult>();
  const fail = (threadId: string, error: string) => {
    resultsById.set(threadId, { threadId, delivery: "failed", error });
  };
  const validIds: string[] = [];
  for (const threadId of input.threadIds) {
    const info = threads.get(threadId);
    if (!info) fail(threadId, `Thread ${threadId} was deleted or is no longer available`);
    else if (!store.getActiveMember(room.id, threadId)) {
      fail(threadId, `Thread "${info.title}" is not in room ${room.id}`);
    } else if (info.archived) {
      fail(threadId, `Thread "${info.title}" is archived. Unarchive it before sending.`);
    } else validIds.push(threadId);
  }

  let quote: { threadId: string; messageSeq: number; text: string } | null = null;
  if (input.quote) {
    try {
      const message = await bb.sdk.threads.message({
        threadId: input.quote.threadId,
        seq: input.quote.messageSeq,
      });
      const quotedMessage = message.message;
      const text =
        quotedMessage.kind === "conversation" && quotedMessage.role === "user"
          ? classifyPromptRow(quotedMessage).prompt
          : quotedMessage.text;
      quote = {
        threadId: input.quote.threadId,
        messageSeq: input.quote.messageSeq,
        text,
      };
    } catch {
      refusal(
        "not_found",
        `Quoted message @thread:${input.quote.threadId}#msg=${input.quote.messageSeq} was not found`,
      );
    }
  }

  const refuseAllFailed = () => {
    const results = input.threadIds.map((threadId) => resultsById.get(threadId));
    if (!results.every((result) => result?.delivery === "failed")) return;
    const errors = results.map((result) =>
      result?.delivery === "failed" ? result.error : "Send failed",
    );
    refusal("invalid", errors.join("; "));
  };
  refuseAllFailed();

  const groupId = validIds.length > 1 ? `grp_${randomBytes(4).toString("hex")}` : null;
  const cutoffs = new Map<string, { hasPrevious: boolean; at: number }>();
  for (const threadId of validIds) {
    const previousBuiltAt = store.getContextBuiltAt(room.id, threadId);
    cutoffs.set(threadId, {
      hasPrevious: previousBuiltAt !== null,
      at: previousBuiltAt ?? room.createdAt,
    });
  }
  const oldestCutoff = Math.min(...[...cutoffs.values()].map((cutoff) => cutoff.at));
  const membership = membershipByThread(ctx, room.id);
  const activeMembers = store.listActiveMembers(room.id);
  const recipientIds = new Set(validIds);
  const contextReads = [...threads.values()].filter(
    (info) =>
      membership.has(info.id) && (validIds.length > 1 || !recipientIds.has(info.id)),
  );
  const contextBuiltAt = now();
  const extractedLists = await Promise.all(
    contextReads.map((info) => fetchContextTimeline(ctx, info, oldestCutoff)),
  );
  const roomTurns = filterTurnsToRoom(extractedLists.flat(), membership);
  const contextThreads = activeMembers.flatMap((member) => {
    const info = threads.get(member.threadId);
    return info ? [info] : [];
  });
  const { labels, steerLabels } = labelTurns(ctx, roomTurns);
  const contexts = new Map<string, string>();
  for (const threadId of validIds) {
    const suppressGroups = new Set<string>();
    for (const row of store.messageRowsForThread(threadId)) {
      if (row.groupId) suppressGroups.add(row.groupId);
    }
    contexts.set(
      threadId,
      buildRoomContext({
        room: { id: room.id, name: room.name },
        recipientThreadId: threadId,
        threads: contextThreads,
        turns: roomTurns,
        quote,
        cutoff: cutoffs.get(threadId)!,
        until: contextBuiltAt,
        alsoSentTo: groupId === null ? [] : validIds.filter((id) => id !== threadId),
        suppressGroups,
        labels,
        steerLabels,
      }),
    );
  }
  const visibleText = visiblePromptText(input.input);
  const contextInput = (context: string) =>
    [
      ...input.input,
      { type: "text" as const, text: context, visibility: "agent-only" as const },
    ] as unknown as Parameters<BbPluginApi["sdk"]["threads"]["send"]>[0]["input"];
  const sendStartedAt = now();
  await Promise.all(
    validIds.map(async (threadId) => {
      ctx.suppressRead(threadId);
      try {
        const result = await bb.sdk.threads.send({
          threadId,
          input: contextInput(contexts.get(threadId)!),
          mode: input.mode,
          ...(input.sendAt !== undefined ? { sendAt: input.sendAt } : {}),
        });
        const at = now();
        const output: SendResult =
          result.delivery === "queued"
            ? { threadId, delivery: "queued", queuedMessageId: result.queuedMessage.id }
            : { threadId, delivery: "sent", messageSequence: result.messageSequence };
        resultsById.set(threadId, output);
        store.insertMessageMetadata({
          roomId: room.id,
          threadId,
          groupId,
          messageSeq: output.delivery === "sent" ? output.messageSequence : null,
          queuedMessageId: output.delivery === "queued" ? output.queuedMessageId : null,
          visibleText,
          quoteThreadId: quote?.threadId ?? null,
          quoteMessageSeq: quote?.messageSeq ?? null,
          dispatchedAt: output.delivery === "sent" ? at : null,
          createdAt: sendStartedAt,
        });
        store.setContextBuiltAt(room.id, threadId, contextBuiltAt);
      } catch (error) {
        fail(threadId, errorMessage(error));
      }
    }),
  );
  refuseAllFailed();
  const reached = validIds.filter((id) => resultsById.get(id)?.delivery !== "failed");
  store.setLastRecipients(room.id, reached);
  invalidateRooms(ctx, [room.id], true);
  return input.threadIds.map((threadId) => resultsById.get(threadId)!);
}
