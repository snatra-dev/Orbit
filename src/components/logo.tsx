import { cn } from "@/lib/utils";

/** The Orbit mark: a planet with one satellite on a tilted ring. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden
      className={cn("size-7 text-primary", className)}
    >
      <ellipse
        cx="16"
        cy="16"
        rx="13"
        ry="6"
        transform="rotate(-28 16 16)"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
      <circle cx="16" cy="16" r="5" fill="currentColor" />
      <circle cx="26.6" cy="9.4" r="2.2" fill="currentColor" />
    </svg>
  );
}
