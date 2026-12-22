import "server-only";
import { getAdminWriteOrigin } from "./admin-write-origin.js";
import { readHealthDays } from "./health-repository.mjs";
import {
  HEALTH_COOKIE, HEALTH_SESSION_SECONDS, createFailureLimiter, createSessionToken,
  deriveSessionKey, isValidPin, pinMatches, readCookie, verifySessionToken,
} from "./health-pin-core.mjs";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Vary": "Cookie",
  "X-Content-Type-Options": "nosniff",
};
const json = (body, status = 200, extra = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });

const limiterKey = Symbol.for("my-blog.health-pin-limiter");
const limiter = globalThis[limiterKey] ??= createFailureLimiter();

function sessionKey(env) {
  const pin = env.HEALTH_DASHBOARD_PIN?.trim();
  if (!isValidPin(pin)) throw new Error("Health dashboard PIN is not configured.");
  return { pin, key: deriveSessionKey(env.AUTH_SECRET, pin) };
}

async function readPin(request) {
  const text = await request.text();
  if (text.length > 256) return null;
  const params = new URLSearchParams(text);
  if ([...params.keys()].length !== 1) return null;
  return params.get("pin");
}

export async function healthLogin(request, env = process.env) {
  let config;
  try { config = sessionKey(env); } catch {
    console.error("[health] PIN gate not configured.");
    return json({ error: "Service unavailable." }, 503);
  }
  const origin = getAdminWriteOrigin(request, env);
  if (!origin) return json({ error: "Service unavailable." }, 503);
  if (request.headers.get("origin") !== origin) return json({ error: "Forbidden." }, 403);
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
      "application/x-www-form-urlencoded") return json({ error: "Invalid request." }, 415);

  if (limiter.isBlocked()) {
    return json({ error: "Too many attempts." }, 429, { "Retry-After": String(limiter.retryAfterSeconds()) });
  }
  const pin = await readPin(request);
  if (!pinMatches(pin, config.pin)) {
    limiter.recordFailure();
    return json({ error: "Authentication failed." }, 401);
  }
  const token = createSessionToken(config.key);
  return json({ ok: true }, 200, {
    "Set-Cookie": `${HEALTH_COOKIE}=${token}; Path=/; Max-Age=${HEALTH_SESSION_SECONDS}; HttpOnly; Secure; SameSite=Strict`,
  });
}

export async function healthData(request, env = process.env) {
  let config;
  try { config = sessionKey(env); } catch {
    console.error("[health] PIN gate not configured.");
    return json({ error: "Service unavailable." }, 503);
  }
  const token = readCookie(request.headers.get("cookie"), HEALTH_COOKIE);
  if (!verifySessionToken(token, config.key)) return json({ error: "Authentication failed." }, 401);
  try {
    return json(await readHealthDays());
  } catch {
    console.error("[health] Data read failed.");
    return json({ error: "Service unavailable." }, 503);
  }
}
