import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Logo } from "@/components/logo";
import { APP_NAME } from "@/lib/config";
import { auth, getUser } from "@/server/auth";
import { ConsentButtons } from "./consent-buttons";

export const metadata: Metadata = { title: "Allow access" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** What each requested scope means, in plain words. Unknown scopes are listed as-is. */
const SCOPE_TEXT: Record<string, string> = {
  openid: "Know it's you",
  profile: "See your name",
  email: "See your email address",
  offline_access: "Stay connected until you disconnect it",
};

/**
 * OAuth consent (Claude's custom connector → Orbit). Better Auth sends the user here with a
 * signed copy of the authorization request; Allow/Deny post it back (ConsentButtons).
 * Only a signed-in, allowlisted user ever sees this page.
 */
export default async function ConsentPage({ searchParams }: PageProps<"/oauth/consent">) {
  const user = await getUser();
  if (!user) redirect("/sign-in?error=signed_out");

  const params = await searchParams;
  const clientId = first(params.client_id);
  const scopes = (first(params.scope) ?? "").split(" ").filter(Boolean);

  let client: { client_name?: string; client_uri?: string } | null = null;
  if (clientId) {
    try {
      client = (await auth().api.getOAuthClientPublic({
        query: { client_id: clientId },
        headers: await headers(),
      })) as { client_name?: string; client_uri?: string };
    } catch {
      client = null;
    }
  }

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4">
      <div
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 size-[36rem] -translate-x-1/2 -translate-y-[60%] rounded-full bg-primary/20 blur-[120px]"
      />
      <div className="relative w-full max-w-sm rounded-3xl border bg-card/80 p-8 shadow-soft backdrop-blur-xl">
        <Logo className="mx-auto size-12" />
        {client ? (
          <>
            <h1 className="mt-5 text-center font-heading text-xl font-semibold tracking-tight">
              Allow {client.client_name ?? "this app"} to use {APP_NAME}?
            </h1>
            {client.client_uri ? (
              <p className="mt-1 text-center text-xs text-muted-foreground">{new URL(client.client_uri).host}</p>
            ) : null}
            <p className="mt-5 text-sm">It will be able to:</p>
            <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
              <li>• Read, add, change, complete and delete your tasks and events</li>
              <li>• Change their reminders</li>
              {scopes.map((s) => (
                <li key={s}>• {SCOPE_TEXT[s] ?? s}</li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted-foreground">
              Signed in as {user.email}. You can disconnect it any time in Settings → Claude.
            </p>
            <ConsentButtons />
          </>
        ) : (
          <p role="alert" className="mt-5 text-center text-sm text-destructive">
            This request isn&apos;t valid any more. Start connecting again from the app you came from.
          </p>
        )}
      </div>
    </main>
  );
}
