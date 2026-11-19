"use client";

import { Download, Share } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

/** Chrome's install prompt event (not in the DOM typings). */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const standaloneQuery = "(display-mode: standalone)";
function useInstalled(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(standaloneQuery);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(standaloneQuery).matches,
    () => false,
  );
}

const isIos = () => typeof navigator !== "undefined" && /iphone|ipad|ipod/i.test(navigator.userAgent);

/** Settings → "Install app": Chrome/Edge show their install dialog; iOS gets instructions. */
export function InstallAppButton() {
  const installed = useInstalled();
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios] = useState(isIos);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault(); // keep it for our button instead of Chrome's mini-bar
      setPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setPrompt(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) return <p className="text-sm text-muted-foreground">Installed — you&apos;re using the app.</p>;

  if (prompt) {
    return (
      <Button
        onClick={async () => {
          await prompt.prompt();
          await prompt.userChoice;
          setPrompt(null);
        }}
      >
        <Download aria-hidden />
        Install app
      </Button>
    );
  }

  return (
    <p className="text-sm leading-relaxed text-muted-foreground">
      {ios ? (
        <>
          In Safari, tap <Share className="inline size-4 align-text-bottom" aria-label="Share" /> then “Add to Home
          Screen”.
        </>
      ) : (
        <>
          In Chrome on Android, open the ⋮ menu and choose “Install app” (or “Add to Home screen”). On a laptop, use
          the install icon at the right of the address bar.
        </>
      )}
    </p>
  );
}
