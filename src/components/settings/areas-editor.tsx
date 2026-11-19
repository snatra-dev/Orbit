"use client";

import { Archive, ArrowDown, ArrowUp, Plus, RotateCcw } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { AREA_ICONS, AreaIcon, areaColorValue } from "@/components/area-icon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AREA_COLORS, AREA_ICON_NAMES, slugify } from "@/lib/areas";
import { cn } from "@/lib/utils";
import {
  archiveAreaAction,
  createAreaAction,
  moveAreaAction,
  restoreAreaAction,
  updateAreaAction,
} from "@/server/actions/areas";
import type { ActionResult } from "@/server/actions/items";

type AreaRow = { id: string; name: string; slug: string; color: string; icon: string };
type Color = (typeof AREA_COLORS)[number];
type IconName = (typeof AREA_ICON_NAMES)[number];

const inputClass =
  "h-8 min-w-0 rounded-md border border-transparent bg-transparent px-2 text-sm outline-none hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Colour + icon picker in one small menu. */
function Appearance({
  color,
  icon,
  label,
  onChange,
}: {
  color: string;
  icon: string;
  label: string;
  onChange: (patch: { color?: Color; icon?: IconName }) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Colour and icon for ${label}`}
        className="flex size-8 shrink-0 items-center justify-center rounded-lg border hover:bg-muted"
      >
        <AreaIcon icon={icon} color={color} className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 p-2">
        <DropdownMenuLabel className="px-1 text-xs text-muted-foreground">Colour</DropdownMenuLabel>
        <div className="grid grid-cols-5 gap-1.5 p-1">
          {AREA_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              aria-pressed={c === color}
              onClick={() => onChange({ color: c })}
              className={cn(
                "h-7 rounded-md ring-offset-2 ring-offset-popover transition-shadow",
                c === color && "ring-2 ring-ring",
              )}
              style={{ backgroundColor: areaColorValue(c) }}
            />
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="px-1 text-xs text-muted-foreground">Icon</DropdownMenuLabel>
        <div className="grid grid-cols-6 gap-1 p-1">
          {AREA_ICON_NAMES.map((name) => {
            const Icon = AREA_ICONS[name];
            return (
              <button
                key={name}
                type="button"
                aria-label={name.replace(/-/g, " ")}
                aria-pressed={name === icon}
                onClick={() => onChange({ icon: name })}
                className={cn(
                  "flex h-8 items-center justify-center rounded-md hover:bg-muted",
                  name === icon && "bg-muted ring-1 ring-ring",
                )}
              >
                <Icon className="size-4" style={{ color: areaColorValue(color) }} aria-hidden />
              </button>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Settings → Areas: rename, change #tag, colour and icon, reorder, archive, add. */
export function AreasEditor({ areas, archived }: { areas: AreaRow[]; archived: AreaRow[] }) {
  const [, startTransition] = useTransition();
  const [draft, setDraft] = useState("");

  const run = (call: () => Promise<ActionResult<unknown>>, success?: string, undo?: () => Promise<ActionResult<unknown>>) =>
    startTransition(async () => {
      const result = await call();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (success) {
        toast(success, undo ? { action: { label: "Undo", onClick: () => void undo() }, duration: 8000 } : undefined);
      }
    });

  const add = () => {
    const name = draft.trim();
    if (!name) return;
    run(() => createAreaAction({ name }), `Added “${name}” · use #${slugify(name)} in quick add`);
    setDraft("");
  };

  return (
    <div className="space-y-4">
      <ul className="space-y-1">
        {areas.map((area, i) => (
          // Keyed on the saved values so inputs reset to what the server stored.
          <li
            key={`${area.id}:${area.name}:${area.slug}`}
            className="group flex items-center gap-1.5 rounded-xl border bg-background/50 px-2 py-1.5"
          >
            <Appearance
              color={area.color}
              icon={area.icon}
              label={area.name}
              onChange={(patch) => run(() => updateAreaAction({ id: area.id, ...patch }))}
            />
            <input
              aria-label={`Name of ${area.name}`}
              defaultValue={area.name}
              maxLength={40}
              className={cn(inputClass, "flex-1 font-medium")}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== area.name) run(() => updateAreaAction({ id: area.id, name }), "Renamed");
                else e.target.value = area.name;
              }}
            />
            <label className="flex items-center font-mono text-xs text-muted-foreground">
              #
              <input
                aria-label={`Quick-add tag for ${area.name}`}
                defaultValue={area.slug}
                maxLength={30}
                className={cn(inputClass, "w-24 px-1 font-mono text-xs sm:w-32")}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                onBlur={(e) => {
                  const slug = e.target.value.trim().toLowerCase();
                  if (slug && slug !== area.slug) run(() => updateAreaAction({ id: area.id, slug }), `Now #${slug}`);
                  else e.target.value = area.slug;
                }}
              />
            </label>
            <span className="flex shrink-0 items-center">
              <button
                type="button"
                aria-label={`Move ${area.name} up`}
                disabled={i === 0}
                onClick={() => run(() => moveAreaAction(area.id, "up"))}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
              >
                <ArrowUp className="size-3.5" aria-hidden />
              </button>
              <button
                type="button"
                aria-label={`Move ${area.name} down`}
                disabled={i === areas.length - 1}
                onClick={() => run(() => moveAreaAction(area.id, "down"))}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
              >
                <ArrowDown className="size-3.5" aria-hidden />
              </button>
              <button
                type="button"
                aria-label={`Archive ${area.name}`}
                title="Archive (its items keep it)"
                onClick={() =>
                  run(() => archiveAreaAction(area.id), `Archived “${area.name}”`, () => restoreAreaAction(area.id))
                }
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Archive className="size-3.5" aria-hidden />
              </button>
            </span>
          </li>
        ))}
      </ul>

      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          aria-label="New area name"
          placeholder="New area, e.g. Research"
          value={draft}
          maxLength={40}
          onChange={(e) => setDraft(e.target.value)}
          className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        />
        <Button type="submit" variant="outline" disabled={!draft.trim()}>
          <Plus aria-hidden />
          Add area
        </Button>
      </form>

      {archived.length ? (
        <div className="space-y-1.5">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Archived</h3>
          <ul className="flex flex-wrap gap-2">
            {archived.map((area) => (
              <li key={area.id}>
                <button
                  type="button"
                  onClick={() => run(() => restoreAreaAction(area.id), `Restored “${area.name}”`)}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <AreaIcon icon={area.icon} color={area.color} className="size-3.5" />
                  {area.name}
                  <RotateCcw className="size-3" aria-label="Restore" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
