import {
  CalendarDays,
  Inbox,
  Kanban,
  ListTodo,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon };

export const MAIN_NAV: NavItem[] = [
  { href: "/today", label: "Today", icon: Sun },
  { href: "/list", label: "List", icon: ListTodo },
  { href: "/board", label: "Board", icon: Kanban },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/inbox", label: "Inbox", icon: Inbox },
];

export const SETTINGS_NAV: NavItem = { href: "/settings", label: "Settings", icon: Settings };

/** Phone bottom bar: every view, plus Settings (six narrow columns fit a 360 px phone). */
export const MOBILE_NAV: NavItem[] = [...MAIN_NAV, SETTINGS_NAV];
