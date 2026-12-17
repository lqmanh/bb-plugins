// @vitest-environment jsdom
import { act, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RenderedSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Player } from "../../src/app/components/player.tsx";
import { HIDE_DELAY_MS } from "../../src/app/components/volume-control.tsx";
import { SONORA_ICONS } from "../../src/app/lib/constants.ts";
import { DEBUG_STORAGE_KEY, isDebugMode, setDebugMode } from "../../src/app/lib/debug.ts";
import { PLAYBACK_ERROR_CLEAR_MS } from "../../src/app/lib/playback-control.ts";
import { COMMIT_DELAY_MS } from "../../src/app/lib/trailing-commit.ts";
import {
  NOW_PLAYING_RPC_TAG,
  emptyNowPlaying,
  type NowPlaying,
} from "../../src/shared/now-playing.ts";
import {
  BARE_SONORA_CALL,
  nextReceivedAt,
  OPEN_SONORA_CALL,
  playing,
  station,
  track,
  type ControlHandler,
  type RpcHandler,
} from "../support/fixtures.ts";
import { NO_BADGE_PROVIDERS, PROVIDER_BADGES } from "../support/providers.ts";
import {
  advance,
  backdropCovers,
  backdropImages,
  cover,
  mockSliderTrack,
  settle,
} from "../support/render.ts";
import { renderNowPlayingSlot, unmountSlot, unmountSlots } from "../support/slot.ts";

const CLIENT_START = 1_700_000_000_000;
const OPEN_SONORA_CASES = [
  { name: "cover", make: () => playing() },
  { name: "placeholder", make: () => playing({ track: track({ cover: null }) }) },
] as const;
const BADGE_CASES = PROVIDER_BADGES.map((badge) => ({
  ...badge,
  make: () => playing({ provider: badge.provider }),
}));
const NO_BADGE_CASES = NO_BADGE_PROVIDERS.map(({ name, provider }) => ({
  name,
  make: () => playing({ provider }),
}));

function renderPlayer(
  nowPlaying: RpcHandler,
  control?: ControlHandler,
): Promise<RenderedSlot> {
  return renderNowPlayingSlot(
    { component: Player },
    { surface: "sidebar" },
    { nowPlaying, control },
  );
}

function sonoraGlyph(slot: RenderedSlot): Element | null {
  return slot.container.querySelector(`[data-icon="${SONORA_ICONS.sonora}"]`);
}

function focusedPrompt(): HTMLTextAreaElement {
  const prompt = document.createElement("textarea");
  document.body.append(prompt);
  prompt.focus();
  return prompt;
}

const EMPTY_STATE_CASES = [
  {
    name: "unavailable",
    make: () => emptyNowPlaying("unavailable", nextReceivedAt()),
    message: "Couldn't reach Sonora.",
    role: "status",
    open: false,
  },
  {
    name: "not-running",
    make: () => emptyNowPlaying("not-running", nextReceivedAt()),
    message: "Sonora isn't running.",
    role: "status",
    open: true,
  },
  {
    name: "nothing playing",
    make: () => emptyNowPlaying("running", nextReceivedAt()),
    message: "Nothing is playing.",
    role: "status",
    open: false,
  },
] as const;

const STATUS_CASES = [
  {
    name: "loading",
    make: () => new Promise<NowPlaying>(() => {}),
    role: "status",
  },
  {
    name: "error",
    make: () => {
      throw new Error("offline");
    },
    role: "alert",
  },
  ...EMPTY_STATE_CASES,
] as const;

function expectPlaybackTime(
  slot: RenderedSlot,
  position: string,
  duration: string,
): void {
  expect(slot.getByText(position)).toBeTruthy();
  expect(slot.getByText(duration)).toBeTruthy();
}

beforeEach(() => {
  setDebugMode(false);
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(CLIENT_START);
});

afterEach(() => {
  unmountSlots();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Sonora player", () => {
  it("shows a quiet loading row before the first snapshot arrives", async () => {
    const slot = await renderPlayer(() => new Promise(() => {}));

    expect(slot.getByRole("status").textContent).toBe("Loading now playing…");
    expect(slot.queryByRole("button", { name: "Open" })).toBeNull();
    expect(backdropCovers(slot.container)).toEqual([]);
  });

  it("shows a short error with a retry when the first read fails", async () => {
    let failFirstRead = true;
    const slot = await renderPlayer(() => {
      if (failFirstRead) {
        failFirstRead = false;
        throw new Error("offline");
      }
      return playing();
    });

    expect(slot.getByRole("alert").textContent).toContain("Couldn't load now playing.");
    expect(slot.queryByRole("button", { name: "Open" })).toBeNull();
    expect(backdropCovers(slot.container)).toEqual([]);
    fireEvent.click(slot.getByRole("button", { name: "Retry" }));
    await settle();

    expect(slot.getByText("Night Drive")).toBeTruthy();
  });

  it.each(EMPTY_STATE_CASES)(
    "renders the $name state",
    async ({ make, message, open }) => {
      const slot = await renderPlayer(make);

      expect(slot.getByText(message)).toBeTruthy();
      expect(backdropCovers(slot.container)).toEqual([]);
      // No playback controls without a track; not-running adds the Open action.
      expect(slot.queryAllByRole("button").map((button) => button.textContent)).toEqual(
        open ? ["Open"] : [],
      );
      expect(slot.queryByRole("slider")).toBeNull();
    },
  );

  it("opens Sonora from the not-running line without moving focus", async () => {
    const prompt = focusedPrompt();
    const slot = await renderPlayer(() =>
      emptyNowPlaying("not-running", nextReceivedAt()),
    );
    const open = slot.getByRole("button", { name: "Open" });

    expect(fireEvent.mouseDown(open)).toBe(false);
    fireEvent.click(open);

    expect(slot.navigateCalls).toEqual([BARE_SONORA_CALL]);
    expect(document.activeElement).toBe(prompt);

    prompt.remove();
  });

  it("renders a running track", async () => {
    const slot = await renderPlayer(() => playing());

    expect(slot.getByText("Night Drive")).toBeTruthy();
    expect(slot.getByText("A, B")).toBeTruthy();
    expect(slot.getByText("Album")).toBeTruthy();
    expect(slot.getByRole("button", { name: "Previous track" })).toBeTruthy();
    expect(slot.getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(slot.getByRole("button", { name: "Next track" })).toBeTruthy();
    expect(slot.getByRole("slider")).toBeTruthy();
    // The play/pause button owns the state now, not a badge.
    expect(slot.queryByText("Playing")).toBeNull();
    expect(backdropCovers(slot.container)).toEqual(["https://example.test/cover.jpg"]);

    const [backdropImage] = backdropImages(slot.container);
    expect(backdropImage?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(backdropImage?.className).not.toContain("sonora-backdrop-in");
  });

  it.each(BADGE_CASES)(
    "shows the $label badge",
    async ({ provider, label, icon, shape, make }) => {
      const slot = await renderPlayer(make);
      const button = slot.getByRole("button", { name: `Open in Sonora (${label})` });
      const badge = button.querySelector(`[data-sonora-provider-badge="${provider}"]`);
      const coverElement = button.querySelector("[data-sonora-cover]");

      expect(badge).not.toBeNull();
      expect(badge?.getAttribute("aria-hidden")).toBe("true");
      expect(badge?.className).not.toContain("pointer-events-none");
      expect(badge?.querySelector(`[data-icon="${icon}"]`)).not.toBeNull();
      expect(coverElement?.className).toContain(`sonora-cover-gap-${shape}`);
    },
  );

  it("applies the badge gap to the placeholder cover", async () => {
    const slot = await renderPlayer(() =>
      playing({ provider: "jellyfin", track: track({ cover: null }) }),
    );
    const button = slot.getByRole("button", { name: "Open in Sonora (Jellyfin)" });
    const coverElement = button.querySelector("[data-sonora-cover]");

    expect(coverElement?.querySelector("img")).toBeNull();
    expect(coverElement?.className).toContain("sonora-cover-gap-round");
  });

  it.each(NO_BADGE_CASES)("shows no badge for $name", async ({ make }) => {
    const slot = await renderPlayer(make);
    const button = slot.getByRole("button", { name: "Open in Sonora" });
    const coverElement = button.querySelector("[data-sonora-cover]");

    expect(button.querySelector("[data-sonora-provider-badge]")).toBeNull();
    expect(coverElement?.className).not.toContain("sonora-cover-gap");
  });

  it("follows the provider when the track changes", async () => {
    let snapshot = playing({ provider: "spotify" });
    const slot = await renderPlayer(() => snapshot);
    expect(
      slot
        .getByRole("button", { name: "Open in Sonora (Spotify)" })
        .querySelector('[data-sonora-provider-badge="spotify"]'),
    ).not.toBeNull();

    snapshot = playing({ provider: "apple" });
    await slot.behavior.experimental_invalidateRpc([NOW_PLAYING_RPC_TAG]);
    await settle();

    const button = slot.getByRole("button", {
      name: "Open in Sonora (Apple Music)",
    });
    expect(button.querySelector('[data-sonora-provider-badge="apple"]')).not.toBeNull();
    expect(button.querySelector("[data-sonora-cover]")?.className).toContain(
      "sonora-cover-gap-square",
    );
  });

  it.each(OPEN_SONORA_CASES)("opens Sonora from the $name", async ({ make }) => {
    const slot = await renderPlayer(make);
    const button = slot.getByRole("button", { name: "Open in Sonora (Spotify)" });

    expect(button.getAttribute("type")).toBe("button");
    fireEvent.click(button);

    expect(slot.navigateCalls).toEqual([OPEN_SONORA_CALL]);
  });

  it("opens Sonora once from a double-click", async () => {
    const slot = await renderPlayer(() => playing());
    const button = slot.getByRole("button", { name: "Open in Sonora (Spotify)" });

    fireEvent.click(button, { detail: 1 });
    fireEvent.click(button, { detail: 2 });

    expect(slot.navigateCalls).toEqual([OPEN_SONORA_CALL]);
    expect(isDebugMode()).toBe(false);
  });

  it("does not open or cycle Sonora on an Alt-click", async () => {
    const slot = await renderPlayer(() => playing());
    const button = slot.getByRole("button", { name: "Open in Sonora (Spotify)" });

    fireEvent.click(button, { altKey: true, detail: 1 });

    expect(slot.navigateCalls).toEqual([]);
    expect(slot.getByRole("button", { name: "Open in Sonora (Spotify)" })).toBeTruthy();
  });

  it("puts the debug button at the right end of the controls row", async () => {
    setDebugMode(true);
    const slot = await renderPlayer(() => playing());
    const previous = slot.getByRole("button", { name: "Previous track" });
    const controls = previous.parentElement?.parentElement;
    const button = slot.getByRole("button", { name: "Turn off debug mode" });

    expect(controls?.lastElementChild).toBe(button);
    expect(button.className).toContain("justify-self-end");
    expect(button.className).toContain("text-warning-text");
    expect(button.className).toContain("opacity-75");
    expect(button.className).toContain("hover:opacity-100");
    expect(button.className).not.toContain("text-subtle-foreground");
  });

  it.each(STATUS_CASES)(
    "puts the debug button at the end of the $name status line",
    async ({ make, role }) => {
      setDebugMode(true);
      const slot = await renderPlayer(make);
      const line = slot.getByRole(role);
      const button = slot.getByRole("button", { name: "Turn off debug mode" });

      expect(line.lastElementChild).toBe(button);
    },
  );

  it("turns debug mode off from the debug button without moving focus", async () => {
    setDebugMode(true);
    const prompt = focusedPrompt();
    const slot = await renderPlayer(() => playing());
    const button = slot.getByRole("button", { name: "Turn off debug mode" });

    expect(fireEvent.mouseDown(button)).toBe(false);
    fireEvent.click(button);

    expect(isDebugMode()).toBe(false);
    expect(localStorage.getItem(DEBUG_STORAGE_KEY)).toBeNull();
    expect(slot.queryByRole("button", { name: "Turn off debug mode" })).toBeNull();
    expect(document.activeElement).toBe(prompt);

    prompt.remove();
  });

  it("treats storage that throws as debug mode off", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    const slot = await renderPlayer(() => playing());

    expect(isDebugMode()).toBe(false);
    expect(slot.queryByRole("button", { name: "Turn off debug mode" })).toBeNull();

    fireEvent.doubleClick(cover(slot.container), { altKey: true });

    expect(isDebugMode()).toBe(false);
    expect(slot.queryByRole("button", { name: "Turn off debug mode" })).toBeNull();
  });

  it("opens the bare Sonora link when the track has none", async () => {
    const slot = await renderPlayer(() => playing({ track: track({ id: null }) }));

    fireEvent.click(slot.getByRole("button", { name: "Open in Sonora (Spotify)" }));

    expect(slot.navigateCalls).toEqual([BARE_SONORA_CALL]);
  });

  it("activates the cover with Enter and Space", async () => {
    const slot = await renderPlayer(() => playing());
    const button = slot.getByRole("button", { name: "Open in Sonora (Spotify)" });
    vi.useRealTimers();
    const user = userEvent.setup();

    button.focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");

    expect(slot.navigateCalls).toEqual([OPEN_SONORA_CALL, OPEN_SONORA_CALL]);
  });

  it("does not take focus from the prompt on mousedown", async () => {
    const prompt = focusedPrompt();
    const slot = await renderPlayer(() => playing());
    const button = slot.getByRole("button", { name: "Open in Sonora (Spotify)" });

    expect(fireEvent.mouseDown(button)).toBe(false);
    expect(document.activeElement).toBe(prompt);

    prompt.remove();
  });

  it.each([
    {
      state: "playing" as const,
      label: "Pause",
      input: { action: "pause", position: 42 },
    },
    {
      state: "loading" as const,
      label: "Pause",
      input: { action: "pause", position: 42 },
    },
    { state: "paused" as const, label: "Play", input: { action: "play" } },
    { state: "idle" as const, label: "Play", input: { action: "play" } },
    { state: "unknown" as const, label: "Play", input: { action: "play" } },
  ])("sends $input.action from the $state state", async ({ state, label, input }) => {
    const control = vi.fn<ControlHandler>(() => null);
    const slot = await renderPlayer(() => playing({ state }), control);

    fireEvent.click(slot.getByRole("button", { name: label }));
    await settle();

    expect(control).toHaveBeenCalledWith(input);
  });

  it("keeps the displayed time steady on a fractional optimistic pause", async () => {
    let release: () => void = () => {};
    const control = vi.fn<ControlHandler>(
      () =>
        new Promise<null>((resolve) => {
          release = () => resolve(null);
        }),
    );
    const slot = await renderPlayer(() => playing({ position: 42 }), control);
    expectPlaybackTime(slot, "0:42", "3:33");

    await advance(1_400);
    expectPlaybackTime(slot, "0:43", "3:33");

    fireEvent.click(slot.getByRole("button", { name: "Pause" }));
    await settle();

    // The snapshot still says 0:42; the optimistic pause keeps the unrounded time.
    expectPlaybackTime(slot, "0:43", "3:33");
    expect(control).toHaveBeenCalledWith({ action: "pause", position: 43.4 });

    release();
    await settle();
    await advance(2_000);
    expectPlaybackTime(slot, "0:43", "3:33");
  });

  it("keeps the controls while a track loads and offers pause", async () => {
    const slot = await renderPlayer(() => playing({ state: "loading" }));

    expect(slot.getByRole("button", { name: "Previous track" })).toBeTruthy();
    expect(slot.getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(slot.getByRole("button", { name: "Next track" })).toBeTruthy();
    expect(slot.getByRole("slider")).toBeTruthy();
  });

  it("switches play/pause optimistically and keeps the confirmed state", async () => {
    let current = playing({ state: "paused", position: 42 });
    let release: () => void = () => {};
    const control = vi.fn<ControlHandler>(
      () =>
        new Promise<null>((resolve) => {
          release = () => resolve(null);
        }),
    );
    const slot = await renderPlayer(() => current, control);

    fireEvent.click(slot.getByRole("button", { name: "Play" }));
    // The optimistic read switches before Sonora confirms it.
    expect(slot.getByRole("button", { name: "Pause" })).toBeTruthy();
    expectPlaybackTime(slot, "0:42", "3:33");
    await settle();
    expect(control).toHaveBeenCalledWith({ action: "play" });

    // Sonora confirms the real state and position; the prediction gives way.
    current = playing({ state: "playing", position: 50 });
    release();
    await settle();
    await slot.behavior.experimental_invalidateRpc([NOW_PLAYING_RPC_TAG]);
    await settle();

    expect(slot.getByRole("button", { name: "Pause" })).toBeTruthy();
    expectPlaybackTime(slot, "0:50", "3:33");
  });

  it("restores the state and names the failed action, then clears it", async () => {
    let failPause = true;
    const control = vi.fn<ControlHandler>(async (input) => {
      if (input.action === "pause" && failPause) throw new Error("offline");
      return null;
    });
    const slot = await renderPlayer(() => playing(), control);

    fireEvent.click(slot.getByRole("button", { name: "Pause" }));
    expect(slot.getByRole("button", { name: "Play" })).toBeTruthy();
    await settle();

    expect(slot.getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(slot.getByRole("status").textContent).toBe("Couldn't pause.");

    // The next action owns the line, so a success clears the old failure.
    failPause = false;
    fireEvent.click(slot.getByRole("button", { name: "Next track" }));
    await settle();
    expect(slot.queryByRole("status")).toBeNull();
  });

  it("clears a failed action after a few seconds", async () => {
    const control = vi.fn<ControlHandler>(() => Promise.reject(new Error("offline")));
    const slot = await renderPlayer(() => playing(), control);

    fireEvent.click(slot.getByRole("button", { name: "Pause" }));
    await settle();
    expect(slot.getByRole("status").textContent).toBe("Couldn't pause.");

    await advance(PLAYBACK_ERROR_CLEAR_MS);
    expect(slot.queryByRole("status")).toBeNull();
  });

  it("jumps to a clicked point and snaps back when the seek fails", async () => {
    let rejectSeek: (error: Error) => void = () => {};
    const control = vi.fn<ControlHandler>(
      () =>
        new Promise<null>((_resolve, reject) => {
          rejectSeek = reject;
        }),
    );
    const slot = await renderPlayer(() => playing({ position: 42 }), control);
    const slider = slot.getByRole("slider", { name: "Seek" });
    mockSliderTrack(slider);

    fireEvent.pointerDown(slider, { button: 0, clientX: 200 });
    fireEvent.pointerUp(slider);
    await settle();

    expect(control).toHaveBeenCalledWith({ action: "seek", position: 107 });
    expectPlaybackTime(slot, "1:47", "3:33");

    rejectSeek(new Error("offline"));
    await settle();

    expectPlaybackTime(slot, "0:42", "3:33");
    expect(slot.getByRole("status").textContent).toBe("Couldn't seek.");
  });

  it("interpolates position while playing and clamps it to the duration", async () => {
    const slot = await renderPlayer(() =>
      playing({ position: 210, track: track({ duration: 213 }) }),
    );
    expectPlaybackTime(slot, "3:30", "3:33");

    await advance(1_000);
    expectPlaybackTime(slot, "3:31", "3:33");
    expect(slot.getByRole("slider").getAttribute("aria-valuenow")).toBe("211");

    await advance(4_000);
    expect(slot.getAllByText("3:33")).toHaveLength(2);
    expect(slot.getByRole("slider").getAttribute("aria-valuenow")).toBe("213");
  });

  it("freezes the position while paused", async () => {
    const slot = await renderPlayer(() => playing({ state: "paused", position: 42 }));
    expect(slot.getByRole("button", { name: "Play" })).toBeTruthy();
    expect(slot.queryByText("Paused")).toBeNull();
    expect(backdropCovers(slot.container)).toEqual(["https://example.test/cover.jpg"]);

    await advance(5_000);
    expectPlaybackTime(slot, "0:42", "3:33");
  });

  it("keeps the stored anchor across a remount and ignores clock skew", async () => {
    const snapshot = playing({ position: 42 });
    let calls = 0;
    const slot = await renderPlayer(() => {
      calls += 1;
      return calls === 1 ? snapshot : new Promise<NowPlaying>(() => {});
    });
    expectPlaybackTime(slot, "0:42", "3:33");

    await advance(10_000);
    expectPlaybackTime(slot, "0:52", "3:33");

    slot.rerender(null);
    await advance(5_000);
    slot.rerender(<Player surface="sidebar" />);
    await settle();

    expectPlaybackTime(slot, "0:57", "3:33");
    expect(backdropImages(slot.container)[0]?.className).not.toContain(
      "sonora-backdrop-in",
    );
  });

  it("keeps the last backdrop when a refresh fails", async () => {
    let calls = 0;
    const snapshot = playing({
      track: track({ cover: "https://example.test/cover-a.jpg" }),
    });
    const slot = await renderPlayer(() => {
      calls += 1;
      if (calls === 1) return snapshot;
      throw new Error("offline");
    });
    expect(backdropCovers(slot.container)).toEqual(["https://example.test/cover-a.jpg"]);

    await slot.behavior.experimental_invalidateRpc([NOW_PLAYING_RPC_TAG]);
    await settle();

    expect(slot.queryByRole("alert")).toBeNull();
    expect(slot.getByText("Night Drive")).toBeTruthy();
    expect(backdropCovers(slot.container)).toEqual(["https://example.test/cover-a.jpg"]);
  });

  it("hides the seek bar when the duration is zero", async () => {
    const slot = await renderPlayer(() =>
      playing({ position: 0, track: track({ duration: 0 }) }),
    );

    expect(slot.queryByRole("slider")).toBeNull();
    expect(slot.getAllByText("0:00")).toHaveLength(2);
    expect(slot.getByRole("button", { name: "Pause" })).toBeTruthy();
  });

  it("shows a station as live, with no seek bar and the bare Sonora link", async () => {
    const slot = await renderPlayer(() => station());

    expect(slot.queryByRole("slider")).toBeNull();
    expect(slot.getByRole("img", { name: "Live" }).dataset.sonoraLive).toBe("playing");
    expect(slot.getByText("LIVE")).toBeTruthy();
    expect(slot.getByText("1:15:30")).toBeTruthy();
    await advance(1_000);
    expect(slot.getByText("1:15:31")).toBeTruthy();

    fireEvent.click(slot.getByRole("button", { name: "Open in Sonora (Radio)" }));
    expect(slot.navigateCalls).toEqual([BARE_SONORA_CALL]);
  });

  it("shows a station's own time when it replaces a song mid-drag", async () => {
    let current = playing();
    const slot = await renderPlayer(() => current);
    const slider = slot.getByRole("slider", { name: "Seek" });
    mockSliderTrack(slider);
    fireEvent.pointerDown(slider, { button: 0, clientX: 200 });

    current = station();
    await slot.behavior.experimental_invalidateRpc([NOW_PLAYING_RPC_TAG]);
    await settle();

    expect(slot.getByText("1:15:30")).toBeTruthy();
  });

  it("stops a station at zero, then waits for Sonora before counting again", async () => {
    const control = vi.fn<ControlHandler>(() => new Promise<null>(() => {}));
    const slot = await renderPlayer(() => station(), control);
    const line = slot.getByRole("img", { name: "Live" });

    fireEvent.click(slot.getByRole("button", { name: "Stop" }));
    await settle();
    expect(control).toHaveBeenLastCalledWith({ action: "stop" });
    expect(line.dataset.sonoraLive).toBe("stopped");
    expect(slot.getByText("0:00")).toBeTruthy();

    fireEvent.click(slot.getByRole("button", { name: "Play" }));
    await settle();
    await advance(2_000);
    expect(slot.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(line.dataset.sonoraLive).toBe("stopped");
    expect(slot.getByText("0:00")).toBeTruthy();
  });

  it("falls back to the Sonora glyph when the cover is missing", async () => {
    const slot = await renderPlayer(() => playing({ track: track({ cover: null }) }));

    expect(slot.queryByRole("img")).toBeNull();
    expect(sonoraGlyph(slot)).not.toBeNull();
    expect(backdropCovers(slot.container)).toEqual([]);
  });

  it("cross-fades the backdrop when the cover changes", async () => {
    let current = playing({
      track: track({ cover: "https://example.test/cover-a.jpg" }),
    });
    const slot = await renderPlayer(() => current);
    expect(backdropCovers(slot.container)).toEqual(["https://example.test/cover-a.jpg"]);

    current = playing({
      track: track({ cover: "https://example.test/cover-b.jpg" }),
      receivedAt: nextReceivedAt(),
    });
    await slot.behavior.experimental_invalidateRpc([NOW_PLAYING_RPC_TAG]);
    await settle();

    expect(backdropCovers(slot.container)).toEqual([
      "https://example.test/cover-a.jpg",
      "https://example.test/cover-b.jpg",
    ]);

    const [outgoing, incoming] = backdropImages(slot.container);
    if (outgoing === undefined || incoming === undefined) {
      throw new Error("expected both backdrop layers");
    }
    expect(outgoing.className).toContain("sonora-backdrop-out");
    expect(incoming.className).toContain("sonora-backdrop-in");
    expect(outgoing.getAttribute("src")).toBe("https://example.test/cover-a.jpg");
    fireEvent.animationEnd(outgoing);
    await act(async () => {});

    expect(backdropCovers(slot.container)).toEqual(["https://example.test/cover-b.jpg"]);
  });

  it("falls back to the Sonora glyph when the cover fails to load", async () => {
    const slot = await renderPlayer(() => playing());

    const image = slot.getByRole("img", { name: "Night Drive cover" });
    expect(image.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(backdropCovers(slot.container)).toEqual(["https://example.test/cover.jpg"]);

    fireEvent.error(image);
    await act(async () => {});

    expect(slot.queryByRole("img")).toBeNull();
    expect(sonoraGlyph(slot)).not.toBeNull();
    expect(backdropCovers(slot.container)).toEqual([]);
  });

  it("cycles the debug badge through no badge and back to a real one", async () => {
    setDebugMode(true);
    const slot = await renderPlayer(() => playing());

    fireEvent.click(cover(slot.container), { altKey: true, detail: 1 }); // Subsonic
    fireEvent.click(cover(slot.container), { altKey: true, detail: 1 }); // Tidal
    fireEvent.click(cover(slot.container), { altKey: true, detail: 1 }); // YouTube Music
    fireEvent.click(cover(slot.container), { altKey: true, detail: 1 }); // no badge
    expect(slot.getByRole("button", { name: "Open in Sonora" })).toBeTruthy();

    // The cover stays clickable, and no badge wraps to Apple Music.
    fireEvent.click(cover(slot.container), { altKey: true, detail: 1 });
    const button = slot.getByRole("button", { name: "Open in Sonora (Apple Music)" });
    expect(button.querySelector('[data-sonora-provider-badge="apple"]')).not.toBeNull();
    expect(button.querySelector("[data-sonora-cover]")?.className).toContain(
      "sonora-cover-gap-square",
    );

    fireEvent.click(button);

    expect(slot.navigateCalls).toEqual([OPEN_SONORA_CALL]);
  });

  it("toggles debug mode and cycles once on Alt+double-click", async () => {
    const slot = await renderPlayer(() => playing());
    const coverElement = cover(slot.container);

    expect(isDebugMode()).toBe(false);

    fireEvent.click(coverElement, { altKey: true, detail: 1 });
    fireEvent.click(coverElement, { altKey: true, detail: 2 });
    fireEvent.doubleClick(coverElement, { altKey: true });

    expect(isDebugMode()).toBe(true);
    expect(localStorage.getItem(DEBUG_STORAGE_KEY)).toBe("1");
    expect(sessionStorage.getItem(DEBUG_STORAGE_KEY)).toBeNull();
    expect(slot.navigateCalls).toEqual([]);
    expect(slot.getByRole("button", { name: "Turn off debug mode" })).toBeTruthy();

    fireEvent.click(coverElement, { altKey: true, detail: 1 });
    fireEvent.click(coverElement, { altKey: true, detail: 2 });
    expect(slot.getByRole("button", { name: "Open in Sonora (Subsonic)" })).toBeTruthy();

    fireEvent.doubleClick(coverElement, { altKey: true });

    expect(isDebugMode()).toBe(false);
    expect(localStorage.getItem(DEBUG_STORAGE_KEY)).toBeNull();
    expect(slot.getByRole("button", { name: "Open in Sonora (Spotify)" })).toBeTruthy();
    expect(slot.navigateCalls).toEqual([]);
    expect(slot.queryByRole("button", { name: "Turn off debug mode" })).toBeNull();
  });
});

function volumeSlider(slot: RenderedSlot): HTMLElement {
  return slot.getByRole("slider", { name: "Volume" });
}

function volumeParts(slot: RenderedSlot) {
  const speaker = slot.getByRole("button", { name: "Volume" });
  return {
    speaker,
    open: () => speaker.getAttribute("aria-expanded") === "true",
    level: () => volumeSlider(slot).getAttribute("aria-valuetext"),
    shows: (icon: string) => speaker.querySelector(`[data-icon="${icon}"]`) !== null,
  };
}

function press(element: Element, pointerType: "mouse" | "touch"): void {
  fireEvent.pointerDown(element, { pointerType });
  fireEvent.click(element, { detail: 1 });
}

function doubleClick(element: Element): void {
  press(element, "mouse");
  fireEvent.click(element, { detail: 2 });
  fireEvent.doubleClick(element);
}

describe("Sonora volume", () => {
  it("sits left of the controls and opens on hover or focus", async () => {
    const slot = await renderPlayer(() => playing());
    const { speaker, open } = volumeParts(slot);
    const controls = slot.getByRole("button", { name: "Previous track" }).parentElement
      ?.parentElement;

    expect(controls?.firstElementChild?.contains(speaker)).toBe(true);
    expect(open()).toBe(false);

    fireEvent.pointerEnter(speaker);
    expect(open()).toBe(true);
    fireEvent.pointerLeave(speaker);
    await advance(HIDE_DELAY_MS);
    expect(open()).toBe(false);

    fireEvent.focus(speaker);
    expect(open()).toBe(true);
  });

  it("leaves the popover to hover for a mouse click and toggles it on a tap", async () => {
    const control = vi.fn<ControlHandler>(() => null);
    const slot = await renderPlayer(() => playing(), control);
    const { speaker, open } = volumeParts(slot);

    fireEvent.pointerEnter(speaker);
    press(speaker, "mouse");
    expect(open()).toBe(true);
    fireEvent.pointerLeave(speaker);
    await advance(HIDE_DELAY_MS);

    press(speaker, "touch");
    expect(open()).toBe(true);
    press(speaker, "touch");
    expect(open()).toBe(false);
    press(speaker, "touch");
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(open()).toBe(false);
    expect(control).not.toHaveBeenCalled();
  });

  it("mutes and unmutes on a double-click, keeping the popover open", async () => {
    const control = vi.fn<ControlHandler>(() => null);
    const slot = await renderPlayer(() => playing(), control);
    const { speaker, open, level, shows } = volumeParts(slot);
    fireEvent.pointerEnter(speaker);

    doubleClick(speaker);
    await settle();
    expect(control).toHaveBeenLastCalledWith({ action: "mute", muted: true });
    expect(open()).toBe(true);
    expect(shows(SONORA_ICONS.volumeMuted)).toBe(true);

    // Unmute waits for Sonora to report the restored level.
    doubleClick(speaker);
    await settle();
    expect(control).toHaveBeenLastCalledWith({ action: "mute", muted: false });
    expect(shows(SONORA_ICONS.volumeMuted)).toBe(false);
    expect(level()).toBe("0%");
  });

  it("coalesces scroll and steps, and commits a drag immediately", async () => {
    const control = vi.fn<ControlHandler>(() => null);
    const slot = await renderPlayer(() => playing({ volume: 70 }), control);
    const { speaker, level } = volumeParts(slot);
    fireEvent.pointerEnter(speaker);
    const slider = volumeSlider(slot);
    expect(slider.getAttribute("aria-orientation")).toBe("vertical");
    mockSliderTrack(slider);

    // A trackpad's small deltas add up to one step; a sideways swipe is ignored.
    fireEvent.wheel(speaker, { deltaY: -30 });
    fireEvent.wheel(speaker, { deltaY: -30 });
    fireEvent.wheel(speaker, { deltaX: 100, deltaY: 0 });
    expect(level()).toBe("75%");
    await advance(COMMIT_DELAY_MS);
    expect(control).toHaveBeenLastCalledWith({ action: "volume", level: 75 });

    fireEvent.pointerDown(slider, { button: 0, clientY: 140 });
    fireEvent.pointerMove(window, { clientY: 80 });
    fireEvent.pointerUp(window, { clientY: 80 });
    await settle();
    expect(control).toHaveBeenLastCalledWith({ action: "volume", level: 60 });
    await advance(COMMIT_DELAY_MS);
    expect(control).toHaveBeenCalledTimes(2);

    slider.focus();
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    fireEvent.keyDown(slider, { key: "ArrowUp" });
    expect(level()).toBe("70%");
    await advance(COMMIT_DELAY_MS);
    expect(control).toHaveBeenCalledTimes(3);
    expect(control).toHaveBeenLastCalledWith({ action: "volume", level: 70 });
  });

  it("labels the value under the pointer on hover and hides it at rest", async () => {
    const slot = await renderPlayer(() => playing({ volume: 70 }));
    fireEvent.pointerEnter(volumeParts(slot).speaker);
    const slider = volumeSlider(slot);
    mockSliderTrack(slider);

    expect(within(slider).queryByText("70%")).toBeNull();

    fireEvent.pointerMove(slider, { clientY: 150 });
    within(slider).getByText("25%");

    fireEvent.pointerLeave(slider);
    expect(within(slider).queryByText("25%")).toBeNull();
  });

  it("sends a pending level when the speaker unmounts", async () => {
    const control = vi.fn<ControlHandler>(() => null);
    const slot = await renderPlayer(() => playing({ volume: 70 }), control);
    fireEvent.wheel(volumeParts(slot).speaker, { deltaY: -50 });

    unmountSlot(slot);
    await settle();

    expect(control).toHaveBeenCalledWith({ action: "volume", level: 75 });
  });

  it.each([
    {
      name: "volume",
      volume: 50,
      act: "step",
      icon: SONORA_ICONS.volumeHigh,
      message: "Couldn't change the volume.",
    },
    {
      name: "mute",
      volume: 70,
      act: "double",
      icon: SONORA_ICONS.volumeHigh,
      message: "Couldn't mute.",
    },
    {
      name: "unmute",
      volume: 0,
      act: "double",
      icon: SONORA_ICONS.volumeMuted,
      message: "Couldn't unmute.",
    },
  ] as const)(
    "names a failed $name and rolls back",
    async ({ volume, act, icon, message }) => {
      const control = vi.fn<ControlHandler>(() => Promise.reject(new Error("offline")));
      const slot = await renderPlayer(() => playing({ volume }), control);
      const { speaker, shows } = volumeParts(slot);

      if (act === "step") {
        fireEvent.wheel(speaker, { deltaY: 50 });
      } else {
        doubleClick(speaker);
      }
      await advance(COMMIT_DELAY_MS);
      await settle();

      expect(slot.getByRole("status").textContent).toBe(message);
      expect(shows(icon)).toBe(true);
    },
  );
});
