"use client"; // Replaces the root layout when it fails, so it brings its own <html>/<body>.

import { ErrorView } from "@/components/error-view";
import "./globals.css";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-background text-foreground antialiased">
        <ErrorView error={error} retry={retry} />
      </body>
    </html>
  );
}
