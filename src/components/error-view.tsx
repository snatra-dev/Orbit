"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/**
 * Shared body of the error boundaries. Server errors arrive with a generic message and a
 * `digest` that matches the server log line, so that's what's shown (never the message,
 * which could leak details).
 */
export function ErrorView({ error, retry, homeHref = "/today" }: { error: unknown; retry: () => void; homeHref?: string }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center px-4 py-20 text-center">
      <TriangleAlert className="size-10 text-amber-500" aria-hidden />
      <h1 className="mt-4 font-heading text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        This page couldn&apos;t load. Your data is safe. Try again; if it keeps happening, check that the database is
        reachable.
      </p>
      {digest ? <p className="mt-2 font-mono text-xs text-muted-foreground">Error reference: {digest}</p> : null}
      <div className="mt-6 flex gap-2">
        <Button onClick={() => retry()}>
          <RotateCcw aria-hidden /> Try again
        </Button>
        <Button variant="outline" asChild>
          <Link href={homeHref}>Go to Today</Link>
        </Button>
      </div>
    </div>
  );
}
