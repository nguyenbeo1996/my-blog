import "server-only";
import { createGenealogySecurity } from "./genealogy-security.mjs";
import { createGenealogySecurityStore } from "./genealogy-security-store.mjs";
import { createGenealogyReadRepository } from "./genealogy-read-repository.mjs";

// This composition exposes no routes or genealogy write operation.
export function createPersistentGenealogySecurity({
  getSecurityPool,
  getAdminSecurityPool,
  getBootstrapPool,
  getGenealogyPool,
  createSecurityTransaction,
  createGenealogyTransaction,
  rateLimitHmacKey,
  rateLimitMode = "client",
  trustedClientKey,
  getAdminSessionFn,
  requireAdminFn,
  env = process.env,
  now,
  logger,
}) {
  if (typeof getSecurityPool !== "function" || typeof getAdminSecurityPool !== "function" ||
      typeof getGenealogyPool !== "function") {
    throw new TypeError("Explicit visitor, admin security and genealogy pool providers are required.");
  }
  if (getSecurityPool === getAdminSecurityPool ||
      (getBootstrapPool && (getBootstrapPool === getSecurityPool || getBootstrapPool === getAdminSecurityPool))) {
    throw new TypeError("Security principal pool providers must be separate.");
  }
  if (getBootstrapPool !== undefined && typeof getBootstrapPool !== "function") {
    throw new TypeError("The bootstrap pool provider must be a function.");
  }
  const options = { rateLimitHmacKey, rateLimitMode, ...(createSecurityTransaction ? { createTransaction: createSecurityTransaction } : {}) };
  const runtimeStore = createGenealogySecurityStore({ getPool: getSecurityPool, ...options });
  const adminStore = createGenealogySecurityStore({ getPool: getAdminSecurityPool, ...options });
  const bootstrapStore = getBootstrapPool
    ? createGenealogySecurityStore({ getPool: getBootstrapPool, ...options })
    : null;
  const store = {
    ...runtimeStore,
    getAdminCredential: adminStore.getCredential,
    rotateCredential: adminStore.rotateCredential,
    revokeAllSessions: adminStore.revokeAllSessions,
    initializeCredential: bootstrapStore?.initializeCredential,
  };
  const service = createGenealogySecurity({
    store, trustedClientKey, getAdminSessionFn, requireAdminFn, env, now, logger,
    readGenealogy: async (requireReadAccess) => {
      const repository = createGenealogyReadRepository({
        requireReadAccess, getPool: getGenealogyPool,
        ...(createGenealogyTransaction ? { createTransaction: createGenealogyTransaction } : {}),
        env,
      });
      const { model } = await repository.read();
      return {
        people: model.people.map(({ id, name, givenName, surname, sex, birthYear, birthPlace, deathYear, deathPlace }) =>
          ({ id, name, givenName, surname, sex, birthYear, birthPlace, deathYear, deathPlace })),
        families: model.families.map(({ id, partnerIds, childIds }) => ({ id, partnerIds, childIds })),
      };
    },
    writeGenealogy: async () => { throw new Error("Genealogy writes are disabled."); },
  });
  return Object.freeze({
    login: service.login,
    read: service.read,
    initializePassword: service.initializePassword,
    rotatePassword: service.rotatePassword,
    revokeSessions: service.revokeSessions,
    securityStatus: service.securityStatus,
  });
}
