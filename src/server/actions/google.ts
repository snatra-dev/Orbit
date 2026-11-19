"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { APP_NAME } from "@/lib/config";
import { requireUser } from "../auth";
import { NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { GoogleApiError, GoogleAuthRevokedError } from "../integrations/google";
import * as sync from "../services/calendar-sync";
import * as google from "../services/google";
import { updateSettings } from "../services/settings";
import type { ActionResult } from "./items";

/** Settings → Google Calendar. Thin adapters; the connect flow itself is /api/google/connect. */
async function run<T>(fn: (ctx: { now: Date }) => Promise<T>): Promise<ActionResult<T>> {
  try {
    await requireUser();
    const data = await fn({ now: new Date() });
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof UnauthorizedError) {
      return { ok: false, error: error.message };
    }
    if (error instanceof GoogleAuthRevokedError) {
      return { ok: false, error: "Google access has stopped working. Reconnect Google Calendar." };
    }
    if (error instanceof GoogleApiError) return { ok: false, error: `Google said: ${error.message}` };
    console.error(error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

export async function disconnectCalendarAction() {
  return run(async () => {
    await google.disconnect("calendar");
    return null;
  });
}

/** Google's own pop-up reminders on Orbit's events (off by default: Orbit reminds you itself). */
export async function setCalendarPopupsAction(on: boolean) {
  return run(async (ctx) => {
    await updateSettings({ gcalPopups: on });
    await sync.markAllEventsDirty();
    after(() => sync.syncDirty(ctx));
    return null;
  });
}

/** Brings in Google-side edits (if switched on), then retries failed items and pushes anything changed. */
export async function syncCalendarNowAction() {
  return run(async (ctx) => {
    const pulled = await sync.pullCalendarChanges(ctx);
    const result = await sync.syncDirty(ctx);
    if (!result) throw new ValidationError("Google Calendar isn't connected.");
    return {
      pushed: result.created + result.updated + result.deleted,
      failed: result.error,
      pulled: pulled ? pulled.applied + pulled.dropped : 0,
    };
  });
}

/** Bring edits made in Google Calendar back into Orbit (off by default). */
export async function setCalendarImportAction(on: boolean) {
  return run(async (ctx) => {
    await updateSettings({ gcalImportEnabled: on });
    if (on) {
      // Start from a full listing so nothing changed while it was off is missed.
      await google.updateConnection("calendar", { calendarSyncToken: null });
      after(() => sync.pullCalendarChanges(ctx).catch((e: unknown) => console.error("Calendar pull failed:", e)));
    }
    return null;
  });
}

/** Show the user's other Google calendars, greyed out, in the Calendar view. */
export async function setShowGoogleEventsAction(on: boolean) {
  return run(async () => {
    await updateSettings({ showGcalEvents: on });
    return null;
  });
}

export async function listCalendarsAction() {
  return run(async () => (await sync.listWritableCalendars()).map(({ id, summary, primary }) => ({ id, summary, primary })));
}

export async function chooseCalendarAction(input: { id: string; name: string }) {
  return run(async (ctx) => {
    const calendars = await sync.listWritableCalendars();
    const target = calendars.find((c) => c.id === input.id);
    if (!target) throw new ValidationError("That calendar isn't available to write to.");
    await sync.chooseCalendar({ id: target.id, name: target.summary }, ctx);
    return null;
  });
}

/** "Orbit" calendar again (creates it if needed). */
export async function useOrbitCalendarAction() {
  return run(async (ctx) => {
    const conn = await google.getConnection("calendar");
    if (!conn) throw new ValidationError("Google Calendar isn't connected.");
    const calendars = await sync.listWritableCalendars();
    const own = calendars.find((c) => c.summary === APP_NAME && c.accessRole === "owner");
    const target = own ?? (await google.calendarClient().createCalendar(APP_NAME));
    await sync.chooseCalendar({ id: target.id, name: target.summary }, ctx);
    return null;
  });
}
