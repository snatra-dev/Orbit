"use server";

import { revalidatePath } from "next/cache";
import type { CandidateEditInput, EmailItemInput } from "@/lib/validation/candidates";
import { requireUser } from "../auth";
import { NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { GoogleApiError, GoogleAuthRevokedError } from "../integrations/google";
import * as calendarSuggestions from "../services/calendar-suggestions";
import * as candidates from "../services/candidates";
import * as gmail from "../services/gmail";
import { disconnect } from "../services/google";
import { updateSettings } from "../services/settings";
import type { ActionResult } from "./items";

/** Review inbox + Settings → Gmail. Thin adapters over services/candidates.ts and gmail.ts. */
async function run<T>(fn: (ctx: { now: Date; source: "manual" }) => Promise<T>): Promise<ActionResult<T>> {
  try {
    await requireUser();
    const data = await fn({ now: new Date(), source: "manual" });
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof UnauthorizedError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof GoogleAuthRevokedError) return { ok: false, error: "Gmail access has stopped working. Reconnect Gmail in Settings." };
    if (error instanceof GoogleApiError) return { ok: false, error: `Gmail said: ${error.message}` };
    console.error(error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

const summary = (item: { id: string; title: string }) => ({ id: item.id, title: item.title });

export async function approveCandidateAction(id: string, edits?: CandidateEditInput) {
  return run(async (ctx) => summary(await candidates.approveCandidate({ id, edits }, ctx)));
}

/** "Add all": several suggestions from one email, each with its own edits. */
export async function approveCandidatesAction(list: { id: string; edits?: CandidateEditInput }[]) {
  return run(async (ctx) => (await candidates.approveCandidates(list, ctx)).map(summary));
}

export async function mergeCandidateAction(id: string, itemId: string) {
  return run(async (ctx) => summary(await candidates.mergeCandidate({ id, itemId }, ctx)));
}

/** All mail → "Add to Orbit": the prefilled form, then the save. */
export async function emailDraftAction(messageId: string) {
  return quiet(() => candidates.emailDraft(messageId, { now: new Date() }));
}

export async function addFromEmailAction(messageId: string, fields: EmailItemInput[]) {
  return run(async (ctx) => (await candidates.addFromEmail({ messageId, fields }, ctx)).map(summary));
}

export async function rejectCandidateAction(id: string) {
  return run((ctx) => candidates.rejectCandidate(id, ctx));
}

export async function restoreCandidateAction(id: string) {
  return run(async () => {
    await candidates.restoreCandidate(id);
    return null;
  });
}

/** Read-only, so no revalidation (unlike `run`): opening an email shouldn't refresh the page. */
export async function getCandidateEmailAction(id: string): Promise<ActionResult<gmail.FullEmail>> {
  return quiet(() => gmail.getCandidateEmail(id));
}

/** All mail: open (fetch + mark read). No revalidation, so the list doesn't jump while reading. */
export async function openEmailAction(messageId: string) {
  return quiet(() => gmail.openEmail(messageId));
}

/** "Show older emails": the next page after the given row. */
export async function listOlderEmailsAction(before: { sentAt: string; id: string }) {
  return quiet(async () => {
    const sentAt = new Date(before.sentAt);
    if (Number.isNaN(sentAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(before.id)) throw new ValidationError("Bad page cursor");
    return (await gmail.listEmails({ before: { sentAt, id: before.id } })).map(gmail.toMailRow);
  });
}

export async function setEmailUnreadAction(messageId: string, unread: boolean) {
  return quiet(() => gmail.setEmailUnread(messageId, unread));
}

async function quiet<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    await requireUser();
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof UnauthorizedError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof GoogleAuthRevokedError) return { ok: false, error: "Gmail access has stopped working. Reconnect Gmail in Settings." };
    if (error instanceof GoogleApiError) return { ok: false, error: `Gmail said: ${error.message}` };
    console.error(error);
    return { ok: false, error: "Couldn't load the email. Please try again." };
  }
}

/** Inbox → From Google Calendar. */
export async function addCalendarSuggestionAction(id: string, edits?: CandidateEditInput) {
  return run(async (ctx) => summary(await calendarSuggestions.addCalendarSuggestion({ id, edits }, ctx)));
}

export async function dismissCalendarSuggestionAction(id: string) {
  return run((ctx) => calendarSuggestions.dismissCalendarSuggestion(id, ctx));
}

export async function restoreCalendarSuggestionAction(id: string) {
  return run(async () => {
    await calendarSuggestions.restoreCalendarSuggestion(id);
    return null;
  });
}

export async function dismissAllCalendarSuggestionsAction(ids: string[]) {
  return run((ctx) => calendarSuggestions.dismissAllCalendarSuggestions(ids.slice(0, 500), ctx));
}

export async function scanGmailNowAction() {
  return run(async (ctx) => {
    // "Scan now" also re-reads Google Calendar for new events (best effort).
    await calendarSuggestions.refreshCalendarSuggestions(ctx).catch((error) => console.error("Calendar suggestions:", error));
    const result = await gmail.scanGmail(ctx);
    if (!result) throw new ValidationError("Gmail isn't connected. Connect it in Settings → Gmail.");
    return result;
  });
}

export async function addGmailFilterAction(input: { kind: "allow" | "block"; matchType: "sender" | "domain" | "keyword"; value: string }) {
  return run(async () => {
    await gmail.addGmailFilter(input);
    return null;
  });
}

export async function removeGmailFilterAction(id: string) {
  return run(async () => {
    await gmail.removeGmailFilter(id);
    return null;
  });
}

export async function setGmailScanHoursAction(hours: number) {
  return run(async () => {
    if (!Number.isInteger(hours) || hours < 1 || hours > 24) throw new ValidationError("Pick between 1 and 24 hours");
    await updateSettings({ gmailScanHours: hours });
    return null;
  });
}

/** The optional AI extractor (only offered when it's configured in the environment). */
export async function setLlmExtractorAction(on: boolean) {
  return run(async () => {
    await updateSettings({ llmExtractorEnabled: on });
    return null;
  });
}

export async function disconnectGmailAction() {
  return run(async () => {
    await disconnect("gmail");
    return null;
  });
}
