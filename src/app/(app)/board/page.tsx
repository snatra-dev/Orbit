import type { Metadata } from "next";
import Link from "next/link";
import { Board, type BoardMode } from "@/components/board/board";
import { Page } from "@/components/page";
import { cn } from "@/lib/utils";
import { requireUserOrRedirect } from "@/server/auth";
import { listItems } from "@/server/services/items";

export const metadata: Metadata = { title: "Board" };

/** Finished items stay on the status board for this long. */
const DONE_DAYS = 14;

export default async function BoardPage({ searchParams }: PageProps<"/board">) {
  await requireUserOrRedirect();
  const by = (await searchParams).by;
  const mode: BoardMode = by === "status" ? "status" : "horizon";

  const now = new Date();
  const open = await listItems({ status: "open" }, { now });
  const done =
    mode === "status"
      ? await listItems(
          { status: "done", doneSince: new Date(now.getTime() - DONE_DAYS * 86_400_000) },
          { now },
        )
      : [];

  return (
    <Page
      wide
      title="Board"
      subtitle={mode === "horizon" ? "Drag a card to pin it to a horizon" : "Drag a card to change its status"}
      actions={
        <nav aria-label="Group board by" className="inline-flex shrink-0 rounded-xl border bg-muted/50 p-1">
          {(["horizon", "status"] as const).map((m) => (
            <Link
              key={m}
              href={m === "horizon" ? "/board" : "/board?by=status"}
              aria-current={mode === m ? "page" : undefined}
              className={cn(
                "flex h-7 items-center rounded-lg px-2.5 text-sm font-medium text-muted-foreground capitalize transition-colors hover:text-foreground",
                mode === m && "bg-card text-foreground shadow-soft",
              )}
            >
              {m === "horizon" ? "When" : "Status"}
            </Link>
          ))}
        </nav>
      }
    >
      <Board key={mode} mode={mode} items={[...open, ...done]} />
    </Page>
  );
}
