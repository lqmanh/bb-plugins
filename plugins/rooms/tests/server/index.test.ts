import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";

import plugin from "../../src/server/index.ts";

it("loads and disposes", async () => {
  const host = createFakePluginHost({ pluginId: "rooms" });

  expect(() => plugin(host.bb)).not.toThrow();
  await host.harness.lifecycle.dispose();
});
