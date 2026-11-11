import {
  Briefcase,
  ClipboardList,
  Folder,
  GraduationCap,
  PartyPopper,
  PenTool,
  Rocket,
  Trophy,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * Icons an area can use, keyed by the lucide name stored in `areas.icon`.
 * An explicit map keeps the bundle small; Settings (Phase 2) offers these as choices.
 */
export const AREA_ICONS: Record<string, LucideIcon> = {
  "graduation-cap": GraduationCap,
  users: Users,
  briefcase: Briefcase,
  trophy: Trophy,
  "party-popper": PartyPopper,
  rocket: Rocket,
  "pen-tool": PenTool,
  "clipboard-list": ClipboardList,
  folder: Folder,
};

export const AREA_COLORS = [
  "blue",
  "violet",
  "teal",
  "orange",
  "pink",
  "amber",
  "cyan",
  "slate",
  "green",
  "red",
] as const;

/** `areas.color` is a token name or, later, a custom hex value. */
export function areaColorValue(color: string): string {
  return (AREA_COLORS as readonly string[]).includes(color) ? `var(--area-${color})` : color;
}

export function AreaIcon({
  icon,
  color,
  className,
}: {
  icon: string;
  color: string;
  className?: string;
}) {
  const Icon = AREA_ICONS[icon] ?? Folder;
  return <Icon aria-hidden className={className} style={{ color: areaColorValue(color) }} />;
}
