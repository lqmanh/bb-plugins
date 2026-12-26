import type { ComponentProps } from "react";

import { FOCUS_RING_CLASS } from "../lib/classes";
import { cn } from "../lib/utils";
import { CONTROL_HOVER_TRANSITION } from "./ui/motion";

/** A button, or plain content when there is nothing to open. */
export function ThreadLink({
  onClick,
  className,
  children,
  ...props
}: ComponentProps<"button">) {
  if (!onClick) {
    return (
      <span className={className} {...props}>
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "min-w-0 cursor-pointer text-left hover:text-foreground",
        CONTROL_HOVER_TRANSITION,
        FOCUS_RING_CLASS,
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
