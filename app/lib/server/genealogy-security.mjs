import "server-only";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  AdminAuthenticationError,
  AdminAuthorizationError,
  getAdminSession,
  requireAdmin,
} from "./admin-auth.js";
import { getAdminWriteOrigin } from "./admin-write-origin.js";

const derive = promisify(scrypt);
const SCRYPT_OPTIONS = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const COOKIE_NAME = "__Host-genealogy_session";
const SESSION_SECONDS = 12 * 60 * 60;
const MAX_BODY_BYTES = 4096;
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Vary": "Cookie",
  "X-Content-Type-Options": "nosniff",
};

function validPassword(password) {
  return typeof password === "string" && Buffer.byteLength(password, "utf8") > 0 &&
    Buffer.byteLength(password, "utf8") <= 1024;
}

function validNewPassword(password) {
  return validPassword(password) && [...password].length >= 16;
}

export async function hashSharedPassword(password) {
  if (!validNewPassword(password)) throw new TypeError("Invalid password.");
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 32, SCRYPT_OPTIONS);
  return `scrypt$131072$8$1$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifySharedPassword(password, encoded) {
  if (!validPassword(password)) return false;
  const parts = typeof encoded === "string" ? encoded.split("$") : [];
  if (parts.length !== 6 || parts.slice(0, 4).join("$") !== "scrypt$131072$8$1" ||
      !/^[A-Za-z0-9_-]{22}$/.test(parts[4]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[5])) {
    throw new Error("Invalid stored credential.");
  }
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  if (salt.length !== 16 || expected.length !== 32 ||
      salt.toString("base64url") !== parts[4] || expected.toString("base64url") !== parts[5]) {
    throw new Error("Invalid stored credential.");
  }
  const actual = await derive(password, salt, 32, SCRYPT_OPTIONS);
  return timingSafeEqual(actual, expected);
}

const response = (body, status = 200, extra = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });
const denied = () => response({ error: "Authentication failed." }, 401);
const forbidden = () => response({ error: "Forbidden." }, 403);
const tokenDigest = (token) => createHash("sha256").update(token, "ascii").digest("hex");

function requestError(request, env, contentType = "application/json") {
  const origin = getAdminWriteOrigin(request, env);
  if (!origin) return response({ error: "Service unavailable." }, 503);
  if (request.headers.get("origin") !== origin) return forbidden();
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== contentType) {
    return response({ error: "Invalid request." }, 415);
  }
  return null;
}

async function passwordFromRequest(request, form = false) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    if (form) {
      const params = new URLSearchParams(text);
      if ([...params.keys()].length !== 1 || !validPassword(params.get("password"))) return null;
      return params.get("password");
    }
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !validPassword(body.password)) return null;
    return body.password;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function sessionToken(request) {
  const matches = (request.headers.get("cookie") ?? "").split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${COOKIE_NAME}=`));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(COOKIE_NAME.length + 1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) ||
      Buffer.from(token, "base64url").toString("base64url") !== token) return null;
  return token;
}

export function createGenealogySecurity({
  store,
  trustedClientKey,
  readGenealogy,
  writeGenealogy,
  getAdminSessionFn = getAdminSession,
  requireAdminFn = requireAdmin,
  env = process.env,
  now = () => Date.now(),
  logger = console,
}) {
  for (const method of ["consumeAttempt", "getCredential", "createSessionIfCurrent", "isSessionValid", "rotateCredential"]) {
    if (typeof store?.[method] !== "function") throw new TypeError("A complete shared security store is required.");
  }
  if (typeof trustedClientKey !== "function" || typeof readGenealogy !== "function" ||
      typeof writeGenealogy !== "function") {
    throw new TypeError("Trusted client identification and genealogy service functions are required.");
  }

  function unavailable(operation) {
    logger.error(`[genealogy-security] ${operation} unavailable.`);
    return response({ error: "Service unavailable." }, 503);
  }

  async function adminOnly() {
    try {
      await requireAdminFn();
      return null;
    } catch (error) {
      if (error instanceof AdminAuthenticationError) return denied();
      if (error instanceof AdminAuthorizationError) return forbidden();
      return unavailable("admin authorization");
    }
  }

  async function authorizeRead(request) {
    const admin = await getAdminSessionFn();
    if (admin) return null;
    const token = sessionToken(request);
    if (!token) return denied();
    const valid = await store.isSessionValid({ tokenHash: tokenDigest(token), now: now(), signal: request.signal });
    if (typeof valid !== "boolean") return unavailable("session validation");
    return valid ? null : denied();
  }

  return Object.freeze({
    async login(request) {
      if (request.method !== "POST") return response({ error: "Method not allowed." }, 405, { Allow: "POST" });
      const invalid = requestError(request, env, "application/x-www-form-urlencoded");
      if (invalid) return invalid;
      try {
        const key = await trustedClientKey(request);
        if (typeof key !== "string" || !key || key.length > 256) return unavailable("client identification");
        const allowed = await store.consumeAttempt({ clientKey: key, now: now(), signal: request.signal });
        if (typeof allowed !== "boolean") return unavailable("rate limit");
        if (!allowed) return response({ error: "Authentication failed." }, 429);
        const password = await passwordFromRequest(request, true);
        if (password === null) return denied();
        const credential = await store.getCredential({ signal: request.signal });
        if (!credential || !Number.isSafeInteger(credential.version) || credential.version < 1) {
          return unavailable("credential lookup");
        }
        if (!await verifySharedPassword(password, credential.hash)) return denied();
        const token = randomBytes(32).toString("base64url");
        const time = now();
        const created = await store.createSessionIfCurrent({
          tokenHash: tokenDigest(token),
          credentialVersion: credential.version,
          expiresAt: time + SESSION_SECONDS * 1000,
          now: time,
          signal: request.signal,
        });
        if (typeof created !== "boolean") return unavailable("session creation");
        if (!created) return denied();
        return response({ ok: true }, 200, {
          "Set-Cookie": `${COOKIE_NAME}=${token}; Path=/; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Strict`,
        });
      } catch {
        return unavailable("login");
      }
    },

    async rotatePassword(request) {
      const deniedResponse = await adminOnly();
      if (deniedResponse) return deniedResponse;
      if (request.method !== "POST") return response({ error: "Method not allowed." }, 405, { Allow: "POST" });
      const invalid = requestError(request, env, "application/x-www-form-urlencoded");
      if (invalid) return invalid;
      const password = await passwordFromRequest(request, true);
      if (!validNewPassword(password)) return response({ error: "Invalid request." }, 400);
      try {
        const hash = await hashSharedPassword(password);
        if (await store.rotateCredential({ hash, signal: request.signal }) !== true) return unavailable("password rotation");
        return response({ ok: true });
      } catch {
        return unavailable("password rotation");
      }
    },

    async initializePassword(request) {
      const deniedResponse = await adminOnly();
      if (deniedResponse) return deniedResponse;
      if (request.method !== "POST") return response({ error: "Method not allowed." }, 405, { Allow: "POST" });
      const invalid = requestError(request, env, "application/x-www-form-urlencoded");
      if (invalid) return invalid;
      const password = await passwordFromRequest(request, true);
      if (!validNewPassword(password)) return response({ error: "Invalid request." }, 400);
      try {
        if (typeof store.initializeCredential !== "function") {
          return response({ error: "Password initialization is unavailable: bootstrap credentials are not configured." }, 503);
        }
        const initialized = await store.initializeCredential({ hash: await hashSharedPassword(password), signal: request.signal });
        if (typeof initialized !== "boolean") return unavailable("password initialization");
        return initialized ? response({ ok: true }) : response({ error: "Already initialized." }, 409);
      } catch {
        return unavailable("password initialization");
      }
    },

    async securityStatus(request) {
      const deniedResponse = await adminOnly();
      if (deniedResponse) return deniedResponse;
      if (request.method !== "GET") return response({ error: "Method not allowed." }, 405, { Allow: "GET" });
      try {
        const getCredential = store.getAdminCredential ?? store.getCredential;
        return response({ initialized: (await getCredential({ signal: request.signal })) !== null });
      } catch {
        return unavailable("security status");
      }
    },

    async revokeSessions(request) {
      const deniedResponse = await adminOnly();
      if (deniedResponse) return deniedResponse;
      if (request.method !== "POST") return response({ error: "Method not allowed." }, 405, { Allow: "POST" });
      const invalid = requestError(request, env);
      if (invalid) return invalid;
      try {
        if (typeof store.revokeAllSessions !== "function" || await store.revokeAllSessions({ signal: request.signal }) !== true) {
          return unavailable("session revocation");
        }
        return response({ ok: true });
      } catch {
        return unavailable("session revocation");
      }
    },

    async read(request) {
      if (request.method !== "GET") return response({ error: "Method not allowed." }, 405, { Allow: "GET" });
      try {
        const denial = await authorizeRead(request);
        if (denial) return denial;
        return response(await readGenealogy(async () => {
          if (await authorizeRead(request)) throw new Error("Genealogy access no longer authorized.");
        }));
      } catch {
        return unavailable("genealogy read");
      }
    },

    async write(request) {
      const deniedResponse = await adminOnly();
      if (deniedResponse) return deniedResponse;
      if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
        return response({ error: "Method not allowed." }, 405, { Allow: "POST, PUT, PATCH, DELETE" });
      }
      const invalid = requestError(request, env);
      if (invalid) return invalid;
      try {
        return response(await writeGenealogy(request));
      } catch {
        return unavailable("genealogy write");
      }
    },
  });
}
