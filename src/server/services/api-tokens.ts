import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";

/**
 * Personal access tokens for /api/mcp (`Authorization: Bearer orbit_…`): a fallback to the
 * OAuth connector, e.g. for Claude Code or scripts. Only the SHA-256 hash is stored; the
 * token itself is shown once when created.
 */

const { apiTokens } = schema;
export const TOKEN_PREFIX = "orbit_";
const USE_STAMP_MS = 60_000;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createApiToken(input: { name: string }) {
  const parsed = z.object({ name: z.string().trim().min(1, "Give the token a name").max(60) }).safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Give the token a name");
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const [row] = await db()
    .insert(apiTokens)
    .values({ name: parsed.data.name, tokenHash: hash(token), displayPrefix: token.slice(0, 12) })
    .returning({ id: apiTokens.id, name: apiTokens.name, createdAt: apiTokens.createdAt });
  return { ...row!, token };
}

/** The live token row for a presented token, or null. Stamps last use (at most once a minute). */
export async function verifyApiToken(token: string) {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
  const [row] = await db()
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, hash(token)), isNull(apiTokens.revokedAt)));
  if (!row) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > USE_STAMP_MS) {
    await db().update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id));
  }
  return row;
}

export async function listApiTokens() {
  return db()
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      displayPrefix: apiTokens.displayPrefix,
      lastUsedAt: apiTokens.lastUsedAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(isNull(apiTokens.revokedAt))
    .orderBy(desc(apiTokens.createdAt));
}

export async function revokeApiToken(id: string) {
  const [row] = await db()
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, id), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  if (!row) throw new NotFoundError("That token doesn't exist or was already revoked");
}
