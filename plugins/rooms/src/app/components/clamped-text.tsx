import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";

import { cn } from "../lib/utils";
import { Button } from "./ui/button";

const fade = "[mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]";
// Same as max-h-48. Needed as a number to measure text that is already open.
const maxHeight = 192;

export function ClampedText({
  children,
  defaultExpanded = false,
}: {
  children: ReactNode;
  defaultExpanded?: boolean;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  const expanded = choice ?? defaultExpanded;

  useLayoutEffect(() => {
    const content = wrapperRef.current?.firstElementChild;
    if (!content) return;
    const measure = () => setOverflowing(content.scrollHeight > maxHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const toggle = () => {
    const wrapper = wrapperRef.current!;
    const top = wrapper.getBoundingClientRect().top;
    flushSync(() => setChoice(!expanded));
    // The room is anchored to its bottom, so text would otherwise grow upwards.
    wrapper.closest("[data-room-scroll]")!.scrollTop +=
      wrapper.getBoundingClientRect().top - top;
  };

  return (
    <>
      <div
        ref={wrapperRef}
        className={cn(!expanded && ["max-h-48 overflow-clip", overflowing && fade])}
      >
        {/* Wide tables and charts size themselves to the nearest container. */}
        <div className="@container">{children}</div>
      </div>
      {overflowing ? (
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          className="-ml-2 mt-1 h-6 gap-1 px-2 text-subtle-foreground"
          onClick={toggle}
        >
          {expanded ? "Show less" : "Show more"}
          <Icon
            name="ChevronDown"
            aria-hidden
            className={cn("size-3.5", expanded && "rotate-180")}
          />
        </Button>
      ) : null}
    </>
  );
}
