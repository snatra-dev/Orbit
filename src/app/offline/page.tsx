import { WifiOff } from "lucide-react";
import type { Metadata } from "next";
import { Logo } from "@/components/logo";
import { APP_NAME } from "@/lib/config";
import { RetryButton } from "./retry-button";

export const metadata: Metadata = { title: "Offline" };

/**
 * Shown by the service worker when a page can't be loaded. Static and public (no data),
 * so it can be cached at install time.
 */
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-6 text-center">
      <Logo className="size-12" />
      <div className="space-y-2">
        <h1 className="flex items-center justify-center gap-2 text-xl font-semibold">
          <WifiOff className="size-5 text-muted-foreground" aria-hidden />
          You&apos;re offline
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          {APP_NAME} needs a connection to load your tasks. It will work again as soon as you&apos;re back
          online.
        </p>
      </div>
      <RetryButton />
    </main>
  );
}
