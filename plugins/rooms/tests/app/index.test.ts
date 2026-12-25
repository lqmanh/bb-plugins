// @vitest-environment jsdom
import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";
import { expect, it } from "vitest";

it("loads the app", async () => {
  await expect(
    loadPluginApp(() => import("../../src/app/index.tsx")),
  ).resolves.toBeDefined();
});
