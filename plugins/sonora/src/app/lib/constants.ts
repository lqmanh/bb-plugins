/** Shared focus treatment for the plugin's interactive controls. */
export const FOCUS_RING_CLASS_NAME =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring";

/** Plugin-owned icons declared in `bb.branding.experimental_icons`. */
export const SONORA_ICONS = {
  appleMusic: "sonora/apple-music",
  bug: "sonora/bug",
  deezer: "sonora/deezer",
  jellyfin: "sonora/jellyfin",
  plex: "sonora/plex",
  radio: "sonora/radio",
  skipBack: "sonora/skip-back",
  skipForward: "sonora/skip-forward",
  sonora: "sonora/sonora",
  soundcloud: "sonora/soundcloud",
  spotify: "sonora/spotify",
  stop: "sonora/stop",
  subsonic: "sonora/subsonic",
  tidal: "sonora/tidal",
  volumeHigh: "sonora/volume-high",
  volumeLow: "sonora/volume-low",
  volumeMuted: "sonora/volume-muted",
  youtubeMusic: "sonora/youtube-music",
} as const;

/**
 * How long a track change cross-fades, everywhere: the cover backdrops (as
 * `--sonora-track-fade`) and the lava.
 */
export const TRACK_FADE_MS = 2_000;
