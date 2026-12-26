import {
  experimental_FollowUpComposer as FollowUpComposer,
  experimental_Icon as Icon,
  experimental_showErrorToast,
  useRpc,
  type FollowUpRequest,
} from "@get-bb/plugin-sdk/app";

import type { RoomQuote, RoomThread } from "../../shared/rooms.ts";
import { roomsRpcContract } from "../../shared/rooms.ts";
import { IconTooltip } from "../components/icon-tooltip.tsx";
import { QuoteLine } from "../components/quote-line.tsx";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { Recipients } from "./recipients.tsx";

// bb always opens a plugin composer's @ menu downwards, off the bottom of the window.
// Remove this once bb opens it upwards or lets plugins choose (seen in bb 0.52).
const menuAbove =
  "[&_[data-promptbox-typeahead-menu]]:top-auto! [&_[data-promptbox-typeahead-menu]]:bottom-full! [&_[data-promptbox-typeahead-menu]]:mt-0! [&_[data-promptbox-typeahead-menu]]:mb-2!";

export function RoomComposer(props: {
  roomId: string;
  sendable: readonly RoomThread[];
  recipients: readonly string[];
  onRecipientsChange: (threadIds: string[]) => void;
  quote: RoomQuote | null;
  onQuoteChange: (quote: RoomQuote | null) => void;
  scrollToBottom: () => void;
}) {
  const {
    roomId,
    sendable,
    recipients,
    onRecipientsChange,
    quote,
    onQuoteChange,
    scrollToBottom,
  } = props;
  const rpc = useRpc<typeof roomsRpcContract>();
  const byId = new Map(sendable.map((t) => [t.threadId, t]));
  const selected = recipients.flatMap((id) => byId.get(id) ?? []);
  const single = selected.length === 1 ? selected[0]! : null;
  const shared = (key: "projectId" | "providerId" | "environmentId") => {
    const first = selected[0]?.[key] ?? null;
    return selected.length > 0 && selected.every((t) => t[key] === first) ? first : null;
  };
  const allSelected =
    sendable.length >= 2 && sendable.every((t) => recipients.includes(t.threadId));
  const placeholder = allSelected
    ? "Message everyone"
    : single
      ? `Message ${single.title}`
      : selected.length === 2
        ? `Message ${selected[0]!.title} and ${selected[1]!.title}`
        : `Message ${recipients.length} threads`;
  const steerable = single?.working ?? false;
  const submitLabel = single
    ? steerable
      ? "Queue"
      : "Send"
    : `Send to ${recipients.length} threads`;

  const onSubmit = async (request: FollowUpRequest) => {
    try {
      const results = await rpc.call("sendMessage", {
        roomId,
        threadIds: [...recipients],
        input: request.input,
        mode: request.mode,
        quote: quote ?? null,
        ...(request.sendAt !== undefined ? { sendAt: request.sendAt } : {}),
        ...(request.pluginSubmission !== undefined
          ? { pluginSubmission: request.pluginSubmission }
          : {}),
      });
      onQuoteChange(null);
      scrollToBottom();
      const failed = results.flatMap((r) => (r.delivery === "failed" ? [r] : []));
      if (failed.length > 0) {
        const first = failed[0]!;
        const names = failed
          .map((r) => byId.get(r.threadId)?.title ?? r.threadId)
          .join(", ");
        experimental_showErrorToast({
          error: new Error(first.error),
          fallbackMessage: `Couldn't send to ${names}`,
        });
      }
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: "Couldn't send" });
      throw error;
    }
  };

  return (
    <div className={cn("@container", menuAbove)}>
      <FollowUpComposer
        threadIds={recipients}
        projectId={shared("projectId")}
        providerId={shared("providerId")}
        environmentId={shared("environmentId")}
        draftKey={`room:${roomId}`}
        placeholder={placeholder}
        submitLabel={submitLabel}
        steerable={steerable}
        autoFocus
        destination={
          quote ? (
            <div className="flex min-w-0 items-center gap-2 px-4 pt-2">
              <QuoteLine quote={quote} className="flex-1" />
              <IconTooltip label="Remove quote">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remove quote"
                  className="h-6 w-6 shrink-0 text-subtle-foreground"
                  onClick={() => onQuoteChange(null)}
                >
                  <Icon name="X" aria-hidden className="size-4" />
                </Button>
              </IconTooltip>
            </div>
          ) : undefined
        }
        executionControls={
          <Recipients
            sendable={sendable}
            recipients={recipients}
            onChange={onRecipientsChange}
          />
        }
        onSubmit={onSubmit}
      />
    </div>
  );
}
