import { auth } from "@/server/auth";

// Better Auth owns everything under /api/auth (sign-in, callback, session, sign-out).
const handler = (request: Request) => auth().handler(request);

export { handler as GET, handler as POST };
