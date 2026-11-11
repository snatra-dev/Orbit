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

/** Phone bottom bar: the four views used most, plus Settings. Inbox joins in Phase 7. */
export const MOBILE_NAV: NavItem[] = [...MAIN_NAV.slice(0, 4), SETTINGS_NAV];
