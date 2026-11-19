import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import type { ReactNode } from "react";
import { areaColorValue } from "@/components/area-icon";
import { CalendarPill } from "@/components/calendar/calendar-pill";
import { ExternalList, ExternalPill } from "@/components/calendar/external-event";
import { ItemGroup } from "@/components/items/item-row";
import { Page } from "@/components/page";
import {
  groupByDay,
  isLocalDate,
  isSameMonth,
  monthGrid,
  shiftView,
  visibleRange,
  weekDays,
  type CalendarView,
} from "@/lib/calendar";
import type { ExternalEvent } from "@/lib/gcal/incoming";
import { localDateOf, type LocalDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { requireUserOrRedirect } from "@/server/auth";
import { listGoogleEventsInRange, pullIfStale } from "@/server/services/calendar-sync";
import { isOverdue, listItemsInRange, type ItemView } from "@/server/services/items";

export const metadata: Metadata = { title: "Calendar" };

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** Pills per month cell before "+N more". */
const CELL_LIMIT = 3;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function parts(date: LocalDate) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}
const fmt = (date: LocalDate, options: Intl.DateTimeFormatOptions) =>
  parts(date).toLocaleDateString("en-GB", { timeZone: "UTC", ...options });

function heading(view: CalendarView, date: LocalDate): string {
  if (view === "month") return fmt(date, { month: "long", year: "numeric" });
  const days = weekDays(date);
  const a = days[0]!;
  const b = days[6]!;
  const sameMonth = isSameMonth(a, b);
  return `${fmt(a, sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" })} – ${fmt(b, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })}`;
}

function href(view: CalendarView, date: LocalDate) {
  return `/calendar?view=${view}&date=${date}`;
}

export default async function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  await requireUserOrRedirect();
  const params = await searchParams;
  const view: CalendarView = first(params.view) === "week" ? "week" : "month";
  const now = new Date();
  const today = localDateOf(now);
  const dateParam = first(params.date);
  const date = isLocalDate(dateParam) ? dateParam : today;

  const range = visibleRange(view, date);
  const items = await listItemsInRange(range, { now });
  const external = await listGoogleEventsInRange(range);
  // Edits made in Google Calendar (if switched on) arrive after this response; the next load shows them.
  after(() => pullIfStale({ now: new Date() }));
  const byDay = groupByDay(items);
  const externalByDay = groupByDay(external);
  const overdue = (i: ItemView) => isOverdue(i, now);
  const viewProps = { date, today, byDay, externalByDay, overdue };

  return (
    <Page
      wide={view === "week"}
      title="Calendar"
      subtitle={heading(view, date)}
      actions={
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <nav aria-label="Move the calendar" className="flex items-center gap-1">
            <Link
              href={href(view, shiftView(view, date, -1))}
              aria-label={view === "month" ? "Previous month" : "Previous week"}
              className="flex size-8 items-center justify-center rounded-lg border hover:bg-muted"
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
            <Link
              href={href(view, today)}
              className="flex h-8 items-center rounded-lg border px-2.5 text-sm font-medium hover:bg-muted"
            >
              Today
            </Link>
            <Link
              href={href(view, shiftView(view, date, 1))}
              aria-label={view === "month" ? "Next month" : "Next week"}
              className="flex size-8 items-center justify-center rounded-lg border hover:bg-muted"
            >
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          </nav>
          <nav aria-label="Calendar view" className="inline-flex rounded-xl border bg-muted/50 p-1">
            {(["month", "week"] as const).map((v) => (
              <Link
                key={v}
                href={href(v, date)}
                aria-current={view === v ? "page" : undefined}
                className={cn(
                  "flex h-6 items-center rounded-lg px-2.5 text-sm font-medium text-muted-foreground capitalize transition-colors hover:text-foreground",
                  view === v && "bg-card text-foreground shadow-soft",
                )}
              >
                {v}
              </Link>
            ))}
          </nav>
        </div>
      }
    >
      {view === "month" ? (
        <MonthView {...viewProps} />
      ) : (
        <WeekView {...viewProps} />
      )}
    </Page>
  );
}

type ViewProps = {
  date: LocalDate;
  today: LocalDate;
  byDay: Map<LocalDate, ItemView[]>;
  externalByDay: Map<LocalDate, ExternalEvent[]>;
  overdue: (item: ItemView) => boolean;
};

/** A day's items and greyed Google events in time order (all-day and carried-over first). */
function dayEntries(day: LocalDate, { byDay, externalByDay, overdue }: ViewProps): { key: string; node: ReactNode }[] {
  const items = (byDay.get(day) ?? []).map((item) => ({
    key: item.id,
    at: (item.dueAt ?? item.startAt)?.getTime() ?? 0,
    node: <CalendarPill key={item.id} item={item} day={day} overdue={overdue(item)} />,
  }));
  const external = (externalByDay.get(day) ?? []).map((event) => ({
    key: event.id,
    at: event.startAt.getTime(),
    node: <ExternalPill key={event.id} event={event} day={day} />,
  }));
  return [...items, ...external].sort((a, b) => a.at - b.at);
}

function DayNumber({ day, today, muted }: { day: LocalDate; today: LocalDate; muted?: boolean }) {
  return (
    <span
      className={cn(
        "tabular flex size-6 items-center justify-center rounded-full text-xs font-medium",
        muted && "text-muted-foreground/50",
        day === today && "bg-primary text-primary-foreground",
      )}
    >
      {Number(day.slice(8, 10))}
    </span>
  );
}

function MonthView(props: ViewProps) {
  const { date, today, byDay, externalByDay } = props;
  const weeks = monthGrid(date);
  const selected = byDay.get(date) ?? [];
  return (
    <div className="space-y-6">
      <div className="overflow-hidden rounded-2xl border bg-card shadow-soft">
        <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {WEEKDAY_LABELS.map((d) => (
            <div key={d} className="py-2">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {weeks.flat().map((day, i) => {
            const dayItems = byDay.get(day) ?? [];
            const dayExternal = externalByDay.get(day) ?? [];
            const entries = dayEntries(day, props);
            const inMonth = isSameMonth(day, date);
            const isSelected = day === date;
            return (
              <div
                key={day}
                className={cn(
                  "relative min-h-16 border-b p-1 md:min-h-28",
                  i % 7 !== 6 && "border-r",
                  !inMonth && "bg-muted/25",
                  isSelected && "bg-primary/5",
                )}
              >
                <Link
                  href={href("month", day)}
                  scroll={false}
                  aria-label={`${fmt(day, { weekday: "long", day: "numeric", month: "long" })}, ${dayItems.length} ${
                    dayItems.length === 1 ? "item" : "items"
                  }${dayExternal.length ? `, ${dayExternal.length} Google ${dayExternal.length === 1 ? "event" : "events"}` : ""}`}
                  aria-current={isSelected ? "date" : undefined}
                  className="flex flex-col items-center gap-1 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:items-start"
                >
                  <DayNumber day={day} today={today} muted={!inMonth} />
                  {/* Phone: dots only. */}
                  {entries.length ? (
                    <span className="flex gap-0.5 md:hidden" aria-hidden>
                      {dayItems.slice(0, 3).map((item) => (
                        <span
                          key={item.id}
                          className="size-1.5 rounded-full"
                          style={{
                            backgroundColor: item.area ? areaColorValue(item.area.color) : "var(--muted-foreground)",
                          }}
                        />
                      ))}
                      {dayItems.length < 3 && dayExternal.length ? (
                        <span className="size-1.5 rounded-full border border-muted-foreground/70" />
                      ) : null}
                    </span>
                  ) : null}
                </Link>
                {/* Desktop: pills. */}
                <div className="mt-1 hidden space-y-0.5 md:block">
                  {entries.slice(0, CELL_LIMIT).map((e) => e.node)}
                  {entries.length > CELL_LIMIT ? (
                    <Link
                      href={href("week", day)}
                      className="block px-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      +{entries.length - CELL_LIMIT} more
                    </Link>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <ItemGroup
        title={date === today ? "Today" : fmt(date, { weekday: "long", day: "numeric", month: "long" })}
        items={selected}
        empty="Nothing on this day."
      />
      <ExternalList events={externalByDay.get(date) ?? []} day={date} />
    </div>
  );
}

function WeekView(props: ViewProps) {
  const { date, today, byDay, externalByDay } = props;
  const days = weekDays(date);
  return (
    <>
      {/* Desktop: seven columns. */}
      <div className="hidden grid-cols-7 gap-2 md:grid">
        {days.map((day) => {
          const entries = dayEntries(day, props);
          return (
            <section
              key={day}
              aria-label={fmt(day, { weekday: "long", day: "numeric", month: "long" })}
              className={cn(
                "flex min-h-80 flex-col rounded-2xl border bg-card p-2 shadow-soft",
                day === today && "border-primary/50",
              )}
            >
              <h2 className="mb-2 flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground uppercase">
                {fmt(day, { weekday: "short" })}
                <DayNumber day={day} today={today} />
              </h2>
              <div className="space-y-1">
                {entries.map((e) => e.node)}
                {entries.length === 0 ? <p className="px-1.5 text-xs text-muted-foreground/60">—</p> : null}
              </div>
            </section>
          );
        })}
      </div>
      {/* Phone: an agenda, day by day. */}
      <div className="space-y-6 md:hidden">
        {days.map((day) => (
          <div key={day}>
            <ItemGroup
            title={day === today ? `Today · ${fmt(day, { weekday: "short", day: "numeric" })}` : fmt(day, { weekday: "long", day: "numeric", month: "short" })}
            items={byDay.get(day) ?? []}
            empty="Nothing planned."
            />
            <ExternalList events={externalByDay.get(day) ?? []} day={day} />
          </div>
        ))}
      </div>
    </>
  );
}
