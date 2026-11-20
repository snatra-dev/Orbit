import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Page } from "@/components/page";
import { InstallAppButton } from "@/components/pwa/install-button";
import { AreasEditor } from "@/components/settings/areas-editor";
import { ClaudeSettings } from "@/components/settings/claude-settings";
import { GmailSettings } from "@/components/settings/gmail-settings";
import { GoogleCalendarSettings } from "@/components/settings/google-calendar";
import { NotificationDevices } from "@/components/settings/notification-devices";
import { ReminderSettings } from "@/components/settings/reminder-settings";
import { TelegramSettings } from "@/components/settings/telegram-settings";
import { env } from "@/lib/env";
import { APP_NAME } from "@/lib/config";
import { ThemeToggle } from "@/components/theme-toggle";
import { mcpResource, requireUserOrRedirect } from "@/server/auth";
import { listApiTokens } from "@/server/services/api-tokens";
import { listConnectedApps } from "@/server/services/connected-apps";
import { listArchivedAreas, listAreas } from "@/server/services/areas";
import { countSyncFailures } from "@/server/services/calendar-sync";
import { listDevices } from "@/server/services/devices";
import { listGmailFilters } from "@/server/services/gmail";
import { isLlmAvailable, llmUsageToday } from "@/server/services/llm-extractor";
import { getConnection, isGoogleConfigured } from "@/server/services/google";
import { constantsOf, recentRuns } from "@/server/services/reminders";
import { getSettings } from "@/server/services/settings";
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

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const user = await requireUserOrRedirect();
  const [areas, archived, calendar, settings, failedItems, devices] = await Promise.all([
    listAreas(),
    listArchivedAreas(),
    getConnection("calendar"),
    getSettings(),
    countSyncFailures(),
    listDevices(),
  ]);
  const [apps, tokens] = [await listConnectedApps(user.id), await listApiTokens()];
  const gmail = await getConnection("gmail");
  const [lastRun] = await recentRuns(1);
  const gmailFilters = await listGmailFilters();
  const aiUsage = isLlmAvailable() ? await llmUsageToday(new Date()) : null;
  const e = env();
  const pushKey = e.NEXT_PUBLIC_VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY && e.VAPID_SUBJECT ? e.NEXT_PUBLIC_VAPID_PUBLIC_KEY : null;
  const params = await searchParams;
  const googleResult = params.google;
  const gmailResult = params.gmail;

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

        <Section
          title="Reminders"
          description="Once a day, spaced by how far away each deadline is. Change it per item in the item's panel."
        >
          <ReminderSettings
            reminderTime={settings.reminderTime}
            combined={settings.remindersCombined}
            channelPush={settings.channelPush}
            channelEmail={settings.channelEmail}
            gmailConnected={gmail?.status === "ok"}
            constants={constantsOf(settings)}
          />
          <p className="mt-4 border-t pt-4 text-xs text-muted-foreground">
            {lastRun
              ? `Last daily run: ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(lastRun.startedAt)} · ${lastRun.status === "done" ? "done" : lastRun.status === "failed" ? "failed, will retry" : "running"}${
                  lastRun.summary && typeof lastRun.summary.items === "number" ? ` · ${lastRun.summary.items} item${lastRun.summary.items === 1 ? "" : "s"}` : ""
                }${lastRun.summary && typeof lastRun.summary.note === "string" ? ` · ${lastRun.summary.note}` : ""}`
              : "No daily run yet. Once the scheduler is set up (docs/SETUP.md, Phase 5), the last run shows here."}
          </p>
        </Section>

        <Section title="Notifications" description="Each phone or laptop you want reminders on. Turn it on from that device.">
          <NotificationDevices
            publicKey={pushKey}
            devices={devices.map((d) => ({
              id: d.id,
              endpoint: d.endpoint,
              label: d.label,
              lastSuccessAt: d.lastSuccessAt?.toISOString() ?? null,
              failureCount: d.failureCount,
            }))}
          />
        </Section>

        <Section title="Telegram" description="Optional backup channel: the same daily reminder as a Telegram message.">
          <TelegramSettings
            configured={Boolean(e.TELEGRAM_BOT_TOKEN)}
            linked={Boolean(settings.telegramChatId)}
            enabled={settings.channelTelegram}
            webhookPossible={Boolean(e.TELEGRAM_WEBHOOK_SECRET) && e.BETTER_AUTH_URL.startsWith("https://")}
          />
        </Section>

        <Section
          title="Google Calendar"
          description="Dated items appear in your Google Calendar and follow every change."
        >
          <div id="google" className="scroll-mt-20">
            <GoogleCalendarSettings
              configured={isGoogleConfigured()}
              connection={
                calendar
                  ? {
                      googleEmail: calendar.googleEmail,
                      status: calendar.status,
                      calendarId: calendar.calendarId,
                      calendarName: calendar.calendarName,
                      lastSyncAt: calendar.lastSyncAt?.toISOString() ?? null,
                      lastError: calendar.lastError,
                    }
                  : null
              }
              popups={settings.gcalPopups}
              importChanges={settings.gcalImportEnabled}
              showOtherEvents={settings.showGcalEvents}
              failedItems={failedItems}
              result={typeof googleResult === "string" ? googleResult : null}
              appName={APP_NAME}
            />
          </div>
        </Section>

        <Section title="Gmail" description="Finds deadlines and events in your email and puts them in the Review inbox for you to check.">
          <div id="gmail" className="scroll-mt-20">
            <GmailSettings
              configured={isGoogleConfigured()}
              connection={
                gmail
                  ? {
                      googleEmail: gmail.googleEmail,
                      status: gmail.status,
                      lastSyncAt: gmail.lastSyncAt?.toISOString() ?? null,
                      lastError: gmail.lastError,
                    }
                  : null
              }
              calendarEmail={calendar?.googleEmail ?? null}
              scanHours={settings.gmailScanHours}
              digest={settings.gmailDigestEnabled}
              ai={aiUsage ? { enabled: settings.llmExtractorEnabled, ...aiUsage } : null}
              filters={gmailFilters}
              result={typeof gmailResult === "string" ? gmailResult : null}
            />
          </div>
        </Section>

        <Section title="Claude" description="Let Claude add and manage your items (MCP connector).">
          <div id="claude" className="scroll-mt-20">
            <ClaudeSettings
              mcpUrl={mcpResource()}
              isPublic={e.BETTER_AUTH_URL.startsWith("https://")}
              appName={APP_NAME}
              apps={apps.map((a) => ({
                id: a.id,
                name: a.name,
                host: a.uri ? new URL(a.uri).host : null,
                connectedAt: (a.connectedAt ?? new Date()).toISOString(),
                lastUsedAt: a.lastUsedAt ? new Date(a.lastUsedAt).toISOString() : null,
              }))}
              tokens={tokens.map((t) => ({
                id: t.id,
                name: t.name,
                displayPrefix: t.displayPrefix,
                lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
                createdAt: t.createdAt.toISOString(),
              }))}
            />
          </div>
        </Section>

        <Section title="Install" description="Use it like an app: its own window and home-screen icon.">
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
