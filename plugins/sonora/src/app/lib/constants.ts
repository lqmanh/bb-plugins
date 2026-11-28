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
  skipBack: "sonora/skip-back",
  skipForward: "sonora/skip-forward",
  sonora: "sonora/sonora",
  spotify: "sonora/spotify",
  subsonic: "sonora/subsonic",
  tidal: "sonora/tidal",
  volumeDown: "sonora/volume-down",
  volumeHigh: "sonora/volume-high",
  volumeLow: "sonora/volume-low",
  volumeMuted: "sonora/volume-muted",
  volumeUp: "sonora/volume-up",
  youtubeMusic: "sonora/youtube-music",
} as const;

/**
 * How long a track change cross-fades, everywhere: the cover backdrops (as
 * `--sonora-track-fade`) and the lava.
 */
export const TRACK_FADE_MS = 2_000;
