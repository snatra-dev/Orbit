"use client";

import { CircleAlert, Link2Off, Mail, Plus, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { ScanButton } from "@/components/inbox/scan-button";
import { Button } from "@/components/ui/button";
import {
  addGmailFilterAction,
  disconnectGmailAction,
  removeGmailFilterAction,
  setGmailDigestAction,
  setGmailScanHoursAction,
  setLlmExtractorAction,
} from "@/server/actions/inbox";
import { Switch } from "./switch";
import type { ActionResult } from "@/server/actions/items";

type Filter = { id: string; kind: "allow" | "block"; matchType: "sender" | "domain" | "keyword"; value: string };

export type GmailSettingsProps = {
  configured: boolean;
  connection: { googleEmail: string; status: "ok" | "needs_reconnect"; lastSyncAt: string | null; lastError: string | null } | null;
  calendarEmail: string | null;
  scanHours: number;
  digest: boolean;
  /** Null when the AI extractor isn't configured in the environment. */
  ai: { enabled: boolean; used: number; cap: number } | null;
  filters: Filter[];
  result: string | null;
};

const RESULTS: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Gmail connected. Looking through the past week now; new dates will appear in the Review inbox." },
  denied: { ok: false, text: "Connection cancelled on Google's screen." },
  missing_scopes: { ok: false, text: "Some permissions were unticked on Google's screen. Connect again and leave them all ticked." },
  expired: { ok: false, text: "That sign-in took too long or came from another tab. Please try again." },
  api_disabled: { ok: false, text: "Google refused: the Gmail API is probably not enabled in the project (docs/GOOGLE_SETUP.md, step 3)." },
  not_configured: { ok: false, text: "The Google keys aren't in .env.local yet (docs/GOOGLE_SETUP.md, step 4)." },
  error: { ok: false, text: "Connecting to Gmail failed. Check the server log, then try again." },
};

const MATCH_LABEL = { sender: "From address", domain: "From domain", keyword: "Contains words" } as const;
const PLACEHOLDER = { sender: "prof@pilani.bits-pilani.ac.in", domain: "bits-pilani.ac.in", keyword: "newsletter" } as const;

const fieldClass =
  "h-9 rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function when(iso: string | null) {
  if (!iso) return "not yet";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

export function GmailSettings({ configured, connection, calendarEmail, scanHours, digest, ai, filters, result }: GmailSettingsProps) {
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<{ kind: Filter["kind"]; matchType: Filter["matchType"]; value: string }>({
    kind: "allow",
    matchType: "domain",
    value: "",
  });

  useEffect(() => {
    if (!result) return;
    const message = RESULTS[result];
    if (message) (message.ok ? toast.success : toast.error)(message.text, { id: "gmail-result", duration: 10_000 });
    const url = new URL(window.location.href);
    url.searchParams.delete("gmail");
    window.history.replaceState(null, "", url);
  }, [result]);

  function act<T>(fn: () => Promise<ActionResult<T>>, success?: string) {
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) toast.error(res.error);
      else if (success) toast.success(success);
    });
  }

  if (!configured) {
    return (
      <p className="text-sm text-muted-foreground">
        Not set up yet. Gmail uses the same Google project as Calendar: follow{" "}
        <code className="rounded bg-muted px-1">docs/GOOGLE_SETUP.md</code>, then restart the app.
      </p>
    );
  }

  if (!connection) {
    return (
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Orbit reads new mail (read-only) every few hours, looks for deadlines and events, and lists them in the Review
          inbox. Nothing is added until you approve it.
        </p>
        <Button asChild>
          <a href="/api/google/connect?purpose=gmail">
            <Mail /> Connect Gmail
          </a>
        </Button>
        {calendarEmail ? <p className="text-xs text-muted-foreground">Pick {calendarEmail} on Google&apos;s screen to use the same account as Calendar.</p> : null}
      </div>
    );
  }

  const broken = connection.status === "needs_reconnect";
  const allow = filters.filter((f) => f.kind === "allow");
  const block = filters.filter((f) => f.kind === "block");

  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 font-medium">
            {broken ? <CircleAlert className="size-4 text-destructive" aria-hidden /> : <Mail className="size-4 text-primary" aria-hidden />}
            {broken ? "Needs reconnecting" : "Connected"} as <span className="truncate">{connection.googleEmail}</span>
          </p>
          <p className="text-muted-foreground">
            Last scan <span className="tabular-nums">{when(connection.lastSyncAt)}</span> ·{" "}
            <Link href="/inbox" className="text-foreground underline-offset-2 hover:underline">
              Review inbox
            </Link>
          </p>
          {broken && connection.lastError ? <p className="text-destructive">{connection.lastError}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {broken ? (
            <Button asChild>
              <a href="/api/google/connect?purpose=gmail">
                <RefreshCw /> Reconnect
              </a>
            </Button>
          ) : (
            <ScanButton />
          )}
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => {
              if (window.confirm("Disconnect Gmail? Orbit stops reading new mail. Suggestions already in the inbox stay.")) act(disconnectGmailAction, "Gmail disconnected");
            }}
          >
            <Link2Off /> Disconnect
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <label htmlFor="scan-hours" className="font-medium">
          Check new mail every
        </label>
        <select
          id="scan-hours"
          className={fieldClass}
          defaultValue={scanHours}
          disabled={pending}
          onChange={(e) => act(() => setGmailScanHoursAction(Number(e.target.value)), "Saved")}
        >
          {[1, 2, 4, 6, 12, 24].map((h) => (
            <option key={h} value={h}>
              {h === 1 ? "hour" : `${h} hours`}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-start justify-between gap-4 border-t pt-4">
        <div>
          <p className="font-medium">Email me a digest</p>
          <p className="text-muted-foreground">After a scan finds something: every new date, its source and the exact sentence, with a link to the Review inbox.</p>
        </div>
        <Switch checked={digest} label="Email me a digest" disabled={pending} onChange={(on) => act(() => setGmailDigestAction(on), on ? "Digest on" : "Digest off")} />
      </div>

      {ai ? (
        <div className="flex items-start justify-between gap-4 border-t pt-4">
          <div>
            <p className="font-medium">AI extractor (Claude Haiku)</p>
            <p className="text-muted-foreground">
              Better at unusual wording; costs a little per email. Up to {ai.cap} emails a day, then the free extractor takes over.
              Today: <span className="tabular-nums">{ai.used}</span> of {ai.cap}.
            </p>
          </div>
          <Switch checked={ai.enabled} label="AI extractor" disabled={pending} onChange={(on) => act(() => setLlmExtractorAction(on), on ? "AI extractor on" : "AI extractor off")} />
        </div>
      ) : null}

      <div className="space-y-3 border-t pt-4">
        <div>
          <p className="font-medium">Which mail to read</p>
          <p className="text-muted-foreground">
            By default every email except Gmail&apos;s Promotions, Social and Forums tabs. Add <b>Only read</b> rules to focus
            on college and club mail; <b>Ignore</b> rules always win.
          </p>
        </div>
        {[
          { title: "Only read", list: allow, empty: "Everything (no rules)" },
          { title: "Ignore", list: block, empty: "Nothing" },
        ].map(({ title, list, empty }) => (
          <div key={title}>
            <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</p>
            {list.length ? (
              <ul className="flex flex-wrap gap-1.5">
                {list.map((f) => (
                  <li key={f.id} className="inline-flex items-center gap-1 rounded-lg border bg-muted/40 py-0.5 pr-0.5 pl-2 text-xs">
                    <span className="text-muted-foreground">{MATCH_LABEL[f.matchType]}:</span> {f.value}
                    <button
                      type="button"
                      aria-label={`Remove ${f.value}`}
                      className="rounded p-1 hover:bg-muted"
                      disabled={pending}
                      onClick={() => act(() => removeGmailFilterAction(f.id))}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">{empty}</p>
            )}
          </div>
        ))}
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.value.trim()) return;
            startTransition(async () => {
              const res = await addGmailFilterAction(draft);
              if (res.ok) setDraft({ ...draft, value: "" });
              else toast.error(res.error);
            });
          }}
        >
          <select aria-label="Rule" className={fieldClass} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Filter["kind"] })}>
            <option value="allow">Only read</option>
            <option value="block">Ignore</option>
          </select>
          <select
            aria-label="Match"
            className={fieldClass}
            value={draft.matchType}
            onChange={(e) => setDraft({ ...draft, matchType: e.target.value as Filter["matchType"] })}
          >
            <option value="domain">From domain</option>
            <option value="sender">From address</option>
            <option value="keyword">Contains words</option>
          </select>
          <input
            aria-label="Value"
            className={`${fieldClass} min-w-0 flex-1`}
            placeholder={PLACEHOLDER[draft.matchType]}
            value={draft.value}
            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          />
          <Button type="submit" variant="outline" disabled={pending || !draft.value.trim()}>
            <Plus /> Add rule
          </Button>
        </form>
      </div>
    </div>
  );
}
