import Link from "next/link";
import { AreaIcon } from "@/components/area-icon";
import { Logo } from "@/components/logo";
import { APP_NAME } from "@/lib/config";
import type { Area } from "@/server/services/areas";
import { MAIN_NAV, SETTINGS_NAV, type NavItem } from "./nav";
import { NavLink } from "./nav-link";
import { PaletteButton } from "./palette-button";
import { UserMenu, type ShellUser } from "./user-menu";

const linkClass =
  "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
const activeClass = "bg-sidebar-accent text-sidebar-accent-foreground [&_svg]:text-primary";

function Item({ item, count }: { item: NavItem; count?: number }) {
  const Icon = item.icon;
  return (
    <li>
      <NavLink href={item.href} className={linkClass} activeClassName={activeClass}>
        <Icon className="size-4 shrink-0" aria-hidden />
        {item.label}
        {count ? (
          <span className="ml-auto rounded-full bg-primary/15 px-1.5 text-xs font-semibold text-primary tabular-nums" aria-label={`${count} waiting`}>
            {count}
          </span>
        ) : null}
      </NavLink>
    </li>
  );
}

/** Desktop navigation. Hidden below `md`, where the bottom bar takes over. */
export function Sidebar({ user, areas, inboxCount = 0 }: { user: ShellUser; areas: Area[]; inboxCount?: number }) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex">
      <Link
        href="/today"
        className="flex h-14 items-center gap-2.5 px-5 text-[15px] font-semibold tracking-tight"
      >
        <Logo />
        {APP_NAME}
      </Link>

      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 pb-3">
        <PaletteButton />
        <ul className="space-y-0.5">
          {MAIN_NAV.map((item) => (
            <Item key={item.href} item={item} count={item.href === "/inbox" ? inboxCount : undefined} />
          ))}
        </ul>

        <h2 className="mt-6 mb-1.5 px-2.5 text-xs font-medium tracking-wide text-muted-foreground/70 uppercase">
          Areas
        </h2>
        {areas.length > 0 ? (
          <ul className="space-y-0.5">
            {areas.map((area) => (
              <li key={area.id}>
                <Link href={`/list?area=${area.slug}`} className={linkClass}>
                  <AreaIcon icon={area.icon} color={area.color} className="size-4 shrink-0" />
                  <span className="truncate">{area.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-2.5 text-xs leading-relaxed text-muted-foreground">
            No areas yet. Run <code className="font-mono">npm run db:seed</code>.
          </p>
        )}
      </nav>

      <div className="space-y-1 border-t border-sidebar-border p-3">
        <ul>
          <Item item={SETTINGS_NAV} />
        </ul>
        <UserMenu user={user} />
      </div>
    </aside>
  );
}
