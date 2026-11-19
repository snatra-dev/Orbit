"use client";

import { ArrowDown, ArrowUp, Check, Plus, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  addSubtaskAction,
  deleteSubtaskAction,
  moveSubtaskAction,
  updateSubtaskAction,
  type ActionResult,
} from "@/server/actions/items";
import type { SubtaskView } from "@/server/services/items";

/** The item's steps. Each change saves at once (it isn't part of the form's Save). */
export function Checklist({ itemId, initial }: { itemId: string; initial: SubtaskView[] }) {
  const [steps, setSteps] = useState(initial);
  const [draft, setDraft] = useState("");
  const [, startTransition] = useTransition();

  const apply = (call: () => Promise<ActionResult<SubtaskView[]>>, optimistic?: SubtaskView[]) => {
    const before = steps;
    if (optimistic) setSteps(optimistic);
    startTransition(async () => {
      const result = await call();
      if (!result.ok) {
        toast.error(result.error);
        setSteps(before);
        return;
      }
      setSteps(result.data);
    });
  };

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setDraft("");
    apply(() => addSubtaskAction(itemId, title), [...steps, { id: `new-${steps.length}`, title, done: false }]);
  };

  const done = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-1">
      {steps.length ? (
        <p className="tabular text-xs text-muted-foreground">
          {done} of {steps.length} done
        </p>
      ) : null}
      <ul className="space-y-0.5">
        {steps.map((step, i) => (
          <li key={step.id} className="group flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-muted/50">
            <button
              type="button"
              role="checkbox"
              aria-checked={step.done}
              aria-label={`${step.done ? "Uncheck" : "Check"} “${step.title}”`}
              disabled={step.id.startsWith("new-")}
              onClick={() =>
                apply(
                  () => updateSubtaskAction(step.id, { done: !step.done }),
                  steps.map((s) => (s.id === step.id ? { ...s, done: !s.done } : s)),
                )
              }
              className={cn(
                "flex size-4.5 shrink-0 items-center justify-center rounded-md border-[1.5px] border-muted-foreground/40 transition-colors hover:border-primary",
                step.done && "border-primary bg-primary text-primary-foreground",
              )}
            >
              <Check className={cn("size-3", step.done ? "scale-100" : "scale-0")} strokeWidth={3} aria-hidden />
            </button>
            <input
              aria-label={`Step ${i + 1}`}
              defaultValue={step.title}
              maxLength={300}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => {
                const title = e.target.value.trim();
                if (!title || title === step.title || step.id.startsWith("new-")) {
                  e.target.value = step.title;
                  return;
                }
                apply(() => updateSubtaskAction(step.id, { title }));
              }}
              className={cn(
                "min-w-0 flex-1 bg-transparent text-sm outline-none",
                step.done && "text-muted-foreground line-through",
              )}
            />
            <span className="flex shrink-0 items-center opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
              <IconButton label="Move up" disabled={i === 0} onClick={() => apply(() => moveSubtaskAction(step.id, "up"))}>
                <ArrowUp className="size-3.5" aria-hidden />
              </IconButton>
              <IconButton
                label="Move down"
                disabled={i === steps.length - 1}
                onClick={() => apply(() => moveSubtaskAction(step.id, "down"))}
              >
                <ArrowDown className="size-3.5" aria-hidden />
              </IconButton>
              <IconButton
                label={`Remove “${step.title}”`}
                onClick={() => apply(() => deleteSubtaskAction(step.id), steps.filter((s) => s.id !== step.id))}
              >
                <X className="size-3.5" aria-hidden />
              </IconButton>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 px-1">
        <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          aria-label="Add a step"
          placeholder="Add a step…"
          value={draft}
          maxLength={300}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds a step instead of submitting the whole form.
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
          className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
        />
      </div>
    </div>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}
