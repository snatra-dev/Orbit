import { expect, test } from "./fixtures";

test("Review inbox: approve, edit then approve, dismiss with undo", async ({ page }, testInfo) => {
  const p = testInfo.project.name; // each project has its own seeded suggestions
  await page.goto("/inbox");
  await page.waitForLoadState("networkidle");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: /Suggestions/ })).toHaveAttribute("aria-current", "page");
  const card = (title: string) => main.getByRole("listitem").filter({ hasText: `${title} (${p})` });

  // What a card shows: kind, confidence, area, date, the exact sentence, the email, a Gmail link.
  const quiz = card("DBMS Quiz 2");
  await expect(quiz).toContainText("Event");
  await expect(quiz).toContainText("Likely");
  await expect(quiz).toContainText("Academics");
  await expect(quiz).toContainText("“Quiz 2 will be held next week at 5:30 PM in F102.”");
  await expect(quiz).toContainText("Prof X");
  await expect(quiz.getByRole("link", { name: /Open in Gmail/ })).toHaveAttribute("href", /mail\.google\.com\/mail\/\?authuser=e2e\.inbox%40example\.com#all\/thread-e2e/);

  // Approve as-is: it becomes a real item.
  await quiz.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(`Added “DBMS Quiz 2 (${p})”`)).toBeVisible();
  await expect(quiz).toHaveCount(0);

  // Edit then approve.
  const hack = card("HackBITS registration");
  await hack.getByRole("button", { name: "Edit" }).click();
  await hack.getByLabel("Title").fill(`HackBITS signup (${p})`);
  await hack.getByLabel("Priority").selectOption("1");
  await hack.getByRole("button", { name: "Save and approve" }).click();
  await expect(page.getByText(`Added “HackBITS signup (${p})”`)).toBeVisible();

  // Dismiss, then Undo brings it back.
  const news = card("Newsletter deadline");
  await news.getByRole("button", { name: "Dismiss" }).click();
  await expect(news).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.reload();
  await expect(card("Newsletter deadline")).toBeVisible();

  // The approved ones are in the tracker, linked to their email.
  await page.goto(`/list?q=${encodeURIComponent(`(${p})`)}`);
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: `DBMS Quiz 2 (${p})` })).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: `HackBITS signup (${p})` })).toBeVisible();
});

test("Several dates from one email: edit each card, then Add all", async ({ page }, testInfo) => {
  const p = testInfo.project.name;
  await page.goto("/inbox");
  await page.waitForLoadState("networkidle");
  const group = page.getByRole("region", { name: /2 dates from “Call for Papers: ISDD”/ }).filter({ hasText: `CFP abstract (${p})` });
  await expect(group).toBeVisible();
  // Every card in the group starts with its fields open.
  const seminar = group.getByRole("listitem").filter({ hasText: "International Seminar (Feb 5–7)" });
  await seminar.getByLabel("Title").fill(`ISDD seminar (${p})`);
  await seminar.getByLabel("Priority").selectOption("1");
  await group.getByRole("button", { name: "Add all (2)" }).first().click();
  await expect(page.getByText(/Added 2 items from “Call for Papers: ISDD”/)).toBeVisible();
  await expect(group).toHaveCount(0);

  await page.goto(`/list?q=${encodeURIComponent(`(${p})`)}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("listitem").filter({ hasText: `CFP abstract (${p})` })).toBeVisible();
  await expect(main.getByRole("listitem").filter({ hasText: `ISDD seminar (${p})` })).toBeVisible();
});

test("All mail: every email, unread first in bold, with what Orbit can't show", async ({ page }, testInfo) => {
  const p = testInfo.project.name;
  await page.goto("/inbox");
  await page.waitForLoadState("networkidle");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: /All mail/ }).click();
  await expect(page).toHaveURL(/\/inbox\?tab=mail$/);
  await page.waitForLoadState("networkidle");

  const row = (subject: string) => main.getByRole("listitem").filter({ hasText: `${subject} (${p})` });
  const poster = row("Cultural night");
  await expect(poster).toContainText("Cultural Society");
  await expect(poster.getByLabel("Unread")).toBeVisible();
  await expect(poster.getByLabel("1 attachment")).toBeVisible();
  await expect(poster.getByLabel("1 picture")).toBeVisible();
  // The newsletter is read, and the date found in it is waiting in Suggestions.
  const news = row("Weekly newsletter");
  await expect(news.getByLabel("Unread")).toHaveCount(0);
  await expect(news.getByLabel(/date from this email/)).toBeVisible();
  // Mail from outside BITS is tagged, like Gmail's "External".
  await expect(row("Trending opportunities").getByText("External", { exact: true })).toBeVisible();
  await expect(news.getByText("External", { exact: true })).toHaveCount(0);

  // The seeded connection predates the read/unread permission: a reconnect is offered.
  await expect(main.getByRole("link", { name: "Reconnect Gmail" })).toHaveAttribute("href", "/api/google/connect?purpose=gmail");

  await main.getByRole("button", { name: "Unread only" }).click();
  await expect(news).toHaveCount(0);
  await expect(poster).toBeVisible();
  await main.getByRole("button", { name: "Show all" }).click();
  await expect(news).toBeVisible();
});

test("Settings shows the Gmail connection and filter rules", async ({ page }) => {
  await page.goto("/settings#gmail");
  await page.waitForLoadState("networkidle");
  const gmail = page.locator("section", { has: page.getByRole("heading", { name: "Gmail", exact: true }) });
  await expect(gmail).toContainText("Connected as e2e.inbox@example.com");
  const value = `club${Date.now()}.example.org`;
  await gmail.getByLabel("Rule").selectOption("block");
  await gmail.getByLabel("Match").selectOption("domain");
  await gmail.getByLabel("Value").fill(value);
  await gmail.getByRole("button", { name: "Add rule" }).click();
  await expect(gmail.getByText(value)).toBeVisible();
  await gmail.getByRole("button", { name: `Remove ${value}` }).click();
  await expect(gmail.getByText(value)).toHaveCount(0);
});
