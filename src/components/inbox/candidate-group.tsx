"use client";

import { CheckCheck, Loader2, Mail } from "lucide-react";
import { useCallback, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { CandidateEditInput } from "@/lib/validation/candidates";
import { approveCandidatesAction } from "@/server/actions/inbox";
import { CandidateCard, type AreaOption, type CandidateCardData, type CandidateGroupHooks, type ItemOption } from "./candidate-card";

/**
 * Several dates found in one email (a call for papers: abstract, full paper, results, the
 * event itself). Each card can be edited on its own; "Add all" adds every card still here,
 * each with the fields it shows (user, 2026-12-08). Cards approved or dismissed one by one
 * leave the group.
 */
export function CandidateGroup({ cards, areas, items }: { cards: CandidateCardData[]; areas: AreaOption[]; items: ItemOption[] }) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [allDone, setAllDone] = useState(false);
  const [pending, startTransition] = useTransition();
  const getters = useRef(new Map<string, () => CandidateEditInput | undefined>());
  const shown = cards.filter((c) => !gone.has(c.id));

  const onGone = useCallback(
    (id: string, isGone: boolean) =>
      setGone((prev) => {
        const next = new Set(prev);
        if (isGone) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  const hooks = useMemo<CandidateGroupHooks>(
    () => ({
      register: (id, get) => {
        if (get) getters.current.set(id, get);
        else getters.current.delete(id);
      },
      onGone,
    }),
    [onGone],
  );

  const addAll = () =>
    startTransition(async () => {
      const list = shown.map((c) => ({ id: c.id, edits: getters.current.get(c.id)?.() }));
      const res = await approveCandidatesAction(list);
      if (!res.ok) return void toast.error(res.error);
      setAllDone(true);
      toast.success(`Added ${res.data.length} item${res.data.length === 1 ? "" : "s"} from “${cards[0]!.emailSubject}”`);
    });

  if (allDone || shown.length === 0) return null;
  const subject = cards[0]!.emailSubject;
  const button = (
    <Button disabled={pending} onClick={addAll}>
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <CheckCheck aria-hidden />} Add all ({shown.length})
    </Button>
  );

  return (
    <section aria-label={`${shown.length} dates from “${subject}”`} className="rounded-3xl border border-dashed border-primary/30 bg-primary/[0.03] p-2 sm:p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-2 pt-1">
        <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
          <Mail className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            <span className="font-medium text-foreground">{shown.length} dates</span> from “{subject}”. Check or edit each one, then add them together.
          </span>
        </p>
        {button}
      </div>
      <ul className="space-y-3">
        {cards.map((c) => (
          <CandidateCard key={c.id} c={c} areas={areas} items={items} group={hooks} editing />
        ))}
      </ul>
      {shown.length > 2 ? <div className="flex justify-end px-2 pt-3">{button}</div> : null}
    </section>
  );
}
