import { MOBILE_NAV } from "./nav";
import { NavLink } from "./nav-link";

/** Phone navigation: thumb-reachable, clear of the home indicator. */
export function BottomNav() {
  return (
    <nav
      aria-label="Main"
      className="glass pb-safe fixed inset-x-0 bottom-0 z-40 border-t md:hidden"
    >
      <ul className="mx-auto grid h-16 max-w-md grid-cols-5">
        {MOBILE_NAV.map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <NavLink
              href={href}
              className="flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors"
              activeClassName="text-primary"
            >
              <Icon className="size-5" aria-hidden />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
