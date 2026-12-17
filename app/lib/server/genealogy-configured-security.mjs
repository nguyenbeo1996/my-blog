import "server-only";
import { hkdfSync } from "node:crypto";
import { getAdminSqlPool } from "./azure-sql.js";
import { createPersistentGenealogySecurity } from "./genealogy-persistent-security.mjs";
import {
  getGenealogyAdminSecurityPool,
  getGenealogyBootstrapSecurityPool,
  getGenealogyVisitorSecurityPool,
} from "./genealogy-sql-pools.mjs";

export function createConfiguredGenealogySecurity({ rateLimitHmacKey, trustedClientKey, rateLimitMode = "client", env = process.env }) {
  const bootstrapConfigured = Boolean(env.AZURE_SQL_GENEALOGY_BOOTSTRAP_USERNAME && env.AZURE_SQL_GENEALOGY_BOOTSTRAP_PASSWORD);
  return createPersistentGenealogySecurity({
    getSecurityPool: getGenealogyVisitorSecurityPool,
    getAdminSecurityPool: getGenealogyAdminSecurityPool,
    getBootstrapPool: bootstrapConfigured ? getGenealogyBootstrapSecurityPool : undefined,
    getGenealogyPool: getAdminSqlPool,
    rateLimitHmacKey,
    trustedClientKey,
    rateLimitMode,
    env,
  });
}

export function createRuntimeGenealogySecurity(request, env = process.env) {
  const local = env.NODE_ENV === "development" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
  if ((!local && env.NODE_ENV !== "production") || typeof env.AUTH_SECRET !== "string" ||
      Buffer.byteLength(env.AUTH_SECRET, "utf8") < 32) {
    throw new Error("Genealogy security is not configured.");
  }
  const rateLimitHmacKey = Buffer.from(hkdfSync(
    "sha256", Buffer.from(env.AUTH_SECRET, "utf8"), Buffer.alloc(0),
    Buffer.from("my-blog genealogy rate limit v1"), 32
  ));
  return createConfiguredGenealogySecurity({
    rateLimitHmacKey,
    trustedClientKey: async () => local ? "local-loopback" : "global",
    rateLimitMode: local ? "client" : "global",
    env,
  });
}
