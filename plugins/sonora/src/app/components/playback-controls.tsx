import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";

import type { PlaybackControl, PlaybackState } from "../../shared/now-playing.ts";
import { SONORA_ICONS } from "../lib/constants.ts";
import { IconButton } from "./icon-button.tsx";

function playbackAction(
  pausing: boolean,
  live: boolean,
  position: number,
): { label: string; icon: string; input: PlaybackControl } {
  if (!pausing) return { label: "Play", icon: "Play", input: { action: "play" } };
  return live
    ? { label: "Stop", icon: SONORA_ICONS.stop, input: { action: "stop" } }
    : { label: "Pause", icon: "Pause", input: { action: "pause", position } };
}

/** Play/pause/stop, previous, and next, driven by the shared control hook. */
export function PlaybackControls({
  state,
  position,
  live = false,
  control,
  className,
}: {
  state: PlaybackState | null;
  /** The displayed position in seconds; pause freezes here optimistically. */
  position: number;
  /** A radio station, which stops instead of pausing. */
  live?: boolean;
  control: (input: PlaybackControl) => void;
  className?: string;
}) {
  // A loading track is on its way to playing, so it offers pause or stop.
  const pausing = state === "playing" || state === "loading";
  const { label, icon, input } = playbackAction(pausing, live, position);

  return (
    <div className={`flex items-center gap-1 ${className ?? ""}`}>
      <IconButton label="Previous track" onClick={() => control({ action: "prev" })}>
        <Icon name={SONORA_ICONS.skipBack} aria-hidden="true" className="size-4" />
      </IconButton>
      <IconButton label={label} onClick={() => control(input)}>
        <Icon name={icon} aria-hidden="true" className="size-4" />
      </IconButton>
      <IconButton label="Next track" onClick={() => control({ action: "next" })}>
        <Icon name={SONORA_ICONS.skipForward} aria-hidden="true" className="size-4" />
      </IconButton>
    </div>
  );
}
