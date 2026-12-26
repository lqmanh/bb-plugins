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
  type ThreadInfo,
} from "./threads.ts";
import { fetchContextTimeline, membershipByThread } from "./timeline/load.ts";
import { labelTurns } from "./timeline/labels.ts";
import { classifyPromptRow } from "./timeline/senders.ts";
import { filterTurnsToRoom } from "./timeline/turns.ts";

type SendResult = SendMessageOutput[number];

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

async function withSlashCommand(
  bb: BbPluginApi,
  input: SendMessageInput["input"],
  info: ThreadInfo,
): Promise<{ input: SendMessageInput["input"]; command: boolean }> {
  const index = input.findIndex(
    (entry) => entry.type === "text" && typeof entry.text === "string",
  );
  const part = index === -1 ? undefined : input[index];
  const name = part?.text?.match(/^\/(\S+)(?:\s|$)/)?.[1];
  if (!part || !name) return { input, command: false };
  try {
    const { commands } = await bb.sdk.projects.commands(
      info.environmentId !== null
        ? {
            projectId: info.projectId,
            provider: info.providerId,
            environmentId: info.environmentId,
          }
        : { projectId: info.projectId, provider: info.providerId },
    );
    const found = commands.find((command) => command.name === name);
    if (!found) return { input, command: false };
    const command = found.source === "command";
    const mentions = Array.isArray(part.mentions) ? part.mentions : [];
    if (mentions.some((mention) => mention?.start === 0)) return { input, command };
    const next = [...input];
    next[index] = {
      ...part,
      mentions: [
        ...mentions,
        {
          start: 0,
          end: name.length + 1,
          resource: {
            kind: "command",
            trigger: "/",
            name,
            source: found.source,
            origin: found.origin,
            label: name,
            argumentHint: found.argumentHint,
          },
        },
      ],
    };
    return { input: next, command };
  } catch {
    return { input, command: false };
  }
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
  const { messageLabels } = labelTurns(ctx, roomTurns);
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
        messageLabels,
      }),
    );
  }
  const visibleText = visiblePromptText(input.input);
  const sendStartedAt = now();
  await Promise.all(
    validIds.map(async (threadId) => {
      ctx.suppressRead(threadId);
      try {
        const resolved = await withSlashCommand(bb, input.input, threads.get(threadId)!);
        const sendInput = resolved.command
          ? resolved.input
          : [
              ...resolved.input,
              { type: "text", text: contexts.get(threadId)!, visibility: "agent-only" },
            ];
        const result = await bb.sdk.threads.send({
          threadId,
          input: sendInput as unknown as Parameters<
            BbPluginApi["sdk"]["threads"]["send"]
          >[0]["input"],
          mode: input.mode,
          ...(input.sendAt !== undefined ? { sendAt: input.sendAt } : {}),
          ...(input.pluginSubmission !== undefined
            ? { pluginSubmission: input.pluginSubmission }
            : {}),
        });
        const at = now();
        const output: SendResult =
          result.delivery === "queued"
            ? { threadId, delivery: "queued", queuedMessageId: result.queuedMessage.id }
            : { threadId, delivery: "sent", messageSequence: result.messageSequence };
        resultsById.set(threadId, output);
        const skip =
          resolved.command &&
          output.delivery === "sent" &&
          output.messageSequence === null;
        if (!skip) {
          store.insertMessageMetadata({
            roomId: room.id,
            threadId,
            groupId,
            messageSeq: output.delivery === "sent" ? output.messageSequence : null,
            queuedMessageId: output.delivery === "queued" ? output.queuedMessageId : null,
            visibleText,
            quoteThreadId: input.quote?.threadId ?? null,
            quoteMessageSeq: input.quote?.messageSeq ?? null,
            quoteName: input.quote?.name ?? null,
            quoteText: input.quote?.text ?? null,
            dispatchedAt: output.delivery === "sent" ? at : null,
            createdAt: sendStartedAt,
          });
        }
        if (!resolved.command) store.setContextBuiltAt(room.id, threadId, contextBuiltAt);
      } catch (error) {
        fail(threadId, errorMessage(error));
      }
    }),
  );
  refuseAllFailed();
  invalidateRooms(ctx, [room.id], true);
  return input.threadIds.map((threadId) => resultsById.get(threadId)!);
}
