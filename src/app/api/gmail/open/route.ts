import { NextResponse, type NextRequest } from "next/server";
import { limitRequest } from "@/lib/rate-limit";
import { requireUser } from "@/server/auth";
import { NotFoundError, UnauthorizedError } from "@/server/errors";
import { gmailWebUrl } from "@/server/services/gmail";

/**
 * "Open in Gmail": `?m=<gmail message id>` (All mail, items added from an email) or
 * `?s=<suggestion id>` (Suggestions, items approved from one). Reads the email's Message-ID
 * from Gmail and redirects to a Gmail search for it, which opens exactly that email.
 */
export async function GET(request: NextRequest) {
  const limited = limitRequest(request, "gmail-open", 60);
  if (limited) return limited;
  const params = request.nextUrl.searchParams;
  const message = params.get("m");
  const suggestion = params.get("s");
  try {
    await requireUser();
    if (suggestion && !/^[0-9a-f-]{36}$/i.test(suggestion)) return NextResponse.json({ error: "bad request" }, { status: 400 });
    if (!suggestion && !(message && /^[0-9a-zA-Z_-]{1,64}$/.test(message))) return NextResponse.json({ error: "bad request" }, { status: 400 });
    const url = await gmailWebUrl(suggestion ? { suggestion } : { message: message! });
    return NextResponse.redirect(url, 302);
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.redirect(new URL("/sign-in?error=signed_out", request.url), 302);
    if (error instanceof NotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    console.error(error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
