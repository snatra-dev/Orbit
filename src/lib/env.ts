import "server-only";
import { z } from "zod";
import { parseAllowedEmails } from "./allowlist";

/**
 * The only place process.env is read. Server-only: never import from client code.
 * Validated lazily (first use) so lint/typecheck/tests don't need a .env.local.
 */
/** An optional value where `KEY=` (empty) in .env.local counts as not set. */
function optional<T extends z.ZodType>(inner: T) {
  return z.preprocess((v) => (v === "" ? undefined : v), inner.optional());
}

export const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Connections per server instance. 1 for the local PGlite test server (it can't multiplex). */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  BETTER_AUTH_URL: z.url(),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  /**
   * Phase 4: Google Calendar/Gmail access goes through a separate Personal-mode Google
   * project (docs/GOOGLE_SETUP.md). Optional so the app runs without the integration.
   */
  GOOGLE_INTEGRATION_CLIENT_ID: optional(z.string()),
  GOOGLE_INTEGRATION_CLIENT_SECRET: optional(z.string()),
  /**
   * Optional: a second Personal-mode project, owned by the account whose Gmail Orbit reads
   * (e.g. the college account). Personal-mode clients only accept the account that made them,
   * so a different Gmail account needs its own. Without these, Gmail uses the integration client.
   */
  GOOGLE_GMAIL_CLIENT_ID: optional(z.string()),
  GOOGLE_GMAIL_CLIENT_SECRET: optional(z.string()),
  /** 32 random bytes, base64. Encrypts stored Google refresh tokens. */
  ENCRYPTION_KEY: optional(
    z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 random bytes, base64-encoded"),
  ),
  /** Phase 5: shared secret the schedulers send as `Authorization: Bearer …` to /api/cron/tick. */
  CRON_SECRET: optional(z.string().min(32, "must be at least 32 characters")),
  /** Phase 5: web push keys (`npx web-push generate-vapid-keys`). Optional: push is off without them. */
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: optional(z.string()),
  VAPID_PRIVATE_KEY: optional(z.string()),
  /** Contact for push services: `mailto:you@example.com` or an https URL. */
  VAPID_SUBJECT: optional(z.string().regex(/^(mailto:|https:\/\/)/, "must start with mailto: or https://")),
  /** Phase 5b: optional Telegram bot from @BotFather, and the secret Telegram echoes on webhook calls. */
  TELEGRAM_BOT_TOKEN: optional(z.string().regex(/^\d+:[\w-]{30,}$/, "doesn't look like a bot token from @BotFather")),
  TELEGRAM_WEBHOOK_SECRET: optional(z.string().regex(/^[A-Za-z0-9_-]{16,256}$/, "use 16–256 letters, digits, _ or -")),
  /** Phase 7b: optional AI extractor for Gmail (off unless GMAIL_LLM_EXTRACTOR=1 and a key is set). */
  ANTHROPIC_API_KEY: optional(z.string()),
  GMAIL_LLM_EXTRACTOR: optional(z.enum(["0", "1"])),
  /** Emails per day the AI extractor may read; beyond that the free extractor takes over. */
  GMAIL_LLM_DAILY_CAP: z.coerce.number().int().min(0).max(1000).default(50),
  ALLOWED_EMAILS: z
    .string()
    .transform((raw) => parseAllowedEmails(raw))
    .refine((list) => list.length > 0, "list at least one email")
    .refine(
      (list) => list.every((e) => z.email().safeParse(e).success),
      "contains something that is not an email address",
    ),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `  ${i.path.join(".") || "(env)"}: ${i.message}`,
    );
    throw new Error(
      `Invalid environment variables (check .env.local against .env.example):\n${lines.join("\n")}`,
    );
  }
  return result.data;
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
