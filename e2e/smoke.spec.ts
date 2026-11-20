import { test as anonymous } from "@playwright/test";
import { expect, tag, test } from "./fixtures";

anonymous("signed-out visitors are sent to sign-in", async ({ page }) => {
  await page.goto("/today");
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole("button", { name: /continue with google/i })).toBeVisible();
});

test("quick add, edit with a checklist, complete with undo", async ({ page }) => {
  const title = `Smoke essay ${tag()}`;
  await page.goto("/today");
  const quickAdd = page.getByRole("textbox", { name: "Quick add" });
  await quickAdd.fill(`${title} tomorrow 5pm #academics p1`);
  // Live preview shows what was understood before anything is saved.
  await expect(page.getByText("Academics").first()).toBeVisible();
  await quickAdd.press("Enter");
  await expect(page.getByText(`Added “${title}”`)).toBeVisible();

  // Scoped to <main>: toasts are list items too.
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: title });
  await expect(row).toContainText("Tomorrow 17:00");

  // Open it: the URL carries the item so it can be shared/reloaded.
  await row.getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await expect(page).toHaveURL(/[?&]item=/);
  await page.getByRole("textbox", { name: "Add a step" }).fill("Outline");
  await page.getByRole("textbox", { name: "Add a step" }).press("Enter");
  await expect(page.getByText("0 of 1 done")).toBeVisible();
  // The checklist shows the step at once and saves it in the background: let the save land.
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Step 1" })).toHaveValue("Outline");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/item=/);

  await row.getByRole("checkbox", { name: `Complete “${title}”` }).click();
  await expect(page.getByText(`Completed “${title}”`)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row.getByRole("checkbox", { name: `Complete “${title}”` })).toBeVisible();
});

test("command palette adds a repeating item and navigates", async ({ page }) => {
  const title = `Smoke lab ${tag()}`;
  await page.goto("/today");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: "Search or add" });
  await input.fill(`${title} every wed 2-4pm`);
  await expect(page.getByRole("option", { name: new RegExp(`Add “${title}”`) })).toBeVisible();
  await input.press("Enter");
  await expect(page.getByText(`Added “${title}”`)).toBeVisible();

  await page.keyboard.press("Control+k");
  await input.fill("board");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/board$/);
  await expect(page.getByRole("main")).toContainText(title);

  await page.goto(`/list?q=${encodeURIComponent(title)}`);
  // Eight weeks of Wednesdays were created as separate items.
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: title })).toHaveCount(8);
});

anonymous("security headers are set and the framework isn't advertised", async ({ request }) => {
  const res = await request.get("/sign-in");
  const h = res.headers();
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-powered-by"]).toBeUndefined();
});

test("unknown pages get the friendly 404", async ({ page }) => {
  const res = await page.goto("/definitely-not-a-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Nothing here" })).toBeVisible();
});
