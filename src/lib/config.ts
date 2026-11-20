/** The app's name lives here only, so renaming it is a one-line change. */
export const APP_NAME = "Orbit";
export const APP_DESCRIPTION = "Tasks, deadlines and events in one calm place.";
export const APP_TIMEZONE = "Asia/Kolkata";

/** The MCP endpoint's path; its full URL is the OAuth `resource` (docs/API.md → MCP). */
export const MCP_PATH = "/api/mcp";

/**
 * Origins allowed to identify themselves as OAuth clients with a Client ID Metadata
 * Document (CIMD). Claude's apps publish theirs on these; anything else is refused before
 * Orbit even fetches the document. Add an origin here to allow another MCP client.
 */
export const MCP_CLIENT_ORIGINS = ["https://claude.ai", "https://claude.com"];
