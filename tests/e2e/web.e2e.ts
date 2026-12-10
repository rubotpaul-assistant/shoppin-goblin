import { expect, test } from "@playwright/test";

test("persists the item lifecycle through the production browser application", async ({
  page,
}) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Shoppin' Goblin" }),
  ).toBeVisible();
  await expect(page.getByText("Room for one good idea")).toBeVisible();

  await page.getByLabel(/Title/u).fill("Camp chair");
  await page.getByLabel("Quantity").fill("2");
  await page.getByLabel("Private notes").fill("Packs small");
  await page.getByRole("button", { name: "Add to wishlist" }).click();
  await expect(page.getByRole("heading", { name: "Camp chair" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Camp chair" })).toBeVisible();
  await page.getByRole("button", { name: "Edit Camp chair" }).click();
  await page.getByLabel(/Title/u).fill("Trail chair");
  await page.getByLabel("Priority").selectOption("high");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByRole("heading", { name: "Trail chair" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Archive Trail chair" }).click();
  await expect(page.getByText("Room for one good idea")).toBeVisible();

  await page.getByLabel(/Title/u).fill("Trail mug");
  await page.getByRole("button", { name: "Add to wishlist" }).click();
  await page.getByRole("button", { name: "Delete Trail mug" }).click();
  await expect(page.locator("body")).toContainText("Room for one good idea");
});

test("saves a blocked link as a persistent hostname fallback", async ({
  page,
}) => {
  await page.goto("/");

  await page.getByLabel("Save a product link").fill("http://127.0.0.1/private");
  await page.getByRole("button", { name: "Save link" }).click();

  await expect(page.getByRole("heading", { name: "127.0.0.1" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "127.0.0.1" })).toBeVisible();
});
