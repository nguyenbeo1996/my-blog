import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const mockSqlModule = `
export default {
  VarChar: (n) => ({ type: "VarChar", n }),
  Binary: (n) => ({ type: "Binary", n }),
  Int: { type: "Int" },
  ISOLATION_LEVEL: { SERIALIZABLE: 5 },
  Transaction: class {
    constructor(pool) { this.pool = pool; }
    async begin() {}
    request() { return this.pool.request(); }
    async commit() {}
    async rollback() {}
  },
};
`;

const mockPoolsModule = `
export function getGenealogyVisitorSecurityPool() { return globalThis.__mockGenealogyPools.lease("visitor"); }
export function getGenealogyAdminSecurityPool() { return globalThis.__mockGenealogyPools.lease("admin"); }
export function getGenealogyBootstrapSecurityPool() { return globalThis.__mockGenealogyPools.lease("bootstrap"); }
`;

const mockAzureSqlModule = `
export function getAdminSqlPool() { return globalThis.__mockGenealogyPools.leaseGenealogy(); }
`;

const mockAuthModule = `
export async function auth() { return globalThis.__mockGenealogyAdminSession ?? null; }
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    if (specifier === "mssql") return { url: `data:text/javascript,${encodeURIComponent(mockSqlModule)}`, shortCircuit: true };
    if (specifier.endsWith("/genealogy-sql-pools.mjs") || specifier === "./genealogy-sql-pools.mjs") {
      return { url: `data:text/javascript,${encodeURIComponent(mockPoolsModule)}`, shortCircuit: true };
    }
    if (specifier.endsWith("/azure-sql.js") || specifier === "./azure-sql.js") {
      return { url: `data:text/javascript,${encodeURIComponent(mockAzureSqlModule)}`, shortCircuit: true };
    }
    if (specifier === "../../../auth.js" && context.parentURL?.endsWith("/app/lib/server/admin-auth.js")) {
      return { url: `data:text/javascript,${encodeURIComponent(mockAuthModule)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { createRuntimeGenealogySecurity } = await import("./genealogy-configured-security.mjs");
const { hashSharedPassword } = await import("./genealogy-security.mjs");

const syntheticPassword = "synthetic-runtime-passphrase";
const syntheticHash = await hashSharedPassword(syntheticPassword);

function createMockPools({ initialCredential = null } = {}) {
  let credential = initialCredential ? { ...initialCredential } : null;
  let windowIndex = 0;
  const sessions = new Map();
  const rates = new Map();
  const operations = [];
  const bootstrapCalls = [];

  function makeSecurityPool(role) {
    return {
      config: { pool: { min: 0, max: 1 } },
      request() {
        const inputs = {};
        return {
          input(name, type, value) {
            inputs[name] = { type, value };
            return this;
          },
          async query(statement) {
            const operation = statement.match(/\/\* gs:([\w-]+) \*\//)?.[1];
            operations.push({ role, operation, inputs, statement });
            if (role === "bootstrap") bootstrapCalls.push(operation);
            const val = (name) => inputs[name]?.value;
            switch (operation) {
              case "initialize": {
                const value = !credential;
                if (value) credential = { password_hash: val("hash"), version: 1 };
                return { recordset: [{ value }] };
              }
              case "credential":
                return { recordset: credential ? [{ ...credential }] : [] };
              case "create-session": {
                const value = credential?.version === val("version");
                if (value) sessions.set(val("token").toString("hex"), { version: val("version") });
                return { recordset: [{ value }] };
              }
              case "validate-session": {
                const session = sessions.get(val("token").toString("hex"));
                return { recordset: [{ value: Boolean(session && session.version === credential?.version) }] };
              }
              case "global-attempt": {
                const key = `${windowIndex}:global`;
                const count = (rates.get(key) ?? 0) + 1;
                rates.set(key, count);
                return { recordset: [{ value: count <= 30 }] };
              }
              case "attempt": {
                const globalKey = `${windowIndex}:global`;
                const clientKey = `${windowIndex}:${val("client").toString("hex")}`;
                const g = (rates.get(globalKey) ?? 0) + 1;
                rates.set(globalKey, g);
                const c = g <= 100 ? (rates.get(clientKey) ?? 0) + 1 : 6;
                if (g <= 100) rates.set(clientKey, c);
                return { recordset: [{ value: g <= 100 && c <= 5 }] };
              }
              default:
                throw new Error(`Unexpected security operation: ${operation}`);
            }
          },
        };
      },
      async close() {},
    };
  }

  return {
    operations,
    bootstrapCalls,
    advanceWindow() { windowIndex += 1; },
    async lease(role) {
      if (role === "bootstrap") throw new Error("Bootstrap pool must not be called when unconfigured.");
      return makeSecurityPool(role);
    },
    async leaseGenealogy() {
      return {
        request() {
          return {
            async query(statement) {
              if (statement.includes("SERVERPROPERTY")) {
                return { recordset: [{ server_name: "sql-myblog-18091996", database_name: "blog-staging" }] };
              }
              if (statement.includes("[genealogy].[individuals]")) {
                return {
                  recordset: [{
                    id: "p1", full_name: "Synthetic Person", given_name: null, surname: null,
                    sex: null, birth_year: null, birth_place: null, death_year: null,
                    death_place: null, photo_url: null, family_child: null, created_at: null,
                  }],
                };
              }
              return { recordset: [] };
            },
          };
        },
      };
    },
  };
}

const baseProductionEnv = {
  NODE_ENV: "production",
  AUTH_SECRET: "a".repeat(32),
  AUTH_URL: "https://example.test",
  AUTH_ADMIN_SUBJECT: "admin-sub",
  AZURE_SQL_SERVER: "sql-myblog-18091996.database.windows.net",
  AZURE_SQL_DATABASE: "blog-staging",
};

test("production runtime ignores forwarded headers, uses global 30-attempt limit, and starts without bootstrap vars", async () => {
  const mocks = createMockPools({ initialCredential: null });
  const prevAdminSubject = process.env.AUTH_ADMIN_SUBJECT;
  process.env.AUTH_ADMIN_SUBJECT = "admin-sub";
  globalThis.__mockGenealogyPools = mocks;
  globalThis.__mockGenealogyAdminSession = { user: { isAdmin: true } };

  try {
    const req = new Request("https://example.test/api/genealogy/status", {
      headers: { "x-forwarded-for": "198.51.100.10", "x-real-ip": "198.51.100.10" },
    });
    const service = createRuntimeGenealogySecurity(req, baseProductionEnv);
    const statusRes = await service.securityStatus(req);
    assert.equal(statusRes.status, 200);
    assert.deepEqual(await statusRes.json(), { initialized: false });

    const initReq = new Request("https://example.test/api/genealogy/initialize", {
      method: "POST",
      headers: { origin: "https://example.test", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: syntheticPassword }),
    });
    const initRes = await service.initializePassword(initReq);
    assert.equal(initRes.status, 503);
    assert.deepEqual(await initRes.json(), {
      error: "Password initialization is unavailable: bootstrap credentials are not configured.",
    });
    assert.equal(mocks.bootstrapCalls.length, 0);
  } finally {
    if (prevAdminSubject === undefined) delete process.env.AUTH_ADMIN_SUBJECT;
    else process.env.AUTH_ADMIN_SUBJECT = prevAdminSubject;
    delete globalThis.__mockGenealogyPools;
    delete globalThis.__mockGenealogyAdminSession;
  }
});

test("production runtime shares global 30-attempt bucket across forwarded headers and localhost URLs", async () => {
  const mocks = createMockPools({ initialCredential: { password_hash: syntheticHash, version: 1 } });
  globalThis.__mockGenealogyPools = mocks;
  globalThis.__mockGenealogyAdminSession = null;

  try {
    for (let i = 0; i < 30; i += 1) {
      const targetUrl = i === 0 ? "http://localhost/api/genealogy/login" : "https://example.test/api/genealogy/login";
      const loginReq = new Request(targetUrl, {
        method: "POST",
        headers: {
          origin: "https://example.test",
          "content-type": "application/x-www-form-urlencoded",
          "x-forwarded-for": `203.0.113.${i + 1}`,
          "x-real-ip": `198.51.100.${i + 1}`,
          "forwarded": `for=192.0.2.${i + 1}`,
          "cf-connecting-ip": `203.0.113.${i + 1}`,
        },
        body: new URLSearchParams({ password: "wrong-password" }),
      });
      const service = createRuntimeGenealogySecurity(loginReq, baseProductionEnv);
      const res = await service.login(loginReq);
      assert.equal(res.status, 401, `Attempt ${i + 1} should fail auth rather than rate limit`);
    }

    const attemptOps = mocks.operations.filter((op) => op.operation === "global-attempt" || op.operation === "attempt");
    assert.equal(attemptOps.length, 30);
    assert.ok(attemptOps.every((op) => op.operation === "global-attempt"));

    const lockedReq = new Request("https://example.test/api/genealogy/login", {
      method: "POST",
      headers: {
        origin: "https://example.test",
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": "198.51.100.250",
      },
      body: new URLSearchParams({ password: syntheticPassword }),
    });
    const lockedRes = await createRuntimeGenealogySecurity(lockedReq, baseProductionEnv).login(lockedReq);
    assert.equal(lockedRes.status, 429);

    mocks.advanceWindow();
    const okReq = new Request("https://example.test/api/genealogy/login", {
      method: "POST",
      headers: {
        origin: "https://example.test",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ password: syntheticPassword }),
    });
    const okRes = await createRuntimeGenealogySecurity(okReq, baseProductionEnv).login(okReq);
    assert.equal(okRes.status, 200);
    const cookie = okRes.headers.get("set-cookie").split(";", 1)[0];

    const treeReq = new Request("https://example.test/api/genealogy/tree", { headers: { cookie } });
    const treeRes = await createRuntimeGenealogySecurity(treeReq, baseProductionEnv).read(treeReq);
    assert.equal(treeRes.status, 200);
    assert.equal((await treeRes.json()).people[0].name, "Synthetic Person");
  } finally {
    delete globalThis.__mockGenealogyPools;
    delete globalThis.__mockGenealogyAdminSession;
  }
});

test("development loopback uses client rate-limit mode while non-loopback or missing secret fails closed", async () => {
  const mocks = createMockPools({ initialCredential: { password_hash: syntheticHash, version: 1 } });
  globalThis.__mockGenealogyPools = mocks;
  globalThis.__mockGenealogyAdminSession = null;

  try {
    const devEnv = { NODE_ENV: "development", AUTH_SECRET: "a".repeat(32) };
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const req = new Request(`http://${host}:3000/api/genealogy/login`, {
        method: "POST",
        headers: { origin: `http://${host}:3000`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ password: "wrong" }),
      });
      const res = await createRuntimeGenealogySecurity(req, devEnv).login(req);
      assert.equal(res.status, 401);
    }
    const clientOps = mocks.operations.filter((op) => op.operation === "attempt");
    assert.equal(clientOps.length, 3);

    assert.throws(
      () => createRuntimeGenealogySecurity(new Request("http://example.com/api/genealogy/tree"), devEnv),
      /Genealogy security is not configured/
    );
    assert.throws(
      () => createRuntimeGenealogySecurity(new Request("https://example.com/api/genealogy/tree"), {
        NODE_ENV: "production",
        AUTH_SECRET: "too-short",
      }),
      /Genealogy security is not configured/
    );
    assert.throws(
      () => createRuntimeGenealogySecurity(new Request("http://localhost/api/genealogy/tree"), {
        NODE_ENV: "test",
        AUTH_SECRET: "a".repeat(32),
      }),
      /Genealogy security is not configured/
    );
  } finally {
    delete globalThis.__mockGenealogyPools;
    delete globalThis.__mockGenealogyAdminSession;
  }
});
