import type { BbPluginApi } from "@get-bb/plugin-sdk";

import { oneLine, visiblePromptText } from "../text.ts";

type ThreadsApi = BbPluginApi["sdk"]["threads"];
type TimelineResponse = Extract<
  Awaited<ReturnType<ThreadsApi["timeline"]>>,
  { rows: ReadonlyArray<unknown> }
>;
export type TimelineRow = TimelineResponse["rows"][number];
export type QueuedMessage = Awaited<
  ReturnType<ThreadsApi["queuedMessages"]["list"]>
>[number];

export type UserRow = Extract<TimelineRow, { kind: "conversation"; role: "user" }>;
export type AssistantRow = Extract<
  TimelineRow,
  { kind: "conversation"; role: "assistant" }
>;
export type SystemRow = Extract<TimelineRow, { kind: "system" }>;
export type TurnRow = Extract<TimelineRow, { kind: "turn" }>;
type SystemNotice = NonNullable<QueuedMessage["systemNotice"]>;
type SystemMessageKind = UserRow["systemMessageKind"] | SystemNotice["kind"];
type SystemSubject =
  NonNullable<UserRow["systemMessageSubject"]> | NonNullable<SystemNotice["subject"]>;

type RawSenderKind = "user" | "thread" | "automation" | "bb";

export type RawSender =
  | { kind: "thread"; threadId: string; threadName: string | null }
  | { kind: Exclude<RawSenderKind, "thread"> };

const CHILD_UPDATE_TEXT: Record<string, string> = {
  "child-completed": "Finished",
  "child-failed": "Failed",
  "child-interrupted": "Interrupted",
  "child-needs-attention": "Needs attention",
};

export function rawSender(kind: Exclude<RawSenderKind, "thread">): RawSender {
  return { kind };
}

type BbHeaderKind = "agent" | "automation" | "system";

const BB_HEADER_PATTERN =
  /^\[bb (?:(?<agent>message from thread:(?<threadId>[^\]\r\n]*))|(?<automation>automation due:[^\]\r\n]*))\]$/;

function splitBbHeader(text: string): {
  kind: BbHeaderKind | null;
  threadId: string | null;
  rest: string;
} {
  const normalized = text.replace(/\r\n?/g, "\n");
  const newline = normalized.indexOf("\n");
  const line = (newline === -1 ? normalized : normalized.slice(0, newline)).trimEnd();
  const rest = (newline === -1 ? "" : normalized.slice(newline + 1)).replace(/^\n+/, "");
  if (line.trim() === "[bb system]") {
    return { kind: "system", threadId: null, rest };
  }
  const groups = BB_HEADER_PATTERN.exec(line)?.groups;
  if (!groups) return { kind: null, threadId: null, rest: text };
  if (groups.agent !== undefined) {
    return { kind: "agent", threadId: groups.threadId || null, rest };
  }
  return { kind: "automation", threadId: null, rest };
}

function generalBbText(text: string): string {
  const header = splitBbHeader(text);
  return oneLine(header.kind === "system" ? header.rest : text);
}

function classifySystemMessage(args: {
  kind: SystemMessageKind | null;
  subject: SystemSubject | null;
  text: string;
}): { sender: RawSender; prompt: string } {
  const { kind, subject, text } = args;
  if (kind !== null && kind in CHILD_UPDATE_TEXT && subject?.kind === "thread") {
    return {
      sender: {
        kind: "thread",
        threadId: subject.threadId,
        threadName: subject.threadName,
      },
      prompt: CHILD_UPDATE_TEXT[kind]!,
    };
  }
  return { sender: rawSender("bb"), prompt: generalBbText(text) };
}

export interface PromptClassification {
  sender: RawSender;
  prompt: string;
  automation: boolean;
}

function classifyPrompt(args: {
  text: string;
  initiator: "user" | "agent" | "system";
  senderThreadId: string | null;
  originPluginId: string | null;
  systemKind: SystemMessageKind | null;
  systemSubject: SystemSubject | null;
}): PromptClassification {
  const { text, initiator, senderThreadId, originPluginId } = args;
  if (initiator === "system") {
    const classified = classifySystemMessage({
      kind: args.systemKind,
      subject: args.systemSubject,
      text,
    });
    return { ...classified, automation: false };
  }
  const header = splitBbHeader(text);
  if (initiator === "agent") {
    const threadId = senderThreadId ?? header.threadId;
    if (threadId !== null) {
      return {
        sender: { kind: "thread", threadId, threadName: null },
        prompt: header.kind === "agent" ? header.rest : text,
        automation: false,
      };
    }
    return { sender: rawSender("bb"), prompt: oneLine(text), automation: false };
  }
  if (header.kind === "automation" || originPluginId === "automations") {
    return {
      sender: rawSender("automation"),
      prompt: header.kind === "automation" ? header.rest : text,
      automation: true,
    };
  }
  return { sender: rawSender("user"), prompt: text, automation: false };
}

export function classifyPromptRow(row: UserRow): PromptClassification {
  return classifyPrompt({
    text: row.text,
    initiator: row.initiator,
    senderThreadId: row.senderThreadId,
    originPluginId: null,
    systemKind: row.systemMessageKind,
    systemSubject: row.systemMessageSubject,
  });
}

export function classifyQueuedPrompt(entry: QueuedMessage): PromptClassification {
  if (entry.payload.kind === "retry") {
    return { sender: rawSender("bb"), prompt: "", automation: false };
  }
  const content = entry.content;
  const text = visiblePromptText(content);
  const notice = entry.systemNotice;
  return classifyPrompt({
    text,
    initiator: entry.initiator,
    senderThreadId: entry.senderThreadId,
    originPluginId: entry.originPluginId,
    systemKind: notice?.kind ?? null,
    systemSubject: notice?.subject ?? null,
  });
}

export function isPendingPromptState(
  state: QueuedMessage["state"],
): state is "queued" | "scheduled" | "waiting" {
  return state === "queued" || state === "scheduled" || state === "waiting";
}
