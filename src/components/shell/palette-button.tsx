"use client";

import { Search } from "lucide-react";
import { usePalette } from "./command-palette";

/** Sidebar entry point for the command palette (also Ctrl/⌘+K). */
export function PaletteButton() {
  const palette = usePalette();
  return (
    <button
      type="button"
      onClick={palette.open}
      className="mb-3 flex h-9 w-full items-center gap-2.5 rounded-lg border border-sidebar-border bg-background/50 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
    >
      <Search className="size-4 shrink-0" aria-hidden />
      <span className="flex-1 text-left">Search or add…</span>
      <kbd className="rounded border bg-muted px-1 font-mono text-[10px]">Ctrl K</kbd>
    </button>
  );
}
