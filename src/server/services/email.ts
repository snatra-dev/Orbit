import "server-only";
import { and, inArray, isNull } from "drizzle-orm";
import { APP_NAME } from "@/lib/config";
import { buildRawEmail, escapeHtml } from "@/lib/email/mime";
import { env } from "@/lib/env";
import { localParts } from "@/lib/time";
import { db, schema } from "../db";
import { listCandidates } from "./candidates";
import { getConnection, gmailClient } from "./google";
import { getSettings } from "./settings";

/**
 * Email to yourself through the connected Gmail account (`gmail.send`): the digest of new
 * Review-inbox suggestions and, optionally, the daily reminder. No third-party mail service.
 */

const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** Sends to the Gmail account's own address. False (never throws) when it can't. */
export async function sendEmailToSelf(msg: { subject: string; text: string; html: string }): Promise<boolean> {
  try {
    const conn = await getConnection("gmail");
    if (!conn || conn.status !== "ok" || !conn.scopes.includes(SEND_SCOPE)) return false;
    const raw = buildRawEmail({ to: conn.googleEmail, from: `${APP_NAME} <${conn.googleEmail}>`, ...msg });
    await gmailClient().sendRaw(raw);
    return true;
  } catch (error) {
    console.error("Sending email failed:", error);
    return false;
  }
}

const appUrl = (path: string) => `${env().BETTER_AUTH_URL.replace(/\/$/, "")}${path}`;

function when(at: Date | null, allDay: boolean) {
  if (!at) return "no date";
  const p = localParts(at);
  const day = new Date(`${p.date}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  return allDay ? day : `${day}, ${p.time}`;
}

/**
 * After a scan: one email listing every suggestion not yet included in a digest (date,
 * source, the exact sentence), with a link to the Review inbox. Null when there's nothing
 * new or digests are off.
 */
export async function sendDigest(): Promise<{ sent: boolean; count: number } | null> {
  if (!(await getSettings()).gmailDigestEnabled) return null;
  const fresh = (await listCandidates("pending")).filter((c) => !c.digestSentAt);
  if (fresh.length === 0) return null;

  const subject = `${APP_NAME}: ${fresh.length} new date${fresh.length === 1 ? "" : "s"} to review`;
  const inbox = appUrl("/inbox");
  const text = [
    `${fresh.length} new date${fresh.length === 1 ? "" : "s"} found in your email. Nothing is added until you approve it:`,
    inbox,
    "",
    ...fresh.flatMap((c) => [
      `• ${c.title} — ${c.type === "task" ? "due" : "on"} ${when(c.dueAt ?? c.startAt, c.allDay)}`,
      `  From ${c.emailFrom}: “${c.emailSubject}”`,
      `  “${c.snippet}”`,
      `  ${c.gmailUrl}`,
      "",
    ]),
  ].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:600px">
<p>${fresh.length} new date${fresh.length === 1 ? "" : "s"} found in your email. Nothing is added until you approve it.</p>
<p><a href="${escapeHtml(inbox)}" style="display:inline-block;padding:8px 14px;border-radius:8px;background:#7c6cf0;color:#fff;text-decoration:none">Open the Review inbox</a></p>
${fresh
  .map(
    (c) => `<div style="border:1px solid #ddd;border-radius:10px;padding:10px 14px;margin:10px 0">
<div style="font-weight:600">${escapeHtml(c.title)}</div>
<div style="color:#5b4fd6">${c.type === "task" ? "Due" : "On"} ${escapeHtml(when(c.dueAt ?? c.startAt, c.allDay))}</div>
<blockquote style="margin:8px 0;padding-left:10px;border-left:3px solid #ccc;color:#555">“${escapeHtml(c.snippet)}”</blockquote>
<div style="font-size:12px;color:#777">From ${escapeHtml(c.emailFrom)} · “${escapeHtml(c.emailSubject)}” · <a href="${escapeHtml(c.gmailUrl)}">open email</a></div>
</div>`,
  )
  .join("\n")}
</div>`;

  const sent = await sendEmailToSelf({ subject, text, html });
  if (sent) {
    await db()
      .update(schema.candidates)
      .set({ digestSentAt: new Date() })
      .where(and(inArray(schema.candidates.id, fresh.map((c) => c.id)), isNull(schema.candidates.digestSentAt)));
  }
  return { sent, count: fresh.length };
}

/** The daily reminder as an email: same lines as the notification, with links. */
export async function sendReminderEmail(message: { title: string; body: string; url: string }): Promise<boolean> {
  const lines = message.body.split(" · ");
  const link = appUrl(message.url);
  return sendEmailToSelf({
    subject: message.title,
    text: [...lines.map((l) => `• ${l}`), "", link].join("\n"),
    html: `<div style="font-family:system-ui,sans-serif;max-width:600px"><ul>${lines
      .map((l) => `<li>${escapeHtml(l)}</li>`)
      .join("")}</ul><p><a href="${escapeHtml(link)}">Open ${escapeHtml(APP_NAME)}</a></p></div>`,
  });
}

