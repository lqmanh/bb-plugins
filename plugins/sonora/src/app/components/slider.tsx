import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { FOCUS_RING_CLASS_NAME } from "../lib/constants.ts";

/** The only per-surface colors; the shared rules apply the opacities. */
const SLIDER_TONES = {
  banner: { track: "var(--border)", fill: "var(--card-foreground)" },
  card: { track: "var(--border)", fill: "var(--popover-foreground)" },
  sidebar: { track: "var(--sidebar-border)", fill: "var(--sidebar-foreground)" },
} as const;

export type SliderTone = keyof typeof SLIDER_TONES;

export function sliderToneStyle(tone: SliderTone): CSSProperties {
  return {
    "--sonora-slider-track-color": SLIDER_TONES[tone].track,
    "--sonora-slider-color": SLIDER_TONES[tone].fill,
  } as CSSProperties;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export type SliderChangeSource = "keyboard" | "pointer";

export interface SliderProps {
  value: number;
  max: number;
  /** How far one arrow key moves. */
  step: number;
  onChange(value: number, source: SliderChangeSource): void;
  /** Receives the drag or keyboard preview, or null when it ends. */
  onPreview?(value: number | null): void;
  formatLabel(value: number): string;
  ariaLabel: string;
  className?: string;
  /** Which surface's border and foreground pair the slider draws from. */
  tone?: SliderTone;
  restThickness?: number;
  activeThickness?: number;
  /** The hit band across the track; defaults to activeThickness + 16. */
  crossAxis?: number;
  /** Horizontal only: center the line in the hit area, or pin it to the bottom. */
  align?: "center" | "end";
  orientation?: "horizontal" | "vertical";
}

/**
 * A clickable, draggable slider shared by seeking and volume. A click jumps,
 * a drag previews and commits once, and keyboard steps commit immediately for
 * the caller to debounce.
 */
export function Slider({
  value,
  max,
  step,
  onChange,
  onPreview,
  formatLabel,
  ariaLabel,
  className,
  tone = "banner",
  restThickness = 2,
  activeThickness = 4,
  crossAxis,
  align = "center",
  orientation = "horizontal",
}: SliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragValueRef = useRef<number | null>(null);
  const pointerOverRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [preview, setPreview] = useState<number | null>(null);

  const end = Math.round(max);
  const vertical = orientation === "vertical";
  const displayed = preview ?? value;
  const ratio = max > 0 ? clamp(displayed / max, 0, 1) : 0;
  const active = dragging || focused || hoverRatio !== null;
  const thickness = active ? activeThickness : restThickness;
  const crossAxisSize = crossAxis ?? activeThickness + 16;
  const placementClassName = vertical
    ? "h-full items-center justify-center"
    : align === "end"
      ? "items-end"
      : "items-center";
  // Changes the slider makes on its own glide; dragging and the keyboard preview track instantly.
  const ease = !dragging && preview === null;
  const labelRatio = dragging ? ratio : hoverRatio;
  const labelText =
    labelRatio === null ? null : formatLabel(dragging ? displayed : labelRatio * max);
  const easeClass = ease ? "sonora-slider-ease" : "";

  function ratioAt(clientX: number, clientY: number): number {
    const rect = trackRef.current?.getBoundingClientRect();
    if (rect === undefined) return 0;
    if (vertical) {
      if (rect.height <= 0) return 0;
      return clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    }
    if (rect.width <= 0) return 0;
    return clamp((clientX - rect.left) / rect.width, 0, 1);
  }

  function valueAt(clientX: number, clientY: number): number {
    return clamp(Math.round(ratioAt(clientX, clientY) * max), 0, end);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    // A click or drag never moves focus; only Tab does.
    event.preventDefault();
    const next = valueAt(event.clientX, event.clientY);
    dragValueRef.current = next;
    pointerOverRef.current = true;
    setDragging(true);
    setPreview(next);
    onPreview?.(next);
  }

  function handlePointerEnter() {
    pointerOverRef.current = true;
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    pointerOverRef.current = true;
    if (dragging) return;
    setHoverRatio(ratioAt(event.clientX, event.clientY));
  }

  function handlePointerLeave() {
    pointerOverRef.current = false;
    if (!dragging) setHoverRatio(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const base = Math.round(preview ?? value);
    let target: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        target = clamp(base - step, 0, end);
        break;
      case "ArrowRight":
      case "ArrowUp":
        target = clamp(base + step, 0, end);
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = end;
        break;
      default:
        return;
    }

    event.preventDefault();
    setPreview(target);
    onPreview?.(target);
    onChange(target, "keyboard");
  }

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (event: PointerEvent) => {
      const next = valueAt(event.clientX, event.clientY);
      dragValueRef.current = next;
      setPreview(next);
      onPreview?.(next);
    };
    const endDrag = (commit: boolean, event: PointerEvent) => {
      const next = dragValueRef.current;
      dragValueRef.current = null;
      setDragging(false);
      setPreview(null);
      setHoverRatio(
        pointerOverRef.current ? ratioAt(event.clientX, event.clientY) : null,
      );
      onPreview?.(null);
      if (commit && next !== null) onChange(next, "pointer");
    };
    const handleUp = (event: PointerEvent) => endDrag(true, event);
    const handleCancel = (event: PointerEvent) => endDrag(false, event);

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleCancel);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleCancel);
    };
    // valueAt and onPreview are recreated with the surface that owns them.
  }, [dragging, max, onChange, onPreview]);

  useEffect(() => {
    if (preview !== null && value === preview) setPreview(null);
  }, [preview, value]);

  if (max <= 0) return null;

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-orientation={orientation}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.floor(displayed)}
      aria-valuetext={formatLabel(displayed)}
      style={{
        width: vertical ? crossAxisSize : undefined,
        height: vertical ? undefined : crossAxisSize,
        ...sliderToneStyle(tone),
      }}
      className={`flex cursor-pointer touch-none select-none ${FOCUS_RING_CLASS_NAME} ${placementClassName} ${className ?? ""}`}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={handlePointerDown}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onKeyDown={handleKeyDown}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <div
        ref={trackRef}
        style={vertical ? { width: thickness } : { height: thickness }}
        className={`sonora-slider-track relative rounded-full ${
          vertical ? "h-full" : "w-full"
        }`}
      >
        <div
          className={`sonora-slider-fill absolute rounded-full ${easeClass} ${
            vertical ? "inset-x-0 bottom-0" : "inset-y-0 left-0"
          }`}
          style={vertical ? { height: `${ratio * 100}%` } : { width: `${ratio * 100}%` }}
        />
        {active ? (
          <span
            className={`sonora-slider-knob pointer-events-none absolute size-2.5 -translate-x-1/2 rounded-full shadow-xs ${easeClass} ${
              vertical ? "left-1/2 translate-y-1/2" : "top-1/2 -translate-y-1/2"
            }`}
            style={vertical ? { bottom: `${ratio * 100}%` } : { left: `${ratio * 100}%` }}
          />
        ) : null}
        {labelRatio === null ? null : (
          <span
            className={`pointer-events-none absolute whitespace-nowrap rounded-sm bg-popover px-1.5 py-0.5 text-2xs text-popover-foreground shadow-xs ${
              vertical ? "left-full ml-1" : "bottom-full mb-1"
            }`}
            style={
              vertical
                ? { bottom: `${labelRatio * 100}%`, transform: "translateY(50%)" }
                : { left: `${labelRatio * 100}%`, transform: "translateX(-50%)" }
            }
          >
            {labelText}
          </span>
        )}
      </div>
    </div>
  );
}
