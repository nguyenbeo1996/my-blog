import "server-only";
import { auth } from "../../../auth.js";
import {
  isAuthorizedAdminSession,
  resolveAdminSession,
} from "./auth-policy.js";

export async function getAdminSession(getSession = auth, env = process.env) {
  return resolveAdminSession(getSession, env);
}

export class AdminAuthenticationError extends Error {
  constructor() {
    super("Authentication required.");
    this.name = "AdminAuthenticationError";
    this.status = 401;
  }
}

export class AdminAuthorizationError extends Error {
  constructor() {
    super("Forbidden.");
    this.name = "AdminAuthorizationError";
    this.status = 403;
  }
}

export async function requireAdmin(getSession = auth, env = process.env) {
  const session = await getSession();
  if (!session) {
    throw new AdminAuthenticationError();
  }
  if (!isAuthorizedAdminSession(session, env)) {
    throw new AdminAuthorizationError();
  }
  return session;
}
