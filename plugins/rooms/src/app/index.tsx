import { definePluginApp } from "@get-bb/plugin-sdk/app";

import { ROOMS_PATH } from "./lib/routes.ts";
import { RoomsPage, useRoomsPageTitle } from "./rooms-page.tsx";
import { RoomsSidebar } from "./rooms-sidebar.tsx";

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "rooms",
    title: "Rooms",
    path: ROOMS_PATH,
    // Unknown name so bb falls back to the plugin's own door icon.
    icon: "RoomsDoor",
    component: RoomsPage,
    experimental_sidebar: RoomsSidebar,
    experimental_usePageTitle: useRoomsPageTitle,
  });
});
