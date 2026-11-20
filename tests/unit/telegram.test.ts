import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { toTelegramText } from "@/lib/reminders/message";
import { schema } from "@/server/db";
import type { TelegramCaller } from "@/server/integrations/telegram";
import type { ServiceContext } from "@/server/services/context";
import { createItem } from "@/server/services/items";
import { runDailyReminders } from "@/server/services/reminders";
import { getSettings, updateSettings } from "@/server/services/settings";
import { handleUpdate, pollUpdates, startLink, unlink } from "@/server/services/telegram";
import { createTestDb } from "../helpers/db";

Object.assign(process.env, {
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  ALLOWED_EMAILS: "me@example.com",
  TELEGRAM_BOT_TOKEN: "123456:ABCdefGHIjklMNOpqrSTUvwxYZ0123456789",
});

const ist = (iso: string) => new Date(`${iso}+05:30`);
const created: ServiceContext = { now: ist("2026-11-20T10:00:00"), source: "manual" };
const CHAT = 4242;

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let calls: { method: string; params: Record<string, unknown> }[];
let failSend = false;
let pending: unknown[] = [];
const hooks = globalThis as { __orbitTelegram?: TelegramCaller };

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(async () => {
  hooks.__orbitTelegram = undefined;
  await testDb.close();
});
beforeEach(async () => {
  await testDb.db.delete(schema.items);
  await testDb.db.delete(schema.reminderRuns);
  await unlink();
  await updateSettings({ reminderTime: "09:00", remindersCombined: true, channelPush: false });
  calls = [];
  failSend = false;
  pending = [];
  hooks.__orbitTelegram = async (method, params) => {
    calls.push({ method, params });
    if (method === "getMe") return { username: "orbit_test_bot" };
    if (method === "getUpdates") return pending.splice(0);
    if (method === "sendMessage" && failSend) throw new Error("Bad Gateway");
    return { message_id: 1 };
  };
});

const startMsg = (text: string, chat = CHAT, id = 1) => ({ update_id: id, message: { message_id: id, chat: { id: chat, type: "private" }, text } });
async function link() {
  const { code } = await startLink(created);
  expect(await handleUpdate(startMsg(`/start ${code}`), created)).toBe("linked");
}

describe("linking", () => {
  it("gives a code and a t.me link, and links the chat that sends it", async () => {
    const { code, link: url, bot } = await startLink(created);
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    expect(bot).toBe("orbit_test_bot");
    expect(url).toBe(`https://t.me/orbit_test_bot?start=${code}`);

    expect(await handleUpdate(startMsg("/start WRONG1"), created)).toBe("ignored");
    expect(await handleUpdate(startMsg(`/start ${code.toLowerCase()}`), created)).toBe("linked");
    const s = await getSettings();
    expect(s.telegramChatId).toBe(String(CHAT));
    expect(s.channelTelegram).toBe(true);
    expect(s.telegramLinkCode).toBeNull();
    expect(calls.at(-1)).toMatchObject({ method: "sendMessage", params: { chat_id: String(CHAT) } });
  });

  it("rejects an expired code and a reused one", async () => {
    const { code } = await startLink(created);
    expect(await handleUpdate(startMsg(`/start ${code}`), { now: ist("2026-11-20T10:16:00") })).toBe("ignored");
    const fresh = await startLink(created);
    expect(await handleUpdate(startMsg(`/start ${fresh.code}`), created)).toBe("linked");
    expect(await handleUpdate(startMsg(`/start ${fresh.code}`, 999), created)).toBe("ignored");
    expect((await getSettings()).telegramChatId).toBe(String(CHAT));
  });

  it("works by polling when there's no webhook (local development)", async () => {
    const { code } = await startLink(created);
    pending = [startMsg("hello", CHAT, 5), startMsg(`/start ${code}`, CHAT, 6)];
    expect(await pollUpdates(created)).toEqual({ linked: true, handled: 2 });
    expect(calls.find((c) => c.method === "getUpdates")).toBeTruthy();
  });
});

describe("buttons", () => {
  it("Mark done and Snooze work from the linked chat only", async () => {
    await link();
    const item = await createItem({ type: "task", title: "Essay", dueAt: ist("2026-11-22T17:00:00") }, created);
    const tap = (data: string, chat = CHAT) => ({
      update_id: 9,
      callback_query: { id: "cb", data, message: { message_id: 7, chat: { id: chat } } },
    });

    expect(await handleUpdate(tap(`done:${item.id}`, 999), created)).toBe("ignored");
    expect(await handleUpdate(tap(`snooze:${item.id}`), created)).toBe("action");
    let [row] = await testDb.db.select().from(schema.items).where(eq(schema.items.id, item.id));
    expect(row!.snoozedUntil).toBe("2026-11-21");
    expect(calls.find((c) => c.method === "answerCallbackQuery")?.params.text).toBe("Snoozed until tomorrow");

    expect(await handleUpdate(tap(`done:${item.id}`), created)).toBe("action");
    [row] = await testDb.db.select().from(schema.items).where(eq(schema.items.id, item.id));
    expect(row!.status).toBe("done");
    expect(calls.at(-1)).toMatchObject({ method: "editMessageReplyMarkup" });

    expect(await handleUpdate(tap("drop:everything"), created)).toBe("ignored");
  });
});

describe("daily run on Telegram", () => {
  it("sends the day's reminder to the linked chat, with buttons for a single item", async () => {
    await link();
    const item = await createItem({ type: "task", title: "Lab <report>", dueAt: ist("2026-11-22T17:00:00") }, created);
    calls = [];
    const result = await runDailyReminders({ now: ist("2026-11-21T09:00:00") });
    expect(result).toMatchObject({ status: "done", messages: 1, delivered: 1 });
    const sent = calls.find((c) => c.method === "sendMessage")!;
    expect(sent.params.text).toBe("<b>Lab &lt;report&gt;</b>\nDue tomorrow 17:00");
    expect(sent.params.reply_markup).toEqual({
      inline_keyboard: [[{ text: "Mark done", callback_data: `done:${item.id}` }, { text: "Snooze to tomorrow", callback_data: `snooze:${item.id}` }]],
    });
  });

  it("retries on the next tick when Telegram fails, and skips when switched off", async () => {
    await link();
    await createItem({ type: "task", title: "Quiz", dueAt: ist("2026-11-22T17:00:00") }, created);
    failSend = true;
    expect(await runDailyReminders({ now: ist("2026-11-21T09:00:00") })).toMatchObject({ status: "failed" });
    failSend = false;
    expect(await runDailyReminders({ now: ist("2026-11-21T09:15:00") })).toMatchObject({ status: "done", delivered: 1 });

    await updateSettings({ channelTelegram: false });
    calls = [];
    expect(await runDailyReminders({ now: ist("2026-11-22T09:00:00") })).toMatchObject({ status: "done", messages: 0 });
    expect(calls.filter((c) => c.method === "sendMessage")).toHaveLength(0);
  });
});

describe("toTelegramText", () => {
  it("bullets a combined reminder and links the app only on https", () => {
    const m = { title: "Orbit: 2 reminders", body: "A & B — 5 days · C — due today", tag: "t", url: "/today" };
    expect(toTelegramText(m, "http://localhost:3000")).toBe("<b>Orbit: 2 reminders</b>\n• A &amp; B — 5 days\n• C — due today");
    expect(toTelegramText(m, "https://orbit.example.app/")).toMatch(/<a href="https:\/\/orbit\.example\.app\/today">Open Orbit<\/a>$/);
  });
});
