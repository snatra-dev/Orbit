/**
 * A short fade-and-rise between pages (templates re-mount on navigation; layouts don't).
 * Plain CSS (tw-animate-css), so content is visible even before JavaScript runs, and the
 * reduced-motion rule in globals.css switches it off.
 */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return <div className="animate-in fade-in-0 slide-in-from-bottom-2 duration-200 ease-out">{children}</div>;
}
