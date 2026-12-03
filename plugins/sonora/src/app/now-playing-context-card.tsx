import { useSettings } from "@get-bb/plugin-sdk/app";

import { Player } from "./components/player.tsx";

export function NowPlayingContextCard() {
  const { values } = useSettings();
  if (values?.contextCard !== true) return null;

  return <Player surface="card" />;
}
