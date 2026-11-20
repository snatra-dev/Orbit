"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

/** Posts the decision; the OAuth client plugin attaches the signed request from the URL. */
export function ConsentButtons() {
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [failed, setFailed] = useState(false);

  async function decide(accept: boolean) {
    setPending(accept ? "allow" : "deny");
    setFailed(false);
    const { data, error } = await authClient.$fetch<{ redirect?: boolean; url?: string }>("/oauth2/consent", {
      method: "POST",
      body: { accept },
    });
    if (error || !data?.url) {
      setFailed(true);
      setPending(null);
      return;
    }
    window.location.assign(data.url);
  }

  return (
    <div className="mt-6 space-y-3">
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" disabled={pending !== null} onClick={() => decide(false)}>
          {pending === "deny" ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Deny
        </Button>
        <Button className="flex-1" disabled={pending !== null} onClick={() => decide(true)}>
          {pending === "allow" ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Allow
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="text-center text-sm text-destructive">
          That didn&apos;t work; the request may have expired. Start connecting again.
        </p>
      ) : null}
    </div>
  );
}
