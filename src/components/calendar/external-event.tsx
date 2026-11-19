import { localParts } from "@/lib/time";
import type { ExternalEvent } from "@/lib/gcal/incoming";
import { cn } from "@/lib/utils";

function timeOn(event: ExternalEvent, day: string) {
  return !event.allDay && localParts(event.startAt).date === day ? localParts(event.startAt).time : null;
}

/** A Google Calendar event that isn't Orbit's: greyed, read-only, opens in Google Calendar. */
export function ExternalPill({ event, day }: { event: ExternalEvent; day: string }) {
  const time = timeOn(event, day);
  const label = `${event.title} (${event.calendar}, Google Calendar)`;
  const body = (
    <>
      {time ? <span className="tabular shrink-0">{time}</span> : null}
      <span className="min-w-0 truncate">{event.title}</span>
    </>
  );
  const className =
    "flex w-full min-w-0 items-center gap-1.5 rounded-md border border-dashed border-border px-1.5 py-0.5 text-left text-xs text-muted-foreground/80";
  return event.link ? (
    <a href={event.link} target="_blank" rel="noreferrer" title={label} className={cn(className, "hover:bg-muted")}>
      {body}
    </a>
  ) : (
    <div title={label} className={className}>
      {body}
    </div>
  );
}

/** Under a day's item list on phones. */
export function ExternalList({ events, day }: { events: ExternalEvent[]; day: string }) {
  if (events.length === 0) return null;
  return (
    <div className="mt-2 space-y-1">
      <p className="px-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">From Google Calendar</p>
      {events.map((e) => (
        <ExternalPill key={e.id} event={e} day={day} />
      ))}
    </div>
  );
}
