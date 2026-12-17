import { sliderToneStyle, type SliderTone } from "./slider.tsx";

/** Replaces the seek bar for a radio station, which can't seek. */
export function LiveLine({
  playing,
  tone,
  thickness,
  className,
}: {
  playing: boolean;
  tone: SliderTone;
  thickness: number;
  className: string;
}) {
  return (
    <div
      role="img"
      aria-label="Live"
      data-sonora-live={playing ? "playing" : "stopped"}
      style={sliderToneStyle(tone)}
      className={`pointer-events-none flex ${className}`}
    >
      <div
        style={{ height: thickness }}
        className="sonora-slider-track relative w-full rounded-full"
      >
        <div className="sonora-live-signal absolute inset-0">
          <div className="sonora-slider-fill size-full rounded-full" />
          <span className="sonora-live-dot absolute top-1/2 right-0 size-2.5 -translate-y-1/2 rounded-full" />
        </div>
      </div>
    </div>
  );
}
