/** Default areas. `color` is a design-token name (globals.css `--area-<color>`), `icon` a lucide name. */
export const DEFAULT_AREAS = [
  { name: "Academics", slug: "academics", color: "blue", icon: "graduation-cap" },
  { name: "Clubs & Depts", slug: "clubs", color: "violet", icon: "users" },
  { name: "Internships", slug: "internships", color: "teal", icon: "briefcase" },
  { name: "Hackathons & Competitions", slug: "hackathons", color: "orange", icon: "trophy" },
  { name: "Events", slug: "events", color: "pink", icon: "party-popper" },
  { name: "Entrepreneurship", slug: "entrepreneurship", color: "amber", icon: "rocket" },
  { name: "Freelance & Content", slug: "freelance", color: "cyan", icon: "pen-tool" },
  { name: "Admin & Personal", slug: "admin", color: "slate", icon: "clipboard-list" },
] as const;
