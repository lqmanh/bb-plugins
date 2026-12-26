import type { RoomQuote } from "../../shared/rooms.ts";
import { cn } from "../lib/utils";
import { ThreadLink } from "./thread-link.tsx";

export function QuoteLine({
  quote,
  onOpen,
  className,
}: {
  quote: Pick<RoomQuote, "name" | "text">;
  onOpen?: () => void;
  className?: string;
}) {
  const label =
    quote.name && quote.text ? `${quote.name}: ${quote.text}` : quote.name || quote.text;
  return (
    <ThreadLink
      onClick={onOpen}
      title={label}
      className={cn(
        "block w-full max-w-full min-w-0 truncate border-l-2 border-border pl-2 text-left text-xs text-subtle-foreground",
        className,
      )}
    >
      {label}
    </ThreadLink>
  );
}
