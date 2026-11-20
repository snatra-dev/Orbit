import { Compass } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-4 text-center">
      <Compass className="size-10 text-primary" aria-hidden />
      <h1 className="mt-4 font-heading text-xl font-semibold">Nothing here</h1>
      <p className="mt-2 text-sm text-muted-foreground">That page doesn&apos;t exist (or the link is out of date).</p>
      <Button asChild className="mt-6">
        <Link href="/today">Go to Today</Link>
      </Button>
    </main>
  );
}
