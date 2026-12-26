import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const LIST_ROOMS_RPC_TAG = "rooms:list";

export function roomRpcTag(roomId: string): string {
  return `rooms:room:${roomId}`;
}

const roomThreadSchema = z.strictObject({
  threadId: z.string(),
  title: z.string(),
  projectId: z.string(),
  providerId: z.string(),
  environmentId: z.string().nullable(),
  archived: z.boolean(),
  working: z.boolean(),
  needsYou: z.boolean(),
});
export type RoomThread = z.infer<typeof roomThreadSchema>;

const roomSummarySchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  open: z.boolean(),
  threads: z.array(roomThreadSchema),
  unread: z.boolean(),
  working: z.boolean(),
  needsYou: z.boolean(),
});
export type RoomSummary = z.infer<typeof roomSummarySchema>;

const roomQuoteSchema = z.strictObject({
  threadId: z.string().min(1),
  messageSeq: z.number().int().nonnegative(),
  name: z.string(),
  text: z.string(),
});
export type RoomQuote = z.infer<typeof roomQuoteSchema>;

const roomLabelSchema = z.strictObject({
  roomId: z.string(),
  roomName: z.string(),
  groupId: z.string().nullable(),
  quote: roomQuoteSchema.nullable(),
});
export type RoomLabel = z.infer<typeof roomLabelSchema>;

const finalReplySchema = z.strictObject({
  text: z.string(),
  messageId: z.string(),
  messageSeq: z.number().int().nonnegative(),
});

const threadSenderSchema = z.strictObject({
  kind: z.literal("thread"),
  threadId: z.string(),
  title: z.string(),
  providerId: z.string().nullable(),
  canOpen: z.boolean(),
});

const turnSenderSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("user") }),
  threadSenderSchema,
  z.strictObject({ kind: z.literal("automation") }),
  z.strictObject({ kind: z.literal("bb") }),
]);
export type TurnSender = z.infer<typeof turnSenderSchema>;

const turnSteerSchema = z.strictObject({
  prompt: z.string(),
  sentAt: z.number(),
  messageId: z.string(),
  messageSeq: z.number().int().nonnegative(),
  sender: turnSenderSchema,
  label: roomLabelSchema.nullable(),
});

const roomTurnSchema = z.strictObject({
  threadId: z.string(),
  turnId: z.string(),
  continues: z.string().nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  state: z.enum(["working", "done", "failed"]),
  error: z.string().nullable(),
  unread: z.boolean(),
  sender: turnSenderSchema,
  prompt: z.string(),
  promptMessageId: z.string().nullable(),
  promptMessageSeq: z.number().int().nonnegative().nullable(),
  steers: z.array(turnSteerSchema),
  finalReply: finalReplySchema.nullable(),
  label: roomLabelSchema.nullable(),
});
export type RoomTurn = z.infer<typeof roomTurnSchema>;

const pendingPromptSchema = z.strictObject({
  queuedMessageId: z.string(),
  threadId: z.string(),
  sender: turnSenderSchema,
  prompt: z.string(),
  state: z.enum(["queued", "scheduled", "waiting"]),
  sendAt: z.number().nullable(),
  createdAt: z.number(),
  retry: z.boolean(),
  label: roomLabelSchema.nullable(),
});
export type PendingPrompt = z.infer<typeof pendingPromptSchema>;

const listRoomsOutputSchema = z.strictObject({
  rooms: z.array(roomSummarySchema),
});

const roomIdInputSchema = z.strictObject({ roomId: z.string().min(1) });

const createRoomInputSchema = z.strictObject({
  name: z.string().trim().min(1),
  threadIds: z.array(z.string().min(1)).min(1),
});

const updateRoomInputSchema = z
  .strictObject({
    roomId: z.string().min(1),
    name: z.string().trim().min(1).optional(),
    closed: z.boolean().optional(),
  })
  .refine((input) => input.name !== undefined || input.closed !== undefined, {
    message: "Provide name or closed",
  });

const timelineInputSchema = z.strictObject({
  roomId: z.string().min(1),
  cursor: z.string().min(1).optional(),
});

const timelineOutputSchema = z.strictObject({
  room: roomSummarySchema,
  removedThreads: z.array(roomThreadSchema),
  turns: z.array(roomTurnSchema),
  pending: z.array(pendingPromptSchema),
  nextCursor: z.string().nullable(),
  completeSince: z.number().nullable(),
});

/**
 * Composer input is forwarded to core; keep unknown fields so future composer
 * features survive this plugin's boundary. bb validates the parts on send.
 */
const promptInputPartSchema = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  visibility: z.enum(["agent-only"]).optional(),
});

const sendMessageModeSchema = z.enum([
  "auto",
  "start",
  "steer",
  "steer-if-active",
  "steer-if-supported",
  "queue-if-active",
]);

const sendMessageInputSchema = z.strictObject({
  roomId: z.string().min(1),
  threadIds: z.array(z.string().min(1)).min(1),
  input: z.array(promptInputPartSchema).min(1),
  mode: sendMessageModeSchema,
  sendAt: z.number().finite().nonnegative().optional(),
  quote: roomQuoteSchema.nullable().optional(),
  pluginSubmission: z
    .strictObject({
      pluginId: z.string(),
      data: z.json(),
    })
    .optional(),
});
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

const sendMessageResultSchema = z.discriminatedUnion("delivery", [
  z.strictObject({
    threadId: z.string(),
    delivery: z.literal("sent"),
    messageSequence: z.number().int().nonnegative().nullable(),
  }),
  z.strictObject({
    threadId: z.string(),
    delivery: z.literal("queued"),
    queuedMessageId: z.string(),
  }),
  z.strictObject({
    threadId: z.string(),
    delivery: z.literal("failed"),
    error: z.string(),
  }),
]);
const sendMessageOutputSchema = z.array(sendMessageResultSchema);
export type SendMessageOutput = z.infer<typeof sendMessageOutputSchema>;

const markReadInputSchema = z.strictObject({
  roomId: z.string().min(1),
  threadId: z.string().min(1),
  readAt: z.number().finite().nonnegative(),
});

const threadInRoomInputSchema = z.strictObject({
  roomId: z.string().min(1),
  threadId: z.string().min(1),
});

export const roomsRpcContract = defineRpcContract({
  listRooms: {
    input: z.null(),
    output: listRoomsOutputSchema,
    tags: () => [LIST_ROOMS_RPC_TAG],
  },
  createRoom: {
    input: createRoomInputSchema,
    output: roomSummarySchema,
  },
  updateRoom: {
    input: updateRoomInputSchema,
    output: z.null(),
  },
  deleteRoom: {
    input: roomIdInputSchema,
    output: z.null(),
  },
  addThread: {
    input: threadInRoomInputSchema,
    output: z.null(),
  },
  removeThread: {
    input: threadInRoomInputSchema,
    output: z.null(),
  },
  markRead: {
    input: markReadInputSchema,
    output: z.null(),
  },
  timeline: {
    input: timelineInputSchema,
    output: timelineOutputSchema,
    tags: (input) => [roomRpcTag(input.roomId)],
  },
  sendMessage: {
    input: sendMessageInputSchema,
    output: sendMessageOutputSchema,
  },
});
