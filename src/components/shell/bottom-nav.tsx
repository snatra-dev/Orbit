import { MOBILE_NAV } from "./nav";
import { NavLink } from "./nav-link";

/** Phone navigation: thumb-reachable, clear of the home indicator. */
export function BottomNav({ inboxCount = 0 }: { inboxCount?: number }) {
  return (
    <nav
      aria-label="Main"
      className="glass pb-safe fixed inset-x-0 bottom-0 z-40 border-t md:hidden"
    >
      <ul className="mx-auto grid h-16 max-w-md grid-cols-6">
        {MOBILE_NAV.map(({ href, label, icon: Icon }) => {
          const count = href === "/inbox" ? inboxCount : 0;
          return (
            <li key={href}>
              <NavLink
                href={href}
                className="flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors"
                activeClassName="text-primary"
              >
                <span className="relative">
                  <Icon className="size-5" aria-hidden />
                  {count ? (
                    <span
                      className="tabular absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-foreground"
                      aria-label={`${count} waiting`}
                    >
                      {count > 99 ? "99+" : count}
                    </span>
                  ) : null}
                </span>
                {label}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
