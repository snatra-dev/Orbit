import {
  BookOpen,
  Briefcase,
  Camera,
  ClipboardList,
  Code,
  Dumbbell,
  FlaskConical,
  Folder,
  Globe,
  GraduationCap,
  Heart,
  Music,
  PartyPopper,
  PenTool,
  Rocket,
  Trophy,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { AREA_COLORS, type AREA_ICON_NAMES } from "@/lib/areas";

/** The components for AREA_ICON_NAMES (src/lib/areas.ts). An explicit map keeps the bundle small. */
export const AREA_ICONS: Record<(typeof AREA_ICON_NAMES)[number], LucideIcon> = {
  "graduation-cap": GraduationCap,
  "book-open": BookOpen,
  "flask-conical": FlaskConical,
  code: Code,
  users: Users,
  briefcase: Briefcase,
  trophy: Trophy,
  "party-popper": PartyPopper,
  rocket: Rocket,
  "pen-tool": PenTool,
  camera: Camera,
  music: Music,
  dumbbell: Dumbbell,
  heart: Heart,
  wallet: Wallet,
  globe: Globe,
  "clipboard-list": ClipboardList,
  folder: Folder,
};

export { AREA_COLORS };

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
  const Icon = AREA_ICONS[icon as keyof typeof AREA_ICONS] ?? Folder;
  return <Icon aria-hidden className={className} style={{ color: areaColorValue(color) }} />;
}
