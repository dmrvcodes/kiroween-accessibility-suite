/** Browser check for the compact caption stage and the copy/paste Reader handoff. */
import { expect, test } from "@playwright/test";
import { launchSuite, type Suite } from "../src/browser.ts";
import { DEMO_ORIGIN, startServices, type Services } from "../src/services.ts";

let services: Services;
let suite: Suite;

test.beforeAll(async () => {
  services = await startServices();
  suite = await launchSuite();
});

test.afterAll(async () => {
  await suite?.close();
  await services?.stop();
});

test("caption stage stays still and a copied transcript opens in Reader", async () => {
  const demo = await suite.context.newPage();
  await demo.goto(`${DEMO_ORIGIN}/`);
  await demo.evaluate(async () => {
    const video = document.querySelector<HTMLVideoElement>("video[data-captions-demo-media]");
    if (video === null) throw new Error("Demo video is missing");
    video.loop = true;
    await video.play();
  });
  await suite.triggerAction(suite.captionsId, demo);
  const panel = await suite.sidePanel();
  await panel.setViewportSize({ width: 360, height: 720 });
  await panel.getByRole("textbox", { name: "Access code" }).fill(services.accessCode);
  await panel.getByRole("button", { name: "Unlock captions" }).click();
  await expect(panel.getByRole("region", { name: "Caption access" }).getByRole("status")).toContainText("Caption access is active until");
  await panel.getByRole("checkbox", { name: /audio will be sent/u }).check();
  await panel.getByRole("button", { name: "Start captions" }).focus();
  await panel.keyboard.press("Enter");
  await expect(panel.getByRole("region", { name: "Session" }).getByRole("status")).toContainText("Active:");
  await expect(panel.getByRole("log", { name: "Final captions" }).locator("li").first()).toBeVisible();
  const session = panel.getByRole("region", { name: "Session" });
  await expect(session.getByRole("checkbox", { name: /audio will be sent/u })).toHaveCount(0);
  expect(await session.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(180);

  const stage = panel.getByRole("region", { name: "Current caption text" });
  const sizes: number[] = [];
  for (let sample = 0; sample < 18; sample += 1) {
    sizes.push(await stage.evaluate((element) => element.getBoundingClientRect().height));
    await panel.waitForTimeout(100);
  }
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);

  const exportButton = panel.getByRole("button", { name: "Export transcript to Reader" });
  await exportButton.click();
  const copy = panel.getByRole("button", { name: "Copy for Reader" });
  await expect(copy).toBeVisible();
  await copy.click();
  await expect(panel.getByText(/Transcript copied\. Open Reader/u)).toBeVisible();

  const reader = await suite.context.newPage();
  await reader.goto(`chrome-extension://${suite.readerId}/reader.html`);
  await reader.getByRole("button", { name: "Paste Captions transcript" }).click();
  await expect(reader.getByRole("heading", { level: 1, name: /^Reader: Captions/u })).toBeVisible();
  await expect(reader.getByRole("article")).toBeVisible();
});
