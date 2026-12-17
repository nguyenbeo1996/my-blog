import { createRuntimeGenealogySecurity } from "../../../lib/server/genealogy-configured-security.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const actions = {
  login: ["POST", "login"],
  tree: ["GET", "read"],
  status: ["GET", "securityStatus"],
  initialize: ["POST", "initializePassword"],
  rotate: ["POST", "rotatePassword"],
  revoke: ["POST", "revokeSessions"],
};

async function handle(request, context) {
  const action = actions[(await context.params).action];
  if (!action || request.method !== action[0]) {
    return Response.json({ error: "Not found." }, { status: 404, headers });
  }
  try {
    return await createRuntimeGenealogySecurity(request)[action[1]](request);
  } catch {
    console.error("[genealogy] Security service unavailable.");
    return Response.json({ error: "Service unavailable." }, { status: 503, headers });
  }
}

export const GET = handle;
export const POST = handle;
