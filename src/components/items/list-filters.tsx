"use client";

import { Search, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { cn } from "@/lib/utils";

type AreaOption = { slug: string; name: string };

const selectClass =
  "h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border bg-muted/50 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-7 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
            value === o.value && "bg-card text-foreground shadow-soft",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Filters live in the URL, so a filtered list can be bookmarked and survives a reload. */
export function ListFilters({ areas }: { areas: AreaOption[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [, startTransition] = useTransition();
  const [query, setQuery] = useState(params.get("q") ?? "");

  const update = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  // Debounced search.
  useEffect(() => {
    if ((params.get("q") ?? "") === query) return;
    const timer = setTimeout(() => update("q", query.trim() || null), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run when the text changes
  }, [query]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-48 flex-1">
        <span className="sr-only">Search</span>
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search titles and notes"
          className={cn(selectClass, "w-full pr-8 pl-8")}
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery("")}
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        ) : null}
      </label>

      <select
        aria-label="Area"
        className={selectClass}
        value={params.get("area") ?? ""}
        onChange={(e) => update("area", e.target.value || null)}
      >
        <option value="">All areas</option>
        {areas.map((a) => (
          <option key={a.slug} value={a.slug}>
            {a.name}
          </option>
        ))}
      </select>

      <Segmented
        label="Status"
        value={params.get("status") ?? "open"}
        onChange={(v) => update("status", v === "open" ? null : v)}
        options={[
          { value: "open", label: "Open" },
          { value: "done", label: "Done" },
          { value: "all", label: "All" },
        ]}
      />
      <Segmented
        label="Group by"
        value={params.get("group") ?? "horizon"}
        onChange={(v) => update("group", v === "horizon" ? null : v)}
        options={[
          { value: "horizon", label: "When" },
          { value: "area", label: "Area" },
        ]}
      />
    </div>
  );
}
