import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AreaIcon } from "@/components/area-icon";
import { Page } from "@/components/page";
import { ThemeToggle } from "@/components/theme-toggle";
import { requireUserOrRedirect } from "@/server/auth";
import { listAreas } from "@/server/services/areas";
import { SignOutButton } from "./sign-out-button";

export const metadata: Metadata = { title: "Settings" };

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border bg-card p-5 shadow-soft sm:p-6">
      <h2 className="text-base font-medium">{title}</h2>
      {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export default async function SettingsPage() {
  const user = await requireUserOrRedirect();
  const areas = await listAreas();

  return (
    <Page title="Settings">
      <div className="space-y-4">
        <Section title="Appearance" description="Remembered on this device.">
          <ThemeToggle />
        </Section>

        <Section title="Areas" description="Editing, recolouring and reordering arrive in Phase 2.">
          <ul className="grid gap-2 sm:grid-cols-2">
            {areas.map((area) => (
              <li
                key={area.id}
                className="flex items-center gap-3 rounded-xl border bg-background/50 px-3 py-2.5 text-sm"
              >
                <AreaIcon icon={area.icon} color={area.color} className="size-4 shrink-0" />
                <span className="truncate">{area.name}</span>
                <code className="ml-auto font-mono text-xs text-muted-foreground">
                  #{area.slug}
                </code>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Account">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-sm text-muted-foreground">{user.email}</p>
            </div>
            <SignOutButton />
          </div>
        </Section>
      </div>
    </Page>
  );
}
