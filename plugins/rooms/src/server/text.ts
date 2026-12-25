const CONTEXT_TEXT_LIMIT = 100;
export const CONTEXT_MESSAGE_LIMIT = 10;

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

/** Flatten Markdown and whitespace into one readable line. */
function flattenMarkdown(input: string): string {
  let text = input.replace(/\r\n?/g, "\n");
  text = text.replace(/```[^\n]*\n?/g, " ");
  text = text.replace(/~~~[^\n]*\n?/g, " ");
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+)/gm, "");
  text = text.replace(/^[ \t]*[-*_]{3,}[ \t]*$/gm, " ");
  text = text.replace(/~~([^~]+)~~/g, "$1");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/(?<!\w)\*([^*\n]+)\*(?!\w)/g, "$1");
  text = text.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "$1");
  return text.replace(/\s+/g, " ").trim();
}

export function oneLine(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/** The context text cut, matching the mockup's `cut(s, 100)` behavior. */
export function cutContextText(input: string): string {
  const flat = flattenMarkdown(input);
  const characters = Array.from(flat);
  if (characters.length <= CONTEXT_TEXT_LIMIT) return flat;
  return `${characters.slice(0, CONTEXT_TEXT_LIMIT).join("").trimEnd()}…`;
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
