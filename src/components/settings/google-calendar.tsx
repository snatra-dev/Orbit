"use client";

import { CalendarCheck, CircleAlert, Link2Off, RefreshCw } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  chooseCalendarAction,
  disconnectCalendarAction,
  listCalendarsAction,
  setCalendarImportAction,
  setCalendarPopupsAction,
  setShowGoogleEventsAction,
  syncCalendarNowAction,
  useOrbitCalendarAction,
} from "@/server/actions/google";
import type { ActionResult } from "@/server/actions/items";

export type CalendarConnectionProps = {
  configured: boolean;
  connection: {
    googleEmail: string;
    status: "ok" | "needs_reconnect";
    calendarId: string | null;
    calendarName: string | null;
    lastSyncAt: string | null;
    lastError: string | null;
  } | null;
  popups: boolean;
  importChanges: boolean;
  showOtherEvents: boolean;
  failedItems: number;
  /** ?google=… after the connect flow. */
  result: string | null;
  appName: string;
};

const RESULT_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google Calendar connected. Your dated items are being added now." },
  denied: { ok: false, text: "Connection cancelled on Google's screen." },
  missing_scopes: {
    ok: false,
    text: "Some permissions were unticked on Google's screen. Connect again and leave them all ticked.",
  },
  expired: { ok: false, text: "That sign-in took too long or came from another tab. Please try again." },
  api_disabled: {
    ok: false,
    text: "Google refused: the Calendar API is probably not enabled in the project (docs/GOOGLE_SETUP.md, step 3).",
  },
  not_configured: {
    ok: false,
    text: "The Google keys aren't in .env.local yet (docs/GOOGLE_SETUP.md, step 4).",
  },
  error: { ok: false, text: "Connecting to Google failed. Check the server log, then try again." },
};

function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50",
        checked ? "border-primary bg-primary" : "bg-muted",
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-background shadow transition-transform",
          checked ? "translate-x-5" : "translate-x-1",
        )}
      />
    </button>
  );
}

function SettingRow(props: { title: string; text: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t pt-4">
      <div className="text-sm">
        <p className="font-medium">{props.title}</p>
        <p className="text-muted-foreground">{props.text}</p>
      </div>
      <Switch checked={props.checked} label={props.title} disabled={props.disabled} onChange={props.onChange} />
    </div>
  );
}

function when(iso: string | null) {
  if (!iso) return "not yet";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

export function GoogleCalendarSettings(props: CalendarConnectionProps) {
  const { configured, connection, popups, importChanges, showOtherEvents, failedItems, result, appName } = props;
  const [pending, startTransition] = useTransition();
  const [calendars, setCalendars] = useState<{ id: string; summary: string; primary: boolean }[] | null>(null);

  useEffect(() => {
    if (!result) return;
    const message = RESULT_MESSAGES[result];
    if (message) (message.ok ? toast.success : toast.error)(message.text, { id: "google-result", duration: 10_000 });
    // Drop ?google= so a refresh doesn't repeat the toast.
    const url = new URL(window.location.href);
    url.searchParams.delete("google");
    window.history.replaceState(null, "", url);
  }, [result]);

  function act<T>(fn: () => Promise<ActionResult<T>>, success?: (data: T) => string) {
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) toast.error(res.error);
      else if (success) toast.success(success(res.data));
    });
  }

  if (!configured) {
    return (
      <p className="text-sm text-muted-foreground">
        Not set up yet. Follow <code className="rounded bg-muted px-1">docs/GOOGLE_SETUP.md</code> to add the Google
        keys to <code className="rounded bg-muted px-1">.env.local</code>, then restart the app.
      </p>
    );
  }

  if (!connection) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Every item with a date gets an event in a calendar called “{appName}”. Changes in {appName} update the
          event; deleting the item removes it.
        </p>
        <Button asChild>
          <a href="/api/google/connect">
            <CalendarCheck /> Connect Google Calendar
          </a>
        </Button>
      </div>
    );
  }

  const broken = connection.status === "needs_reconnect";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1 text-sm">
          <p className="flex items-center gap-2 font-medium">
            {broken ? (
              <CircleAlert className="size-4 text-destructive" aria-hidden />
            ) : (
              <CalendarCheck className="size-4 text-primary" aria-hidden />
            )}
            {broken ? "Needs reconnecting" : "Connected"} as <span className="truncate">{connection.googleEmail}</span>
          </p>
          <p className="text-muted-foreground">
            Calendar: <span className="text-foreground">{connection.calendarName ?? appName}</span> · Last synced{" "}
            <span className="tabular-nums">{when(connection.lastSyncAt)}</span>
          </p>
          {broken && connection.lastError ? <p className="text-destructive">{connection.lastError}</p> : null}
          {!broken && failedItems > 0 ? (
            <p className="text-destructive">
              {failedItems} item{failedItems === 1 ? "" : "s"} couldn’t be synced. They’ll be retried, or press Sync
              now.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {broken ? (
            <Button asChild>
              <a href="/api/google/connect">
                <RefreshCw /> Reconnect
              </a>
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                act(syncCalendarNowAction, (d) =>
                  d.failed
                    ? `${d.pushed + d.pulled} updated, ${d.failed} failed`
                    : d.pushed + d.pulled
                      ? `${d.pushed + d.pulled} updated`
                      : "Everything is up to date",
                )
              }
            >
              <RefreshCw className={cn(pending && "animate-spin")} /> Sync now
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => {
              if (!window.confirm(`Disconnect Google Calendar? Events already in the calendar stay there.`)) return;
              act(disconnectCalendarAction, () => "Google Calendar disconnected");
            }}
          >
            <Link2Off /> Disconnect
          </Button>
        </div>
      </div>

      {!broken ? (
        <>
          <div className="flex items-start justify-between gap-4 border-t pt-4">
            <div className="text-sm">
              <p className="font-medium">Google Calendar pop-up reminders</p>
              <p className="text-muted-foreground">
                Off by default: {appName} sends its own reminders, so you aren’t pinged twice. On = 1 hour before
                timed items, 9:00 the day before all-day ones.
              </p>
            </div>
            <Switch
              checked={popups}
              label="Google Calendar pop-up reminders"
              disabled={pending}
              onChange={(on) => act(() => setCalendarPopupsAction(on), () => (on ? "Pop-ups on" : "Pop-ups off"))}
            />
          </div>

          <SettingRow
            title="Bring changes from Google Calendar back"
            text={`Move or rename one of ${appName}'s events in Google Calendar and the item follows. Deleting the event marks the item dropped. If both sides changed, the newer edit wins.`}
            checked={importChanges}
            disabled={pending}
            onChange={(on) => act(() => setCalendarImportAction(on), () => (on ? "Changes from Google will come back" : "Off"))}
          />

          <SettingRow
            title="Show my other Google events in Calendar"
            text={`Events from the calendars ticked in Google Calendar appear greyed out in ${appName}'s Calendar view. They stay in Google; ${appName} doesn't change them.`}
            checked={showOtherEvents}
            disabled={pending}
            onChange={(on) => act(() => setShowGoogleEventsAction(on), () => (on ? "Showing Google events" : "Hidden"))}
          />

          <div className="space-y-2 border-t pt-4 text-sm">
            <p className="font-medium">Which calendar</p>
            {calendars === null ? (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const res = await listCalendarsAction();
                    if (res.ok) setCalendars(res.data);
                    else toast.error(res.error);
                  })
                }
              >
                Use another calendar…
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Calendar for events"
                  className="h-9 max-w-full rounded-md border bg-background px-2 text-sm"
                  defaultValue={connection.calendarId ?? ""}
                  disabled={pending}
                  onChange={(e) => {
                    const target = calendars.find((c) => c.id === e.target.value);
                    if (!target) return;
                    act(
                      () => chooseCalendarAction({ id: target.id, name: target.summary }),
                      () => `Events moved to “${target.summary}”`,
                    );
                  }}
                >
                  {calendars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.summary}
                      {c.primary ? " (main)" : ""}
                    </option>
                  ))}
                </select>
                {!calendars.some((c) => c.summary === appName) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => act(useOrbitCalendarAction, () => `Events moved to “${appName}”`)}
                  >
                    Create “{appName}” calendar
                  </Button>
                ) : null}
              </div>
            )}
            <p className="text-muted-foreground">
              Switching moves {appName}’s events: they’re removed from the old calendar and added to the new one.
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
