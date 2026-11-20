"use client";

import { ExternalLink, Link2Off, RefreshCw, Send } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/server/actions/items";
import {
  checkTelegramLinkAction,
  registerTelegramWebhookAction,
  sendTestTelegramAction,
  setTelegramChannelAction,
  startTelegramLinkAction,
  unlinkTelegramAction,
} from "@/server/actions/reminders";
import { Switch } from "./switch";

export type TelegramSettingsProps = {
  configured: boolean;
  linked: boolean;
  enabled: boolean;
  /** https deployment with a webhook secret: Telegram can call us. */
  webhookPossible: boolean;
};

export function TelegramSettings({ configured, linked, enabled, webhookPossible }: TelegramSettingsProps) {
  const [pending, startTransition] = useTransition();
  const [link, setLink] = useState<{ code: string; bot: string; link: string } | null>(null);

  function act<T>(fn: () => Promise<ActionResult<T>>, success?: (data: T) => string | null) {
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) toast.error(res.error);
      else {
        const msg = success?.(res.data);
        if (msg) toast.success(msg);
      }
    });
  }

  if (!configured) {
    return (
      <p className="text-sm text-muted-foreground">
        Optional backup channel, very reliable on Android. To use it, create a bot with @BotFather and add its token to{" "}
        <code className="rounded bg-muted px-1">.env.local</code> (<code className="rounded bg-muted px-1">docs/SETUP.md</code>,
        Phase 5b).
      </p>
    );
  }

  if (!linked) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">Link your Telegram so the daily reminder arrives there as well.</p>
        {link ? (
          <div className="space-y-3 rounded-xl bg-muted/50 p-3">
            <p>
              Open your bot <span className="font-medium">@{link.bot}</span> and send:
            </p>
            <p className="font-mono text-lg tracking-widest">/start {link.code}</p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <a href={link.link} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open in Telegram
                </a>
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  act(checkTelegramLinkAction, (d) => (d.linked ? "Telegram linked" : "Not received yet. Send the code, then try again."))
                }
              >
                <RefreshCw /> I&apos;ve sent it
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">The code works for 15 minutes.</p>
          </div>
        ) : (
          <Button
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const res = await startTelegramLinkAction();
                if (res.ok) setLink(res.data);
                else toast.error(res.error);
              })
            }
          >
            <Send /> Link Telegram
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="text-sm">
          <p className="font-medium">Daily reminder on Telegram</p>
          <p className="text-muted-foreground">Linked. Single-item reminders have Mark done and Snooze buttons.</p>
        </div>
        <Switch
          checked={enabled}
          label="Daily reminder on Telegram"
          disabled={pending}
          onChange={(on) => act(() => setTelegramChannelAction(on), () => (on ? "Telegram on" : "Telegram off"))}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {webhookPossible ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => act(registerTelegramWebhookAction, () => "Telegram will now reach this app directly")}
          >
            Connect buttons (webhook)
          </Button>
        ) : null}
        <Button variant="outline" size="sm" disabled={pending} onClick={() => act(sendTestTelegramAction, () => "Sent")}>
          <Send /> Send test message
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={() => {
            if (window.confirm("Unlink Telegram? Reminders stop going there.")) act(unlinkTelegramAction, () => "Telegram unlinked");
          }}
        >
          <Link2Off /> Unlink
        </Button>
      </div>
    </div>
  );
}
