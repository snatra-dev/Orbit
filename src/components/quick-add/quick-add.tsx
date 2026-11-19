"use client";

import { format } from "date-fns";
import { CalendarClock, CornerDownLeft, Flag, Hash, Loader2, Plus, Repeat } from "lucide-react";
import { describeRecurrence, parseRRule } from "@/lib/recurrence";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { areaColorValue } from "@/components/area-icon";
import { parseQuickAdd } from "@/lib/quick-add/parse";
import { inAppZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { quickAddAction } from "@/server/actions/items";
import type { AreaSummary } from "@/server/services/items";

function whenText(at: Date, allDay: boolean, end: Date | null) {
  const local = inAppZone(at);
  const day = format(local, "EEE d MMM");
  if (allDay) return day;
  const endText = end ? `–${format(inAppZone(end), "HH:mm")}` : "";
  return `${day}, ${format(local, "HH:mm")}${endText}`;
}

function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Natural-language add bar. The preview is parsed in the browser as you type; the server
 * parses the same text again (with its own clock) when you press Enter.
 */
export function QuickAdd({
  areas,
  autoFocus,
  onAdded,
}: {
  areas: AreaSummary[];
  autoFocus?: boolean;
  onAdded?: () => void;
}) {
  const [text, setText] = useState("");
  // Adds in flight. The field clears at once so several items can be typed back to back.
  const [inFlight, setInFlight] = useState(0);
  const pending = inFlight > 0;
  const inputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(
    () =>
      text.trim()
        ? parseQuickAdd(text, { now: new Date(), areaSlugs: areas.map((a) => a.slug) })
        : null,
    [text, areas],
  );
  const area = areas.find((a) => a.slug === parsed?.areaSlug);
  const when = parsed?.dueAt ?? parsed?.startAt ?? null;

  const submit = async () => {
    const value = text;
    if (!value.trim() || !parsed?.title) return;
    setText("");
    setInFlight((n) => n + 1);
    if (onAdded) onAdded();
    else inputRef.current?.focus();
    try {
      const result = await quickAddAction(value);
      if (!result.ok) {
        toast.error(result.error);
        // Give the text back (unless something new has been typed since).
        setText((current) => current || value);
        return;
      }
      toast.success(`Added “${result.data.title}”`);
    } finally {
      setInFlight((n) => n - 1);
    }
  };

  return (
    <div className="rounded-2xl border bg-card shadow-soft transition-shadow focus-within:shadow-glow">
      <form
        className="flex items-center gap-2 px-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Plus className="size-4 shrink-0 text-primary" aria-hidden />
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus={autoFocus}
          aria-label="Quick add"
          placeholder="Add a task… e.g. DBMS assignment due fri 11:59pm #academics p1"
          className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
          enterKeyHint="done"
        />
        <button
          type="submit"
          disabled={!parsed?.title}
          aria-label="Add"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <CornerDownLeft className="size-4" aria-hidden />
          )}
        </button>
      </form>

      {parsed ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t px-3 py-2" aria-live="polite">
          {parsed.title ? (
            <span className="mr-1 max-w-full truncate text-xs text-foreground">{parsed.title}</span>
          ) : (
            <span className="mr-1 text-xs text-muted-foreground">Needs a title</span>
          )}
          {parsed.type === "event" ? <Chip className="bg-accent text-accent-foreground">Event</Chip> : null}
          {when ? (
            <Chip className="bg-primary/10 text-primary">
              <CalendarClock className="size-3" aria-hidden />
              <span className="tabular">{whenText(when, parsed.allDay, parsed.endAt)}</span>
            </Chip>
          ) : null}
          {parsed.rrule ? (
            <Chip className="bg-primary/10 text-primary">
              <Repeat className="size-3" aria-hidden />
              {describeRecurrence(parseRRule(parsed.rrule))}
            </Chip>
          ) : null}
          {area ? (
            <Chip>
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ backgroundColor: areaColorValue(area.color) }}
              />
              {area.name}
            </Chip>
          ) : null}
          {parsed.priority ? (
            <Chip className={parsed.priority === 1 ? "bg-destructive/10 text-destructive" : undefined}>
              <Flag className="size-3" aria-hidden />P{parsed.priority}
            </Chip>
          ) : null}
          {parsed.tags.map((tag) => (
            <Chip key={tag}>
              <Hash className="size-3" aria-hidden />
              {tag}
            </Chip>
          ))}
        </div>
      ) : null}
    </div>
  );
}
