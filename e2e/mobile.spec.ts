import { expect, tag, test } from "./fixtures";

test("phone: floating add button opens quick add", async ({ page }) => {
  const title = `Phone task ${tag()}`;
  await page.goto("/today");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.getByRole("button", { name: "Add an item" }).click();
  const input = page.getByRole("dialog").getByRole("textbox", { name: "Quick add" });
  await expect(input).toBeFocused();
  await input.fill(`${title} friday`);
  await input.press("Enter");
  await expect(page.getByText(`Added “${title}”`)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
});

test("phone: the bottom bar reaches the Review inbox and shows how many are waiting", async ({ page }) => {
  await page.goto("/today");
  const nav = page.getByRole("navigation", { name: "Main" });
  const inbox = nav.getByRole("link", { name: /Inbox/ });
  // The e2e server seeds Gmail suggestions for each project.
  await expect(inbox.getByLabel(/\d+ waiting/)).toBeVisible();
  await inbox.click();
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(page.getByRole("button", { name: "Show full email" }).first()).toBeVisible();
  // All six destinations fit on a small phone without spilling off screen.
  const boxes = await nav.getByRole("link").evaluateAll((links) => links.map((l) => l.getBoundingClientRect().right));
  expect(boxes).toHaveLength(6);
  expect(Math.max(...boxes)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

/** Swipes a row horizontally with real touch input (Chrome DevTools protocol), like a finger. */
async function swipe(page: import("@playwright/test").Page, title: string, dx: number) {
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: title });
  await expect(row).toBeVisible();
  // Centre it: near the bottom it would sit under the bottom bar / add button.
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  // Let the list finish refreshing and the row's entry animation settle before touching it.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  const box = (await row.boundingBox())!;
  const y = Math.round(box.y + box.height / 2);
  const x = Math.round(box.x + box.width / 2);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", px: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: px, y }],
    });
  await touch("touchStart", x);
  for (let i = 1; i <= 12; i++) {
    await touch("touchMove", Math.round(x + (dx * i) / 12));
    await page.waitForTimeout(16);
  }
  await touch("touchEnd", x + dx);
  await cdp.detach();
}

test("phone: swipe right completes, swipe left snoozes", async ({ page }) => {
  const done = `Swipe done ${tag()}`;
  const later = `Swipe snooze ${tag()}`;
  await page.goto("/today");
  const quickAdd = page.getByRole("textbox", { name: "Quick add" }).first();
  await quickAdd.fill(`${done} friday`);
  await quickAdd.press("Enter");
  await expect(page.getByText(`Added “${done}”`)).toBeVisible();
  await quickAdd.fill(`${later} friday`);
  await quickAdd.press("Enter");
  await expect(page.getByText(`Added “${later}”`)).toBeVisible();

  await swipe(page, later, -160);
  await expect(page.getByText(`Snoozed “${later}” until tomorrow`)).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: later })).toContainText(
    "Snoozed till",
  );

  await swipe(page, done, 160);
  await expect(page.getByText(`Completed “${done}”`)).toBeVisible();
});

test("phone: calendar month shows dots and the selected day's list", async ({ page }) => {
  const title = `Dot test ${tag()}`;
  await page.goto("/today");
  const quickAdd = page.getByRole("textbox", { name: "Quick add" }).first();
  await quickAdd.fill(`${title} tomorrow`);
  await quickAdd.press("Enter");
  await expect(page.getByText(`Added “${title}”`)).toBeVisible();

  // Tomorrow in IST, as YYYY-MM-DD (en-CA formats dates that way).
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  await page.goto(`/calendar?date=${tomorrow}`);
  const cell = page.locator('main a[aria-current="date"]');
  await expect(cell).toHaveAccessibleName(/[1-9]\d* items?$/);
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: title })).toBeVisible();
});
