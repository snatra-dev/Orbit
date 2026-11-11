"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-4">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.300-2.100 3.500-5.200 3.500-8.700Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.200 0 6-1.100 8-2.900l-3.900-3c-1.100.7-2.500 1.200-4.100 1.200-3.100 0-5.800-2.100-6.700-5H1.300v3.100A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.300 14.300a7.200 7.200 0 0 1 0-4.600V6.600H1.300a12 12 0 0 0 0 10.800l4-3.100Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.800c1.800 0 3.300.6 4.600 1.800L20 3.100A12 12 0 0 0 1.300 6.600l4 3.100c.9-2.900 3.600-4.900 6.700-4.900Z"
      />
    </svg>
  );
}

export function SignInButton() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signIn() {
    setPending(true);
    setFailed(false);
    const { error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: "/today",
      errorCallbackURL: "/sign-in",
    });
    // On success the browser is already leaving for Google; only failures land here.
    if (error) {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <>
      <Button
        size="lg"
        variant="outline"
        className="h-11 w-full gap-2.5 rounded-xl text-sm"
        disabled={pending}
        onClick={signIn}
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <GoogleMark />}
        Continue with Google
      </Button>
      {failed ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Couldn&apos;t start sign-in. Check the server is configured and try again.
        </p>
      ) : null}
    </>
  );
}
