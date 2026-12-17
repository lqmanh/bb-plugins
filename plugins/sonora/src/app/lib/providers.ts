import { RADIO_PROVIDER } from "../../shared/now-playing.ts";
import { SONORA_ICONS } from "./constants.ts";

export type ProviderBadgeShape = "round" | "square";
export type BadgePlacement = "sidebar" | "banner" | "card";

export interface ProviderBadgeInfo {
  provider: string;
  label: string;
  /** The declared bb icon for this provider. */
  icon: string;
  /** `null` draws the icon in the surface's text color. */
  color: string | null;
  shape: ProviderBadgeShape;
  /** Free-standing icons sit on a round plate; filled icons stay transparent. */
  plate: "none" | "surface";
}

/**
 * Icons and brand colors come from Simple Icons 16.37.0. Its SVGs are
 * monochrome; each color is the `hex` field in its `data/simple-icons.json`.
 * Subsonic's and Plex's icons and colors come from Sonora's app assets instead,
 * since Simple Icons has no Subsonic and only Plex's wordmark. Radio's icon
 * comes from Hugeicons.
 */
const BADGES: Record<string, ProviderBadgeInfo> = {
  spotify: {
    provider: "spotify",
    label: "Spotify",
    icon: SONORA_ICONS.spotify,
    color: "#1ED760",
    shape: "round",
    plate: "none",
  },
  apple: {
    provider: "apple",
    label: "Apple Music",
    icon: SONORA_ICONS.appleMusic,
    color: "#FA243C",
    shape: "square",
    plate: "none",
  },
  deezer: {
    provider: "deezer",
    label: "Deezer",
    icon: SONORA_ICONS.deezer,
    color: "#A238FF",
    shape: "round",
    plate: "surface",
  },
  tidal: {
    provider: "tidal",
    label: "Tidal",
    icon: SONORA_ICONS.tidal,
    color: null,
    shape: "round",
    plate: "surface",
  },
  youtube: {
    provider: "youtube",
    label: "YouTube Music",
    icon: SONORA_ICONS.youtubeMusic,
    color: "#FF0000",
    shape: "round",
    plate: "none",
  },
  soundcloud: {
    provider: "soundcloud",
    label: "SoundCloud",
    icon: SONORA_ICONS.soundcloud,
    color: "#FF5500",
    shape: "round",
    plate: "surface",
  },
  jellyfin: {
    provider: "jellyfin",
    label: "Jellyfin",
    icon: SONORA_ICONS.jellyfin,
    color: "#00A4DC",
    shape: "round",
    plate: "surface",
  },
  plex: {
    provider: "plex",
    label: "Plex",
    icon: SONORA_ICONS.plex,
    color: "#E5A00D",
    shape: "round",
    plate: "surface",
  },
  subsonic: {
    provider: "subsonic",
    label: "Subsonic",
    icon: SONORA_ICONS.subsonic,
    color: "#FFA31A",
    shape: "round",
    plate: "surface",
  },
  [RADIO_PROVIDER]: {
    provider: RADIO_PROVIDER,
    label: "Radio",
    icon: SONORA_ICONS.radio,
    color: null,
    shape: "round",
    plate: "surface",
  },
};

/** The badge for a supported provider, or none for local/unknown providers. */
export function providerBadge(provider: string | null): ProviderBadgeInfo | null {
  if (provider === null) return null;
  // Sonora names a provider's further accounts `<provider>-<suffix>`.
  const kind = provider.split("-", 1)[0] ?? provider;
  return Object.hasOwn(BADGES, kind) ? (BADGES[kind] ?? null) : null;
}

const PROVIDER_CYCLE: readonly (string | null)[] = [
  ...Object.values(BADGES)
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((badge) => badge.provider),
  null,
];

/** The provider after `current` in the debug cycle, wrapping through no badge. */
export function nextProvider(current: string | null): string | null {
  const index = current === null ? -1 : PROVIDER_CYCLE.indexOf(current);
  return PROVIDER_CYCLE[(index + 1) % PROVIDER_CYCLE.length] ?? null;
}
