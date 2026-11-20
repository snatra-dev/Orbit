"use client";

import { Check, Copy, KeyRound, Link2Off, Plus, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createApiTokenAction, disconnectOAuthAppAction, revokeApiTokenAction } from "@/server/actions/claude";

export type ClaudeSettingsProps = {
  mcpUrl: string;
  /** Claude.ai reaches the app from Anthropic's servers, so it needs the deployed https address. */
  isPublic: boolean;
  apps: { id: string; name: string | null; host: string | null; connectedAt: string; lastUsedAt: string | null }[];
  tokens: { id: string; name: string; displayPrefix: string; lastUsedAt: string | null; createdAt: string }[];
  appName: string;
};

function day(iso: string | null) {
  if (!iso) return "never";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(iso),
  );
}

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code aria-label={label} className="min-w-0 flex-1 truncate rounded-lg border bg-muted/50 px-2.5 py-2 font-mono text-xs">
        {value}
      </code>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          await navigator.clipboard.writeText(value).catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

export function ClaudeSettings({ mcpUrl, isPublic, apps, tokens, appName }: ClaudeSettingsProps) {
  const [pending, startTransition] = useTransition();
  const [tokenName, setTokenName] = useState("");
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);

  const createToken = () =>
    startTransition(async () => {
      const res = await createApiTokenAction(tokenName || "Claude Code");
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setCreated({ name: res.data.name, token: res.data.token });
      setTokenName("");
    });

  return (
    <div className="space-y-6 text-sm">
      <div className="space-y-2">
        <p className="font-medium">Connector address</p>
        <CopyField value={mcpUrl} label="Connector address" />
        {isPublic ? (
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>
              In Claude (web, desktop or phone): <span className="text-foreground">Customize → Connectors → Add → Add custom connector</span>.
            </li>
            <li>Name it {appName}, paste the address above, click Add, then Connect.</li>
            <li>Sign in here if asked and press Allow. Claude can now read and manage your items.</li>
          </ol>
        ) : (
          <p className="text-muted-foreground">
            Claude.ai connects from Anthropic&apos;s servers, so it needs the deployed https address (Phase 8). Claude
            Code on this computer works now (below).
          </p>
        )}
      </div>

      <div className="space-y-2 border-t pt-4">
        <p className="font-medium">Claude Code</p>
        <p className="text-muted-foreground">Run in a terminal; Claude Code opens a browser to sign in and Allow:</p>
        <CopyField value={`claude mcp add --transport http ${appName.toLowerCase()} ${mcpUrl}`} label="Claude Code command" />
        <p className="text-muted-foreground">
          If signing in doesn&apos;t work there, use a personal token instead: add{" "}
          <code className="rounded bg-muted px-1">--header &quot;Authorization: Bearer &lt;token&gt;&quot;</code>.
        </p>
      </div>

      <div className="space-y-2 border-t pt-4">
        <p className="font-medium">Connected apps</p>
        {apps.length === 0 ? (
          <p className="text-muted-foreground">None yet.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {apps.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{a.name ?? "Unnamed app"}</span>
                  <span className="block text-xs text-muted-foreground">
                    {a.host ? `${a.host} · ` : ""}connected {day(a.connectedAt)} · last refreshed {day(a.lastUsedAt)}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    if (!window.confirm(`Disconnect ${a.name ?? "this app"}? It loses access at once.`)) return;
                    startTransition(async () => {
                      const res = await disconnectOAuthAppAction(a.id);
                      if (res.ok) toast.success("Disconnected");
                      else toast.error(res.error);
                    });
                  }}
                >
                  <Link2Off /> Disconnect
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 border-t pt-4">
        <p className="font-medium">Personal tokens</p>
        <p className="text-muted-foreground">
          For Claude Code or scripts. A token gives full access to your items: keep it secret, revoke it if it leaks.
        </p>
        {created ? (
          <div role="status" className="space-y-2 rounded-xl border border-primary/40 bg-primary/5 p-3">
            <p>
              Token “{created.name}”. <span className="font-medium">Copy it now — it won&apos;t be shown again.</span>
            </p>
            <CopyField value={created.token} label="New token" />
            <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
              Done
            </Button>
          </div>
        ) : null}
        <div className="flex gap-2">
          <input
            aria-label="Token name"
            placeholder="Name, e.g. Claude Code laptop"
            value={tokenName}
            maxLength={60}
            onChange={(e) => setTokenName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && createToken()}
            className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <Button variant="outline" disabled={pending} onClick={createToken}>
            <Plus /> Create token
          </Button>
        </div>
        {tokens.length ? (
          <ul className="divide-y rounded-xl border">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-3 py-2">
                <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{t.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    <code>{t.displayPrefix}…</code> · created {day(t.createdAt)} · last used {day(t.lastUsedAt)}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Revoke ${t.name}`}
                  disabled={pending}
                  onClick={() => {
                    if (!window.confirm(`Revoke “${t.name}”? Anything using it stops working.`)) return;
                    startTransition(async () => {
                      const res = await revokeApiTokenAction(t.id);
                      if (res.ok) toast.success("Token revoked");
                      else toast.error(res.error);
                    });
                  }}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
