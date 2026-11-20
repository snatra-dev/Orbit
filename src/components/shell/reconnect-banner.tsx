import { CircleAlert } from "lucide-react";

/** Shown on every page while Google has stopped accepting Orbit's access. */
export function ReconnectBanner({ email, purpose = "calendar" }: { email: string; purpose?: "calendar" | "gmail" }) {
  const service = purpose === "gmail" ? "Gmail" : "Google Calendar";
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm sm:px-6"
    >
      <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
      <span className="min-w-0 flex-1">
        {service} stopped syncing for <span className="font-medium">{email}</span>.{" "}
        {purpose === "gmail" ? "New email isn't being checked until you reconnect." : "Your items are safe and will catch up once you reconnect."}
      </span>
      {/* A plain link: the connect flow is a full-page redirect to Google. */}
      <a
        href={purpose === "gmail" ? "/api/google/connect?purpose=gmail" : "/api/google/connect"}
        className="rounded-md bg-destructive px-3 py-1 text-xs font-medium text-white hover:bg-destructive/90"
      >
        Reconnect Google
      </a>
    </div>
  );
}
