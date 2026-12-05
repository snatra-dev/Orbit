import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { AREA_COLORS, AREA_ICONS } from "@/components/area-icon";
import * as schema from "@/server/db/schema";
import { DEFAULT_AREAS } from "@/server/db/seed-data";

const tables = (Object.values(schema) as unknown[]).filter(
  (value): value is PgTable => value instanceof PgTable,
);

describe("database schema", () => {
  it("includes the auth and core tables", () => {
    const names = tables.map((t) => getTableConfig(t).name).sort();
    expect(names).toEqual(["account", "api_tokens", "areas", "calendar_suggestions", "candidates", "emails", "gmail_filters", "google_connections", "item_tags", "items", "jwks", "llm_usage", "oauth_access_token", "oauth_client", "oauth_client_assertion", "oauth_client_resource", "oauth_consent", "oauth_refresh_token", "oauth_resource", "push_subscriptions", "reminder_log", "reminder_runs", "session", "settings", "subtasks", "tags", "user", "verification"]);
  });

  // Defence in depth: with RLS on and no policies, Supabase's public API returns nothing.
  it.each(tables.map((t) => [getTableConfig(t).name, t] as const))(
    "has row level security enabled on %s",
    (_name, table) => {
      expect(getTableConfig(table).enableRLS).toBe(true);
    },
  );
});

describe("default areas", () => {
  it("has the eight areas from the brief with unique slugs", () => {
    expect(DEFAULT_AREAS).toHaveLength(8);
    expect(new Set(DEFAULT_AREAS.map((a) => a.slug)).size).toBe(8);
  });

  it("only uses icons and colours the UI knows how to draw", () => {
    for (const area of DEFAULT_AREAS) {
      expect(AREA_ICONS, area.name).toHaveProperty(area.icon);
      expect(AREA_COLORS, area.name).toContain(area.color);
    }
  });
});
