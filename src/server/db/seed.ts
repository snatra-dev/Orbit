/**
 * Seeds the default areas and the single settings row. Safe to run repeatedly:
 * existing rows (matched by slug / id) are left untouched.
 * Run with `npm run db:seed`.
 */
import { db, schema } from "./index";
import { DEFAULT_AREAS } from "./seed-data";

async function main() {
  const insertedAreas = await db()
    .insert(schema.areas)
    .values(DEFAULT_AREAS.map((area, i) => ({ ...area, sortOrder: i })))
    .onConflictDoNothing({ target: schema.areas.slug })
    .returning({ slug: schema.areas.slug });

  const insertedSettings = await db()
    .insert(schema.settings)
    .values({ id: 1 })
    .onConflictDoNothing({ target: schema.settings.id })
    .returning({ id: schema.settings.id });

  console.log(
    `Seed done: ${insertedAreas.length} area(s) added, settings row ${
      insertedSettings.length ? "created" : "already present"
    }.`,
  );
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
