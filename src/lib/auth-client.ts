"use client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

/**
 * oauthProviderClient: when Claude's connect flow sends you to /sign-in (or /oauth/consent),
 * it carries the signed OAuth request along with sign-in and consent calls, so the
 * authorization resumes afterwards.
 */
export const authClient = createAuthClient({ plugins: [oauthProviderClient()] });
