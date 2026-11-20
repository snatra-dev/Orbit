import { test as anonymous } from "@playwright/test";
import { E2E_CRON_SECRET } from "./env";
import { expect, tag, test } from "./fixtures";

anonymous("the tick endpoint needs the shared secret and is safe to repeat", async ({ request }) => {
  expect((await request.post("/api/cron/tick")).status()).toBe(401);
  expect((await request.post("/api/cron/tick", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);

  const headers = { authorization: `Bearer ${E2E_CRON_SECRET}` };
  const first = await request.post("/api/cron/tick", { headers });
  expect(first.status()).toBe(200);
  const body = await first.json();
  for (const job of ["series", "pull", "push", "reminders", "purge"]) expect(body[job].ok).toBe(true);
  // Vercel's cron uses GET with the same header.
  expect((await request.get("/api/cron/tick", { headers })).status()).toBe(200);
});

test("Settings: reminder time, live preview of the rule, notifications panel", async ({ page }) => {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  const reminders = page.locator("section", { has: page.getByRole("heading", { name: "Reminders" }) });
  await expect(reminders.getByLabel("Time of the daily reminder")).toHaveValue(/^\d\d:\d\d$/);

  await reminders.getByText("How often (the schedule rule)").click();
  await expect(reminders.getByText("15, 10 days before, then daily from 5 days before")).toBeVisible();
  // A smaller divisor → bigger gaps; the preview follows before saving.
  await reminders.getByLabel("Gap = time left ÷").fill("2");
  await expect(reminders.getByText("14 days before, then daily from 7 days before").first()).toBeVisible();
  await reminders.getByRole("button", { name: "Back to the defaults" }).click();

  await reminders.getByLabel("Time of the daily reminder").fill("08:30");
  await reminders.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Reminder settings saved")).toBeVisible();
  await page.reload();
  await expect(reminders.getByLabel("Time of the daily reminder")).toHaveValue("08:30");
  await reminders.getByLabel("Time of the daily reminder").fill("09:00");
  await reminders.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Reminder settings saved")).toBeVisible();

  const notifications = page.locator("section", { has: page.getByRole("heading", { name: "Notifications" }) });
  await expect(notifications.getByRole("button", { name: /turn on notifications here/i })).toBeVisible();
  await expect(notifications.getByRole("button", { name: /send test notification/i })).toBeDisabled();
});

test("item panel: upcoming reminder dates and per-item choice", async ({ page }) => {
  const title = `Reminder essay ${tag()}`;
  await page.goto("/today");
  const quickAdd = page.getByRole("textbox", { name: "Quick add" });
  await quickAdd.fill(`${title} in 20 days`);
  await quickAdd.press("Enter");
  await expect(page.getByText(`Added “${title}”`)).toBeVisible();

  await page.goto(`/list?q=${encodeURIComponent(title)}`);
  await page.getByRole("main").getByRole("button", { name: new RegExp(`^${title}`) }).click();
  const schedule = page.getByRole("combobox", { name: "Reminder schedule" });
  await expect(schedule).toHaveValue("auto");
  await expect(page.getByText(/^Next:/)).toBeVisible();

  await schedule.selectOption("daily_from");
  await page.getByLabel("Start daily reminders this many days before").fill("2");
  await page.getByRole("button", { name: "Apply" }).click();
  // Three days: two before, plus the due day.
  await expect(page.getByText(/^Next:/).locator("xpath=..")).toContainText(/·.*·/);

  await schedule.selectOption("off");
  await expect(page.getByText("No reminders for this item.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Reminder schedule" })).toHaveValue("off");
});

anonymous("the Telegram webhook rejects calls without Telegram's secret", async ({ request }) => {
  const update = { update_id: 1, message: { message_id: 1, chat: { id: 1, type: "private" }, text: "/start ABCDEF" } };
  expect((await request.post("/api/telegram/webhook", { data: update })).status()).toBe(401);
  const forged = await request.post("/api/telegram/webhook", {
    data: update,
    headers: { "x-telegram-bot-api-secret-token": "guessed-secret-value" },
  });
  expect(forged.status()).toBe(401);
});
