import { expect, test } from "./fixtures";

test("phone: floating add button opens quick add", async ({ page }) => {
  await page.goto("/today");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.getByRole("button", { name: "Add an item" }).click();
  const input = page.getByRole("dialog").getByRole("textbox", { name: "Quick add" });
  await expect(input).toBeFocused();
  await input.fill("Phone task friday");
  await input.press("Enter");
  await expect(page.getByText("Added “Phone task”")).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: "Phone task", exact: true })).toBeVisible();
});
