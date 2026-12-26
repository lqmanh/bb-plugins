import { experimental_useThreadTitleDisplayText } from "@get-bb/plugin-sdk/app";

export function ThreadName({
  title,
  tooltip = true,
}: {
  title: string;
  tooltip?: boolean;
}) {
  const text = experimental_useThreadTitleDisplayText(title);
  const chars = Array.from(text);
  const head = chars.slice(0, -8).join("");
  const tail = chars.slice(-8).join("");
  return (
    <span
      title={tooltip ? text : undefined}
      className="inline-flex min-w-0 max-w-40 align-bottom"
    >
      {head ? <span className="min-w-0 truncate whitespace-pre">{head}</span> : null}
      <span className="shrink-0 whitespace-pre">{tail}</span>
    </span>
  );
}
