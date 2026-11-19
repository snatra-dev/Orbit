import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Loading placeholders that match each page's real layout, so nothing jumps when data lands. */

function PageFrame({ wide, children }: { wide?: boolean; children: React.ReactNode }) {
  return (
    <div
      aria-busy
      aria-label="Loading"
      className={cn("mx-auto w-full px-4 pt-6 pb-10 sm:px-8 sm:pt-10", wide ? "max-w-[110rem]" : "max-w-5xl")}
    >
      <div className="mb-8 space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-40" />
      </div>
      {children}
    </div>
  );
}

function RowSkeleton() {
  return (
    <div className="flex items-start gap-3 px-2 py-2.5">
      <Skeleton className="mt-0.5 size-5 rounded-full" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-3/5" />
        <Skeleton className="h-3 w-2/5" />
      </div>
      <Skeleton className="h-5 w-16" />
    </div>
  );
}

function GroupSkeleton({ rows }: { rows: number }) {
  return (
    <div className="space-y-1">
      <Skeleton className="mx-2 h-3 w-24" />
      {Array.from({ length: rows }, (_, i) => (
        <RowSkeleton key={i} />
      ))}
    </div>
  );
}

export function ListPageSkeleton({ countdowns }: { countdowns?: boolean }) {
  return (
    <PageFrame>
      <div className="space-y-8">
        <Skeleton className="h-12 w-full rounded-2xl" />
        {countdowns ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
        ) : null}
        <GroupSkeleton rows={3} />
        <GroupSkeleton rows={2} />
      </div>
    </PageFrame>
  );
}

export function BoardSkeleton() {
  return (
    <PageFrame wide>
      <div className="flex gap-3 overflow-hidden lg:grid lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="w-[82vw] max-w-80 shrink-0 space-y-2 rounded-2xl border p-2 sm:w-72 lg:w-auto lg:max-w-none">
            <Skeleton className="mx-2 mt-1 h-3 w-20" />
            {Array.from({ length: 3 - (i % 2) }, (_, j) => (
              <Skeleton key={j} className="h-20 rounded-xl" />
            ))}
          </div>
        ))}
      </div>
    </PageFrame>
  );
}

export function CalendarSkeleton() {
  return (
    <PageFrame>
      <div className="overflow-hidden rounded-2xl border">
        <Skeleton className="h-8 rounded-none" />
        <div className="grid grid-cols-7">
          {Array.from({ length: 35 }, (_, i) => (
            <div key={i} className="min-h-16 border-r border-b p-1 md:min-h-28">
              <Skeleton className="size-6 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </PageFrame>
  );
}
