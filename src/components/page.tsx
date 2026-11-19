import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Standard page frame: title, optional subtitle and actions, then content. */
export function Page({
  title,
  subtitle,
  actions,
  wide,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Board-style pages use the full width. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`mx-auto w-full px-4 pt-6 pb-10 sm:px-8 sm:pt-10 ${wide ? "max-w-[110rem]" : "max-w-5xl"}`}
    >
      <header className="mb-8 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
            {title}
          </h1>
          {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {actions}
      </header>
      {children}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed px-6 py-16 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Icon className="size-6" aria-hidden />
      </div>
      <h2 className="text-base font-medium">{title}</h2>
      {children ? (
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">{children}</p>
      ) : null}
    </div>
  );
}
