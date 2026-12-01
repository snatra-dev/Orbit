/** The app's name lives here only, so renaming it is a one-line change. */
export const APP_NAME = "Orbit";
export const APP_DESCRIPTION = "Tasks, deadlines and events in one calm place.";
export const APP_TIMEZONE = "Asia/Kolkata";

/**
 * College mail domains (subdomains included). Gmail files most campus mail — course
 * announcements via Nalanda, exam and timetable notices — under Forums, a tab Orbit otherwise
 * skips as mailing-list noise, so mail from these senders is read from every tab.
 */
export const CAMPUS_DOMAINS = ["bits-pilani.ac.in"];

/** The MCP endpoint's path; its full URL is the OAuth `resource` (docs/API.md → MCP). */
export const MCP_PATH = "/api/mcp";

/**
 * Origins allowed to identify themselves as OAuth clients with a Client ID Metadata
 * Document (CIMD). Claude's apps publish theirs on these; anything else is refused before
 * Orbit even fetches the document. Add an origin here to allow another MCP client.
 */
export const MCP_CLIENT_ORIGINS = ["https://claude.ai", "https://claude.com"];
