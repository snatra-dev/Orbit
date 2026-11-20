import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { NotFoundError } from "../errors";

/**
 * Apps connected to Orbit through OAuth (Claude's connector): one consent per app. Disconnect
 * revokes its refresh tokens and removes the consent; the MCP route also refuses access
 * tokens whose app has no consent, so it stops at once.
 */

const { oauthConsent, oauthClient, oauthRefreshToken } = schema;

export async function listConnectedApps(userId: string) {
  return db()
    .select({
      id: oauthConsent.id,
      clientId: oauthConsent.clientId,
      name: oauthClient.name,
      uri: oauthClient.uri,
      connectedAt: oauthConsent.createdAt,
      lastUsedAt: sql<Date | null>`(select max(${oauthRefreshToken.createdAt}) from ${oauthRefreshToken} where ${oauthRefreshToken.clientId} = ${oauthConsent.clientId} and ${oauthRefreshToken.userId} = ${oauthConsent.userId})`,
    })
    .from(oauthConsent)
    .leftJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(eq(oauthConsent.userId, userId))
    .orderBy(desc(oauthConsent.createdAt));
}

export async function hasConsent(userId: string, clientId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)))
    .limit(1);
  return Boolean(row);
}

export async function disconnectApp(consentId: string, userId: string) {
  const [consent] = await db()
    .select()
    .from(oauthConsent)
    .where(and(eq(oauthConsent.id, consentId), eq(oauthConsent.userId, userId)));
  if (!consent) throw new NotFoundError("That app isn't connected");
  await db()
    .update(oauthRefreshToken)
    .set({ revoked: new Date() })
    .where(and(eq(oauthRefreshToken.clientId, consent.clientId), eq(oauthRefreshToken.userId, userId), isNull(oauthRefreshToken.revoked)));
  await db().delete(oauthConsent).where(eq(oauthConsent.id, consentId));
}
