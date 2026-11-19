"use client";

import { ExternalLink, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fieldClass } from "./item-form";

type Link = { url: string; label: string };

/** Links are saved with the rest of the form. */
export function LinksEditor({ links, onChange }: { links: Link[]; onChange: (links: Link[]) => void }) {
  const update = (i: number, patch: Partial<Link>) =>
    onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <div className="space-y-2">
      {links.map((link, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input
            aria-label={`Link ${i + 1} address`}
            type="url"
            inputMode="url"
            placeholder="https://…"
            className={cn(fieldClass, "min-w-0 flex-[3]")}
            value={link.url}
            onChange={(e) => update(i, { url: e.target.value })}
          />
          <input
            aria-label={`Link ${i + 1} label`}
            placeholder="Label"
            className={cn(fieldClass, "min-w-0 flex-[2]")}
            value={link.label}
            onChange={(e) => update(i, { label: e.target.value })}
          />
          {/^https?:\/\//.test(link.url) ? (
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${link.label || link.url}`}
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ExternalLink className="size-4" aria-hidden />
            </a>
          ) : null}
          <button
            type="button"
            aria-label={`Remove link ${i + 1}`}
            onClick={() => onChange(links.filter((_, j) => j !== i))}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ))}
      {links.length < 20 ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...links, { url: "", label: "" }])}>
          <Plus aria-hidden />
          Add link
        </Button>
      ) : null}
    </div>
  );
}
