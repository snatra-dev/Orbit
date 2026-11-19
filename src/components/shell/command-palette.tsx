"use client";

import { CalendarClock, Keyboard, Moon, Plus, Repeat, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { useItemSheet } from "@/components/items/item-sheet";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { dateLabel } from "@/lib/format";
import { parseQuickAdd } from "@/lib/quick-add/parse";
import { quickAddAction, searchItemsAction } from "@/server/actions/items";
import type { AreaSummary, ItemView } from "@/server/services/items";
import { MAIN_NAV, SETTINGS_NAV } from "./nav";

type PaletteContextValue = { open: () => void };
const PaletteContext = createContext<PaletteContextValue | null>(null);

export function usePalette(): PaletteContextValue {
  const value = use(PaletteContext);
  if (!value) throw new Error("usePalette must be used inside CommandPaletteProvider");
  return value;
}

const NAV = [...MAIN_NAV, SETTINGS_NAV];
/** `g` then one of these keys jumps to a view. */
const GO_KEYS: Record<string, string> = { t: "/today", l: "/list", b: "/board", c: "/calendar", i: "/inbox", s: "/settings" };

export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["Ctrl", "K"], label: "Open the command palette (search, add, go to)" },
  { keys: ["N"], label: "New item (quick add in the palette)" },
  { keys: ["G", "T"], label: "Go to Today" },
  { keys: ["G", "L"], label: "Go to List" },
  { keys: ["G", "B"], label: "Go to Board" },
  { keys: ["G", "C"], label: "Go to Calendar" },
  { keys: ["G", "S"], label: "Go to Settings" },
  { keys: ["?"], label: "Show these shortcuts" },
  { keys: ["Esc"], label: "Close a dialog or panel" },
];

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * The command palette (Ctrl/⌘+K) and the app's single-key shortcuts. Shortcuts are
 * ignored while typing in a field or when a dialog/sheet is open.
 */
export function CommandPaletteProvider({ areas, children }: { areas: AreaSummary[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const router = useRouter();
  const pendingG = useRef<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector("[role=dialog]")) return;

      const key = e.key.toLowerCase();
      if (pendingG.current !== null) {
        window.clearTimeout(pendingG.current);
        pendingG.current = null;
        const href = GO_KEYS[key];
        if (href) {
          e.preventDefault();
          router.push(href);
        }
        return;
      }
      if (key === "g") {
        pendingG.current = window.setTimeout(() => (pendingG.current = null), 1200);
      } else if (key === "n") {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <PaletteContext value={{ open: () => setOpen(true) }}>
      {children}
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Command palette"
        description="Search items, add one, or jump to a view"
      >
        {open ? <Palette areas={areas} onClose={() => setOpen(false)} onHelp={() => setHelp(true)} /> : null}
      </CommandDialog>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Single keys work when you&apos;re not typing in a field.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y text-sm">
            {SHORTCUTS.map((s) => (
              <li key={s.label} className="flex items-center justify-between gap-4 py-2">
                <span>{s.label}</span>
                <span className="flex shrink-0 gap-1">
                  {s.keys.map((k) => (
                    <kbd key={k} className="rounded-md border bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {k}
                    </kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </PaletteContext>
  );
}

function Palette({ areas, onClose, onHelp }: { areas: AreaSummary[]; onClose: () => void; onHelp: () => void }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<ItemView[]>([]);
  const [adding, startAdding] = useTransition();
  const router = useRouter();
  const sheet = useItemSheet();
  const { resolvedTheme, setTheme } = useTheme();
  const query = text.trim();

  // Debounced search; stale responses are ignored.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      if (!query) {
        setResults([]);
        return;
      }
      const result = await searchItemsAction(query);
      if (live && result.ok) setResults(result.data);
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  // The highlighted row. Reset to the first row whenever the rows change, so Enter always
  // acts on what is shown first (cmdk keeps a stale selection when filtering is ours).
  const [selected, setSelected] = useState("");

  const preview = useMemo(
    () => (query ? parseQuickAdd(query, { now: new Date(), areaSlugs: areas.map((a) => a.slug) }) : null),
    [query, areas],
  );
  const previewWhen = preview ? dateLabel({ ...preview, status: "todo" }, new Date()) : null;

  const matches = (label: string) => !query || label.toLowerCase().includes(query.toLowerCase());
  const nav = NAV.filter((n) => matches(n.label) || matches(`go to ${n.label}`));
  const actions = [
    { id: "theme", label: resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme", icon: Moon },
    { id: "help", label: "Keyboard shortcuts", icon: Keyboard },
  ].filter((a) => matches(a.label));

  const add = () =>
    startAdding(async () => {
      const result = await quickAddAction(query);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      const { id, title } = result.data;
      toast.success(`Added “${title}”`, { action: { label: "Open", onClick: () => sheet.openById(id) } });
      onClose();
    });

  // With matching items, Enter should open the match, not add a duplicate: Add goes below them.
  const addGroup = preview?.title ? (
          <CommandGroup heading="Add">
            <CommandItem value="add" onSelect={add} disabled={adding}>
              <Plus className="text-primary" aria-hidden />
              <span className="min-w-0 truncate">
                Add “<span className="font-medium">{preview.title}</span>”
              </span>
              <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                {preview.rrule ? <Repeat className="size-3" aria-label="Repeats" /> : null}
                {previewWhen ? (
                  <span className="tabular inline-flex items-center gap-1">
                    <CalendarClock className="size-3" aria-hidden />
                    {previewWhen.text}
                  </span>
                ) : null}
              </span>
            </CommandItem>
          </CommandGroup>
  ) : null;

  // Typing a view's name ("board") means go there, not add an item called "board".
  const navFirst = Boolean(query) && nav.some((n) => n.label.toLowerCase().startsWith(query.toLowerCase()));
  const addEarly = !results.length && !navFirst;
  const firstValue = results.length
    ? `item-${results[0]!.id}`
    : preview?.title && !navFirst
      ? "add"
      : nav[0]
        ? `nav-${nav[0].href}`
        : actions[0]
          ? `action-${actions[0].id}`
          : "";
  const rowsKey = `${query}|${results.map((r) => r.id).join(",")}`;
  const [lastRowsKey, setLastRowsKey] = useState(rowsKey);
  if (rowsKey !== lastRowsKey) {
    setLastRowsKey(rowsKey);
    setSelected(firstValue);
  }

  return (
    <Command shouldFilter={false} loop value={selected || firstValue} onValueChange={setSelected}>
      <CommandInput
        value={text}
        onValueChange={setText}
        placeholder="Search, add “Quiz fri 9am #academics”, or go to…"
        aria-label="Search or add"
      />
      <CommandList className="max-h-[min(24rem,60dvh)]">
        <CommandEmpty>Nothing found.</CommandEmpty>
        {addEarly ? addGroup : null}
        {results.length ? (
          <CommandGroup heading="Items">
            {results.map((item) => {
              const label = dateLabel(item, new Date());
              return (
                <CommandItem
                  key={item.id}
                  value={`item-${item.id}`}
                  onSelect={() => {
                    onClose();
                    sheet.open(item);
                  }}
                >
                  <Search aria-hidden />
                  <span
                    className={
                      item.status === "done" || item.status === "dropped"
                        ? "min-w-0 truncate text-muted-foreground line-through"
                        : "min-w-0 truncate"
                    }
                  >
                    {item.title}
                  </span>
                  {label ? <CommandShortcut className="tabular">{label.text}</CommandShortcut> : null}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ) : null}
        {!addEarly && !navFirst ? addGroup : null}
        {nav.length ? (
          <CommandGroup heading="Go to">
            {nav.map(({ href, label, icon: Icon }) => {
              const key = Object.entries(GO_KEYS).find(([, h]) => h === href)?.[0];
              return (
                <CommandItem
                  key={href}
                  value={`nav-${href}`}
                  onSelect={() => {
                    onClose();
                    router.push(href);
                  }}
                >
                  <Icon aria-hidden />
                  {label}
                  {key ? <CommandShortcut>G {key.toUpperCase()}</CommandShortcut> : null}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ) : null}
        {navFirst ? addGroup : null}
        {actions.length ? (
          <CommandGroup heading="Actions">
            {actions.map(({ id, label, icon: Icon }) => (
              <CommandItem
                key={id}
                value={`action-${id}`}
                onSelect={() => {
                  onClose();
                  if (id === "theme") setTheme(resolvedTheme === "dark" ? "light" : "dark");
                  else onHelp();
                }}
              >
                <Icon aria-hidden />
                {label}
                {id === "help" ? <CommandShortcut>?</CommandShortcut> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
    </Command>
  );
}
