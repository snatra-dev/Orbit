import { test as anonymous } from "@playwright/test";
import { expect, tag, test } from "./fixtures";

anonymous("PWA files and the offline page are public", async ({ request, page }) => {
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBe(true);
  const json = await manifest.json();
  expect(json.display).toBe("standalone");
  expect(json.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);

  const sw = await request.get("/sw.js");
  expect(sw.ok()).toBe(true);
  expect(await sw.text()).toContain("/offline");

  expect((await request.get("/icons/icon-192.png")).ok()).toBe(true);

  await page.goto("/offline");
  await expect(page).toHaveURL(/\/offline$/);
  await expect(page.getByRole("heading", { name: /offline/i })).toBeVisible();
});

test("calendar: month shows dated items, week lists them, a pill opens the item", async ({ page }) => {
  const title = `Calendar quiz ${tag()}`;
  await page.goto("/today");
  const quickAdd = page.getByRole("textbox", { name: "Quick add" });
  await quickAdd.fill(`${title} tomorrow 9am #academics`);
  await quickAdd.press("Enter");
  await expect(page.getByText(`Added “${title}”`)).toBeVisible();

  // Open the calendar on tomorrow (IST), so the week/month always contains it.
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  await page.goto(`/calendar?date=${tomorrow}`);
  // The calendar pill (title attribute); the day list below the grid shows the same item.
  const pill = page.locator('main button[title]').filter({ hasText: title });
  await expect(pill).toBeVisible();
  await expect(pill).toContainText("09:00");

  await page.getByRole("link", { name: /^week$/i }).click();
  await expect(page).toHaveURL(/view=week/);
  await expect(pill).toBeVisible();

  await pill.click();
  await expect(page).toHaveURL(/item=/);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: "Next week" }).click();
  await expect(pill).toHaveCount(0);
});

test("settings: add, rename and use an area", async ({ page }) => {
  const area = `Research ${tag()}`;
  const slug = area.toLowerCase().replace(" ", "-");
  await page.goto("/settings");
  await page.getByRole("textbox", { name: "New area name" }).fill(area);
  await page.getByRole("button", { name: "Add area" }).click();
  await expect(page.getByText(`Added “${area}”`, { exact: false })).toBeVisible();

  const name = page.getByRole("textbox", { name: `Name of ${area}` });
  await name.fill(`${area} lab`);
  await name.press("Enter");
  await expect(page.getByText("Renamed")).toBeVisible();
  await expect(page.getByRole("textbox", { name: `Name of ${area} lab` })).toBeVisible();

  await page.goto("/today");
  const quickAdd = page.getByRole("textbox", { name: "Quick add" });
  await quickAdd.fill(`Read paper friday #${slug}`);
  await expect(page.getByText(`${area} lab`).first()).toBeVisible();
});
