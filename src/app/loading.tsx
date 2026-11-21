import { Logo } from "@/components/logo";

/**
 * Shown while the app shell (sidebar, inbox count, connections) loads. Without it nothing is
 * painted until every query finishes, and an installed PWA sits on its splash screen meanwhile.
 */
export default function Loading() {
  return (
    <div className="flex min-h-dvh items-center justify-center" role="status" aria-label="Loading">
      <Logo className="size-10 animate-pulse motion-reduce:animate-none" />
    </div>
  );
}
