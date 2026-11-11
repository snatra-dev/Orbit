import { TZDate } from "@date-fns/tz";
import { APP_TIMEZONE } from "./config";

/**
 * All "what day/hour is it" logic goes through this module (see CLAUDE.md → Timezone).
 * Callers pass `now` in, so services and tests stay deterministic.
 */
export function inAppZone(now: Date): TZDate {
  return new TZDate(now.getTime(), APP_TIMEZONE);
}
