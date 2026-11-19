import { CalendarCheck, CalendarClock, CalendarX } from "lucide-react";

/** One quiet line in the sheet: is this item's Google Calendar event up to date? */
export function CalendarSyncNote({
  status,
  error,
}: {
  status: "none" | "synced" | "pending" | "error";
  error: string | null;
}) {
  if (status === "none") return null;
  const view = {
    synced: { Icon: CalendarCheck, text: "Synced to Google Calendar", tone: "text-muted-foreground" },
    pending: { Icon: CalendarClock, text: "Waiting to sync to Google Calendar", tone: "text-muted-foreground" },
    error: { Icon: CalendarX, text: "Google Calendar sync failed — it will be retried", tone: "text-destructive" },
  }[status];
  return (
    <p className={`flex items-center gap-1.5 text-xs ${view.tone}`} title={status === "error" ? (error ?? undefined) : undefined}>
      <view.Icon className="size-3.5" aria-hidden />
      {view.text}
    </p>
  );
}
