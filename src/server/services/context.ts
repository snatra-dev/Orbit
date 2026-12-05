/** Passed to every service call. `now` makes services deterministic in tests. */
export type ServiceContext = {
  now: Date;
  source: "manual" | "claude" | "gmail" | "gcal";
};
