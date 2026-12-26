const CONTEXT_TEXT_LIMIT = 100;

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

/** One readable line of the text, cut to the limit. */
export function cutContextText(input: string, limit = CONTEXT_TEXT_LIMIT): string {
  const flat = flattenMarkdown(input);
  const characters = Array.from(flat);
  if (characters.length <= limit) return flat;
  return `${characters.slice(0, limit).join("").trimEnd()}…`;
}
