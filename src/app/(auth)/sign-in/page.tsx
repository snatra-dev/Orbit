import type { Metadata } from "next";
import { Logo } from "@/components/logo";
import { APP_DESCRIPTION, APP_NAME } from "@/lib/config";
import { SignInButton } from "./sign-in-button";

export const metadata: Metadata = { title: "Sign in" };

/** Messages for the `?error=` codes Better Auth (or our own redirects) send back. */
function errorMessage(code: string | undefined): string | null {
  if (!code) return null;
  if (code === "signed_out") return "Your session has ended. Sign in again to continue.";
  if (code === "access_denied") return "Sign-in was cancelled.";
  return "That Google account isn't allowed to use this app.";
}

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { error } = await searchParams;
  const message = errorMessage(Array.isArray(error) ? error[0] : error);

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4">
      {/* Soft accent glow behind the card. */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 size-[36rem] -translate-x-1/2 -translate-y-[60%] rounded-full bg-primary/20 blur-[120px]"
      />

      <div className="relative w-full max-w-sm rounded-3xl border bg-card/80 p-8 text-center shadow-soft backdrop-blur-xl">
        <Logo className="mx-auto size-12" />
        <h1 className="mt-5 font-heading text-2xl font-semibold tracking-tight">{APP_NAME}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{APP_DESCRIPTION}</p>

        <div className="mt-8">
          <SignInButton />
        </div>

        {message ? (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {message}
          </p>
        ) : null}

        <p className="mt-6 text-xs text-muted-foreground">
          Private app. Only approved accounts can sign in.
        </p>
      </div>
    </main>
  );
}
