import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Page } from "@/components/page";
import { InstallAppButton } from "@/components/pwa/install-button";
import { AreasEditor } from "@/components/settings/areas-editor";
import { ThemeToggle } from "@/components/theme-toggle";
import { requireUserOrRedirect } from "@/server/auth";
import { listArchivedAreas, listAreas } from "@/server/services/areas";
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

const pick = ({ id, name, slug, color, icon }: { id: string; name: string; slug: string; color: string; icon: string }) => ({
  id,
  name,
  slug,
  color,
  icon,
});

export default async function SettingsPage() {
  const user = await requireUserOrRedirect();
  const [areas, archived] = await Promise.all([listAreas(), listArchivedAreas()]);

  return (
    <Page title="Settings">
      <div className="space-y-4">
        <Section title="Appearance" description="Remembered on this device.">
          <ThemeToggle />
        </Section>

        <Section
          title="Areas"
          description="Rename, recolour and reorder. The #tag is what you type in quick add. Archiving hides an area; its items keep it."
        >
          <AreasEditor areas={areas.map(pick)} archived={archived.map(pick)} />
        </Section>

        <Section title="Install" description="Use it like an app: its own window, home-screen icon, and (from Phase 5) notifications.">
          <InstallAppButton />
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
