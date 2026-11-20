"use client";

import { RefreshCw } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { scanGmailNowAction } from "@/server/actions/inbox";

/** "Scan now": reads new Gmail since the last scan. */
export function ScanButton({ variant = "outline" }: { variant?: "outline" | "default" }) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant={variant}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await scanGmailNowAction();
          if (!res.ok) toast.error(res.error);
          else if (res.data.found) toast.success(`${res.data.found} new date${res.data.found === 1 ? "" : "s"} found in ${res.data.read} email${res.data.read === 1 ? "" : "s"}`);
          else toast.success(res.data.messages ? `Read ${res.data.read} new email${res.data.read === 1 ? "" : "s"}; no dates found` : "No new email since the last scan");
        })
      }
    >
      <RefreshCw className={pending ? "animate-spin" : undefined} aria-hidden /> {pending ? "Scanning…" : "Scan now"}
    </Button>
  );
}
