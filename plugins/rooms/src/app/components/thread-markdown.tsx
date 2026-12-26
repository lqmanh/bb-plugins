import { useMemo, type MouseEvent } from "react";
import {
  experimental_useEnvironment as useEnvironment,
  Markdown,
  useBbNavigate,
  type MarkdownProps,
} from "@get-bb/plugin-sdk/app";

import type { RoomThread } from "../../shared/rooms.ts";

/** A thread's message, with file links that open as they do in the thread. */
export function ThreadMarkdown({
  thread,
  ...props
}: MarkdownProps & { thread: RoomThread | undefined }) {
  const navigate = useBbNavigate();
  const threadId = thread?.threadId;
  const environmentId = thread?.environmentId ?? "";
  const { environment } = useEnvironment(environmentId);
  const rootPath = environment?.path;
  const document = useMemo(() => {
    if (!threadId || !rootPath) return undefined;
    // bb wants a file. Only its folder matters, for relative links.
    const target = { kind: "workspace" as const, environmentId, path: "message.md" };
    return { threadId, rootPath, target };
  }, [threadId, environmentId, rootPath]);

  // bb opens files in the thread's folder. Outside a thread it leaves other files,
  // such as thread storage, to the browser, which can't open them.
  const openOtherFile = (event: MouseEvent) => {
    const link = (event.target as Element).closest("a");
    if (event.defaultPrevented || !environment || link?.protocol !== "file:") return;
    const path = decodeURIComponent(link.pathname);
    // bb writes lines as #L12 or #L12-L20.
    const lines = link.hash.match(/\d+/g)?.map(Number);
    const opened = navigate.experimental_openFilePreview({
      target: { kind: "host", hostId: environment.hostId, path },
      location: lines
        ? { kind: "range", startLine: lines[0]!, endLine: lines.at(-1)! }
        : null,
    });
    if (opened) event.preventDefault();
  };

  return (
    <div onClick={openOtherFile}>
      <Markdown {...props} experimental_document={document} />
    </div>
  );
}
