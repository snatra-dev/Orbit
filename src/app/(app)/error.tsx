"use client"; // Error boundaries must be Client Components

import { ErrorView } from "@/components/error-view";

/** Errors inside the app keep the sidebar/navigation; only the page area shows this. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorView error={error} retry={retry} />;
}
