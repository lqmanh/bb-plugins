export const CONTEXT_MESSAGE_LIMIT = 10;
/** Longer than other context lines, because the user picked this message. */
export const CONTEXT_QUOTE_LIMIT = 500;

interface PromptInputLike {
  type?: unknown;
  visibility?: unknown;
  text?: unknown;
}

/** The text a user sees in the composer, excluding agent-only context parts. */
export function visiblePromptText(parts: ReadonlyArray<PromptInputLike>): string {
  const text: string[] = [];
  for (const part of parts) {
    if (part.visibility === "agent-only") continue;
    if (part.type === "text" && typeof part.text === "string") {
      text.push(part.text);
    }
  }
  return text.join("");
}

export function replaceThreadReferences(
  text: string,
  nameFor: (threadId: string) => string | null,
): string {
  return text.replace(/@thread:([A-Za-z0-9_-]+)/g, (match, threadId: string) => {
    const name = nameFor(threadId);
    return name !== null && name.length > 0 ? name : match;
  });
}

export function oneLine(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

export function threadDisplayTitle(thread: {
  id: string;
  title?: string | null;
  titleFallback?: string | null;
}): string {
  if (thread.title?.trim()) return thread.title;
  if (thread.titleFallback?.trim()) return thread.titleFallback;
  return `Thread ${thread.id.slice(0, 8)}`;
}
