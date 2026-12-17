import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    if (specifier === "../../../auth.js" && context.parentURL?.endsWith("/app/lib/server/admin-auth.js")) {
      return { url: "data:text/javascript,export%20async%20function%20auth()%7Breturn%20null%7D", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { createGenealogySecurityStore } = await import("./genealogy-security-store.mjs");
const { createGenealogySecurity, hashSharedPassword } = await import("./genealogy-security.mjs");
const { createPersistentGenealogySecurity } = await import("./genealogy-persistent-security.mjs");
const { AdminAuthenticationError } = await import("./admin-auth.js");
const password = "fictional-test-passphrase";
const secondPassword = "another-fictional-password";
const hash = await hashSharedPassword(password);
const otherHash = await hashSharedPassword(secondPassword);

function mockSqlPool() {
  let credential = null;
  let time = 1700000000000;
  const sessions = new Map();
  const rates = new Map();
  const calls = [];
  const accesses = [];
  let fail = false;
  return {
    calls,
    accesses,
    setTime(value) { time = value; },
    getTime() { return time; },
    fail(operation = true) { fail = operation; },
    lease(role = "test") {
      return {
        config: { pool: { min: 0, max: 1 } },
        role,
        request: () => {
          const req = this.request();
          const query = req.query;
          req.query = async (statement) => {
            const operation = statement.match(/\/\* gs:([\w-]+) \*\//)?.[1];
            const allowed = {
              visitor: ["credential", "create-session", "validate-session", "attempt", "global-attempt"],
              admin: ["credential", "rotate", "revoke-sessions"],
              bootstrap: ["initialize"],
            };
            accesses.push({ role, operation });
            if (allowed[role] && !allowed[role].includes(operation)) throw new Error("Permission denied.");
            return query(statement);
          };
          return req;
        },
        async close() {},
      };
    },
    request() {
      const inputs = {};
      return {
        input(name, type, value) { inputs[name] = { type, value }; return this; },
        async query(statement) {
          const operation = statement.match(/\/\* gs:([\w-]+) \*\//)?.[1];
          calls.push({ operation, statement, inputs });
          if (fail === true || fail === operation) {
            const error = new Error("synthetic database failure");
            error.code = "ETIMEOUT";
            throw error;
          }
          const val = (name) => inputs[name]?.value;
          let value;
          switch (operation) {
            case "initialize":
              value = !credential;
              if (value) credential = { password_hash: val("hash"), version: 1 };
              break;
            case "credential":
              return { recordset: credential ? [{ ...credential }] : [] };
            case "rotate":
              value = !!credential && credential.version < 2147483647;
              if (value) credential = { password_hash: val("hash"), version: credential.version + 1 };
              break;
            case "revoke-sessions":
              value = !!credential && credential.version < 2147483647;
              if (value) credential.version += 1;
              break;
            case "create-session":
              value = credential?.version === val("version");
              if (value) sessions.set(val("token").toString("hex"), { version: val("version"), expires: time + 43200000 });
              break;
            case "validate-session": {
              const session = sessions.get(val("token").toString("hex"));
              value = !!session && session.expires > time && session.version === credential?.version;
              break;
            }
            case "global-attempt": {
              const window = Math.floor(time / 900000);
              const globalKey = `${window}:global`;
              const global = (rates.get(globalKey) ?? 0) + 1;
              rates.set(globalKey, global);
              value = global <= 30;
              break;
            }
            case "attempt": {
              const window = Math.floor(time / 900000);
              const client = val("client").toString("hex");
              const globalKey = `${window}:global`;
              const clientKey = `${window}:${client}`;
              const global = (rates.get(globalKey) ?? 0) + 1;
              rates.set(globalKey, global);
              const count = global <= 100 ? (rates.get(clientKey) ?? 0) + 1 : 6;
              if (global <= 100) rates.set(clientKey, count);
              value = global <= 100 && count <= 5;
              break;
            }
            case "cleanup":
              for (const [token, session] of sessions) if (session.expires <= time) sessions.delete(token);
              return { recordset: [] };
            default:
              throw new Error("Unexpected query.");
          }
          return { recordset: [{ value }] };
        },
      };
    },
  };
}

const createStore = (pool, extra = {}) => createGenealogySecurityStore({
  getPool: async () => pool.lease(),
  rateLimitHmacKey: Buffer.alloc(32, 7),
  createTransaction: mockTransaction,
  ...extra,
});

function mockTransaction(pool) {
  return {
    async begin() {},
    request: () => pool.request(),
    async commit() {},
    async rollback() {},
  };
}

test("initialization, rotation, sessions and expiry use typed parameterized queries", async () => {
  const pool = mockSqlPool();
  const store = createStore(pool);
  assert.equal(await store.getCredential(), null);
  assert.equal(await store.initializeCredential({ hash }), true);
  assert.equal(await store.initializeCredential({ hash: otherHash }), false);
  assert.deepEqual(await store.getCredential(), { hash, version: 1 });
  const tokenHash = "ab".repeat(32);
  assert.equal(await store.createSessionIfCurrent({ tokenHash, credentialVersion: 1 }), true);
  assert.equal(await store.isSessionValid({ tokenHash }), true);
  pool.setTime(pool.getTime() + 43200000);
  assert.equal(await store.isSessionValid({ tokenHash }), false);
  await store.cleanup();
  assert.equal(await store.rotateCredential({ hash: otherHash }), true);
  assert.equal(await store.createSessionIfCurrent({ tokenHash, credentialVersion: 1 }), false);
  assert.deepEqual(await store.getCredential(), { hash: otherHash, version: 2 });
  for (const call of pool.calls) {
    assert.ok(!call.statement.includes(hash));
    assert.ok(!call.statement.includes(tokenHash));
  }
  assert.match(pool.calls.find((call) => call.operation === "create-session").statement, /UPDLOCK,\s*HOLDLOCK/);
  assert.match(pool.calls.find((call) => call.operation === "validate-session").statement, /READCOMMITTEDLOCK/);
  await assert.rejects(store.initializeCredential({ hash: password }), TypeError);
  await assert.rejects(store.isSessionValid({ tokenHash: "invalid" }), TypeError);
});

test("mock concurrent initialization, rotation and login version checks are serialized", async () => {
  const pool = mockSqlPool();
  const a = createStore(pool);
  const b = createStore(pool);
  assert.deepEqual((await Promise.all([
    a.initializeCredential({ hash }), b.initializeCredential({ hash: otherHash }),
  ])).sort(), [false, true]);
  const original = await a.getCredential();
  await Promise.all([a.rotateCredential({ hash: otherHash }), b.rotateCredential({ hash })]);
  assert.equal((await a.getCredential()).version, 3);
  assert.equal(await b.createSessionIfCurrent({ tokenHash: "cd".repeat(32), credentialVersion: original.version }), false);
  assert.equal(await a.createSessionIfCurrent({ tokenHash: "ef".repeat(32), credentialVersion: 3 }), true);
  assert.equal(await b.isSessionValid({ tokenHash: "ef".repeat(32) }), true);
  await b.rotateCredential({ hash: otherHash });
  assert.equal(await a.isSessionValid({ tokenHash: "ef".repeat(32) }), false);
});

test("security service verifies synthetic passwords using the mocked SQL store", async () => {
  const pool = mockSqlPool();
  const store = createStore(pool);
  await store.initializeCredential({ hash });
  let reads = 0;
  const service = createGenealogySecurity({
    store, env: { NODE_ENV: "test" }, trustedClientKey: async () => "fictional-client",
    getAdminSessionFn: async () => null, requireAdminFn: async () => {},
    readGenealogy: async () => { reads += 1; return { people: [] }; },
    writeGenealogy: async () => ({}),
  });
  const login = (value) => service.login(new Request("http://localhost/login", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: value }),
  }));
  assert.equal((await login("wrong")).status, 401);
  const result = await login(password);
  assert.equal(result.status, 200);
  const cookie = result.headers.get("set-cookie").split(";", 1)[0];
  assert.equal((await service.read(new Request("http://localhost/tree", { headers: { cookie } }))).status, 200);
  await store.rotateCredential({ hash: otherHash });
  assert.equal((await service.read(new Request("http://localhost/tree", { headers: { cookie } }))).status, 401);
  assert.equal((await login(password)).status, 401);
  assert.equal((await login(secondPassword)).status, 200);
  assert.equal(reads, 1);
});

test("shared rate limiter counts concurrent attempts without sending raw client identifiers", async () => {
  const pool = mockSqlPool();
  const a = createStore(pool);
  const b = createStore(pool);
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    (i % 2 ? a : b).consumeAttempt({ clientKey: "fictional-client" })));
  assert.equal(results.filter(Boolean).length, 5);
  const calls = pool.calls.filter((call) => call.operation === "attempt");
  assert.equal(calls.length, 20);
  assert.ok(calls.every((call) => !call.statement.includes("fictional-client") &&
    Buffer.isBuffer(call.inputs.client.value) && call.inputs.client.value.length === 32));
  assert.match(calls[0].statement, /UPDLOCK,\s*HOLDLOCK/);
  assert.match(calls[0].statement, /IF @g <= 100/);
  pool.setTime(pool.getTime() + 900000);
  assert.equal(await b.consumeAttempt({ clientKey: "fictional-client" }), true);
  const global = await Promise.all(Array.from({ length: 100 }, (_, i) =>
    a.consumeAttempt({ clientKey: `client-${i}` })));
  assert.equal(global.filter(Boolean).length, 99);
});

test("global rate limit mode locks after 30 attempts using all-zero key and resets next window", async () => {
  const pool = mockSqlPool();
  const a = createStore(pool, { rateLimitMode: "global" });
  const b = createStore(pool, { rateLimitMode: "global" });
  assert.throws(() => createStore(pool, { rateLimitMode: "invalid" }), TypeError);
  const results = await Promise.all(Array.from({ length: 35 }, (_, i) =>
    (i % 2 ? a : b).consumeAttempt({ clientKey: `ignored-${i}` })));
  assert.equal(results.filter(Boolean).length, 30);
  assert.equal(results.filter((allowed) => !allowed).length, 5);
  const calls = pool.calls.filter((call) => call.operation === "global-attempt");
  assert.equal(calls.length, 35);
  assert.ok(calls.every((call) => !call.statement.includes("ignored") && call.inputs.client === undefined));
  assert.match(calls[0].statement, /CONVERT\(binary\(32\),\s*0x\)/);
  assert.match(calls[0].statement, /UPDLOCK,\s*HOLDLOCK/);
  assert.match(calls[0].statement, /@g <= 30/);
  assert.equal(await a.consumeAttempt({}), false);
  pool.setTime(pool.getTime() + 900000);
  assert.equal(await b.consumeAttempt({}), true);
});

test("mock store errors fail closed at the protected service boundary", async () => {
  const pool = mockSqlPool();
  const store = createStore(pool);
  await store.initializeCredential({ hash });
  let reads = 0;
  const errors = [];
  const service = createGenealogySecurity({
    store, env: { NODE_ENV: "test" }, trustedClientKey: async () => "fictional",
    getAdminSessionFn: async () => null, requireAdminFn: async () => { throw new Error("denied"); },
    readGenealogy: async () => { reads += 1; return {}; }, writeGenealogy: async () => ({}),
    logger: { error: (message) => errors.push(message) },
  });
  const anonymous = await service.read(new Request("http://localhost/tree"));
  assert.equal(anonymous.status, 401);
  pool.fail();
  const login = await service.login(new Request("http://localhost/login", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }),
  }));
  assert.equal(login.status, 503);
  assert.equal(login.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(reads, 0);
  assert.ok(!JSON.stringify(errors).includes(password));
});

test("persistent composition protects reads, initializes once, and revokes sessions", async () => {
  const pool = mockSqlPool();
  let genealogyConnections = 0;
  let bootstrapConnections = 0;
  const calls = [];
  const source = {
    individuals: [{
      id: "p1", full_name: "Nguyễn An", given_name: null, surname: null, sex: null,
      birth_year: null, birth_place: "Thăng Long", death_year: null, death_place: null,
      photo_url: "private-photo", family_child: null, created_at: null,
    }],
    families: [],
    family_children: [],
  };
  const options = {
    getSecurityPool: async () => pool.lease("visitor"),
    getAdminSecurityPool: async () => pool.lease("admin"),
    getBootstrapPool: async () => { bootstrapConnections += 1; return pool.lease("bootstrap"); },
    createSecurityTransaction: mockTransaction,
    getGenealogyPool: async () => { genealogyConnections += 1; return {}; },
    createGenealogyTransaction: () => ({
      async begin() { calls.push("begin"); },
      request() {
        return { async query(statement) {
          const table = Object.keys(source).find((name) => statement.includes(`[genealogy].[${name}]`));
          return { recordset: table ? source[table] : [{ server_name: "sql-myblog-18091996", database_name: "blog-staging" }] };
        } };
      },
      async commit() { calls.push("commit"); },
      async rollback() { calls.push("rollback"); },
    }),
    rateLimitHmacKey: Buffer.alloc(32, 7),
    trustedClientKey: async () => "fictional-client",
    getAdminSessionFn: async () => null,
    requireAdminFn: async () => { throw new AdminAuthenticationError(); },
    env: { NODE_ENV: "test", AZURE_SQL_SERVER: "sql-myblog-18091996.database.windows.net", AZURE_SQL_DATABASE: "blog-staging" },
    logger: { error() {} },
  };
  const visitor = createPersistentGenealogySecurity(options);
  const admin = createPersistentGenealogySecurity({ ...options, requireAdminFn: async () => ({}) });
  const post = (path, value) => new Request(`http://localhost/${path}`, {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(value === undefined ? {} : { password: value }),
  });
  const get = (path, cookie) => new Request(`http://localhost/${path}`, { headers: cookie ? { cookie } : {} });
  assert.equal(pool.calls.length, 0);
  assert.equal((await visitor.read(get("tree"))).status, 401);
  assert.equal(genealogyConnections, 0);
  assert.equal((await visitor.initializePassword(post("initialize", password))).status, 401);
  assert.equal((await visitor.rotatePassword(post("rotate", secondPassword))).status, 401);
  assert.equal((await visitor.securityStatus(get("status"))).status, 401);
  assert.deepEqual(await (await admin.securityStatus(get("status"))).json(), { initialized: false });
  assert.equal((await admin.initializePassword(new Request("http://localhost/initialize", {
    method: "POST",
    headers: { origin: "http://evil.test", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }),
  }))).status, 403);
  assert.equal((await admin.initializePassword(post("initialize", password))).status, 200);
  assert.equal((await admin.initializePassword(post("initialize", secondPassword))).status, 409);
  assert.equal(bootstrapConnections, 2);
  assert.deepEqual(await (await admin.securityStatus(get("status"))).json(), { initialized: true });
  assert.equal((await visitor.login(post("login"))).status, 401);
  assert.equal((await visitor.login(post("login", "wrong"))).status, 401);
  const login = await visitor.login(post("login", password));
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";", 1)[0];
  const tree = await visitor.read(get("tree", cookie));
  assert.equal(tree.status, 200);
  assert.equal(tree.headers.get("cache-control"), "private, no-store, max-age=0");
  const body = await tree.json();
  assert.equal(body.people[0].name, "Nguyễn An");
  assert.equal(body.people[0].birthPlace, "Thăng Long");
  assert.equal(JSON.stringify(body).includes("private-photo"), false);
  assert.deepEqual(calls, ["begin", "commit"]);
  assert.equal(visitor.write, undefined);
  assert.equal((await visitor.revokeSessions(new Request("http://localhost/revoke", {
    method: "POST", headers: { origin: "http://localhost", "content-type": "application/json" }, body: "{}",
  }))).status, 401);
  assert.equal((await admin.revokeSessions(new Request("http://localhost/revoke", {
    method: "POST", headers: { origin: "http://evil.test", "content-type": "application/json" }, body: "{}",
  }))).status, 403);
  assert.equal((await admin.revokeSessions(new Request("http://localhost/revoke", {
    method: "POST", headers: { origin: "http://localhost", "content-type": "application/json" }, body: "{}",
  }))).status, 200);
  assert.equal((await visitor.read(get("tree", cookie))).status, 401);
  const secondLogin = await visitor.login(post("login", password));
  assert.equal(secondLogin.status, 200);
  const secondCookie = secondLogin.headers.get("set-cookie").split(";", 1)[0];
  source.family_children.push({ family_id: "missing", ordinal: 1, child_value: "p1" });
  assert.equal((await visitor.read(get("tree", secondCookie))).status, 503);
  assert.deepEqual(calls, ["begin", "commit", "begin", "rollback"]);
  assert.equal((await admin.rotatePassword(post("rotate", secondPassword))).status, 200);
  assert.equal((await visitor.read(get("tree", secondCookie))).status, 401);
  assert.ok(pool.accesses.some(({ role, operation }) => role === "admin" && operation === "rotate"));
  assert.ok(pool.accesses.some(({ role, operation }) => role === "admin" && operation === "revoke-sessions"));
  assert.ok(pool.accesses.some(({ role, operation }) => role === "bootstrap" && operation === "initialize"));
  assert.equal(pool.accesses.some(({ role, operation }) => role === "visitor" && ["rotate", "revoke-sessions", "initialize"].includes(operation)), false);
});

test("timeouts and interrupted mutations roll back and close exclusive pools without retry", async () => {
  for (const [operation, invoke] of [
    ["attempt", (store) => store.consumeAttempt({ clientKey: "client" })],
    ["create-session", (store) => store.createSessionIfCurrent({ tokenHash: "aa".repeat(32), credentialVersion: 1 })],
    ["rotate", (store) => store.rotateCredential({ hash })],
    ["revoke-sessions", (store) => store.revokeAllSessions()],
  ]) {
    for (const code of ["ETIMEOUT", "ECANCEL", "ESOCKET"]) {
      const events = [];
      const pool = {
        config: { pool: { min: 0, max: 1 } },
        request() { return this.transactionRequest(); },
        transactionRequest() {
          return {
            input() {},
            async query(statement) {
              assert.match(statement, new RegExp(`gs:${operation}`));
              events.push("query");
              const error = new Error("sensitive driver data");
              error.code = code;
              throw error;
            },
          };
        },
        async close() { events.push("close"); },
      };
      const store = createGenealogySecurityStore({
        getPool: async () => pool,
        rateLimitHmacKey: Buffer.alloc(32, 7),
        createTransaction: () => ({
          async begin() { events.push("begin"); },
          request: () => pool.transactionRequest(),
          async commit() { events.push("commit"); },
          async rollback() { events.push("rollback"); },
        }),
      });
      await assert.rejects(invoke(store), (error) => error.code === "SECURITY_SQL_FAILED" &&
        !error.message.includes("sensitive"));
      assert.deepEqual(events, ["begin", "query", "rollback", "close"], `${operation}/${code}`);
    }
  }
});

test("failed rollback, commit and disposal report uncertainty and never reuse a pool", async () => {
  for (const failure of ["rollback", "commit", "close", "commit-and-close"]) {
    const events = [];
    const pool = {
      config: { pool: { min: 0, max: 1 } },
      request() { return { input() {}, async query() { events.push("query"); if (failure === "rollback") throw new Error("query"); return { recordset: [{ value: 1 }] }; } }; },
      async close() { events.push("close"); if (failure === "close" || failure === "commit-and-close") throw new Error("close"); },
    };
    const store = createGenealogySecurityStore({
      getPool: async () => pool, rateLimitHmacKey: Buffer.alloc(32, 7),
      createTransaction: () => ({
        async begin() { events.push("begin"); },
        request: () => pool.request(),
        async commit() { events.push("commit"); if (failure === "commit" || failure === "commit-and-close") throw new Error("commit"); },
        async rollback() { events.push("rollback"); if (failure === "rollback") throw new Error("rollback"); },
      }),
    });
    const expected = { rollback: "SECURITY_SQL_ROLLBACK_UNCONFIRMED", commit: "SECURITY_SQL_OUTCOME_UNKNOWN", close: "SECURITY_SQL_CLEANUP_UNCONFIRMED", "commit-and-close": "SECURITY_SQL_OUTCOME_UNKNOWN" };
    await assert.rejects(store.revokeAllSessions(), (error) => error.code === expected[failure] &&
      (!["close", "commit-and-close"].includes(failure) || error.cleanupUnconfirmed === true));
    assert.equal(events.at(-1), "close");
    if (failure === "commit") assert.equal(events.includes("rollback"), false);
    await assert.rejects(store.revokeAllSessions(), (error) => error.code === "SECURITY_SQL_POOL_REUSED");
    assert.equal(events.filter((event) => event === "query").length, 1);
  }
});

test("client cancellation cancels the request, rolls back and disposes its exclusive pool", async () => {
  const controller = new AbortController();
  const events = [];
  const pool = {
    config: { pool: { min: 0, max: 1 } },
    request() {
      let rejectRequest;
      return {
        input() {},
        query() {
          events.push("query");
          return new Promise((resolve, reject) => {
            rejectRequest = reject;
            controller.abort();
          });
        },
        cancel() { events.push("cancel"); rejectRequest(new Error("cancelled")); },
      };
    },
    async close() { events.push("close"); },
  };
  const store = createGenealogySecurityStore({
    getPool: async () => pool, rateLimitHmacKey: Buffer.alloc(32, 7),
    createTransaction: () => ({
      async begin() { events.push("begin"); },
      request: () => pool.request(),
      async commit() { events.push("commit"); },
      async rollback() { events.push("rollback"); },
    }),
  });
  await assert.rejects(store.consumeAttempt({ clientKey: "client", signal: controller.signal }));
  assert.deepEqual(events, ["begin", "query", "cancel", "rollback", "close"]);
});

test("cancellation during commit fails closed with an uncertain outcome", async () => {
  const controller = new AbortController();
  const events = [];
  const pool = {
    config: { pool: { min: 0, max: 1 } },
    request: () => ({ input() {}, async query() { return { recordset: [{ value: 1 }] }; }, cancel() {} }),
    async close() { events.push("close"); },
  };
  const store = createGenealogySecurityStore({
    getPool: async () => pool, rateLimitHmacKey: Buffer.alloc(32, 7),
    createTransaction: () => ({
      async begin() {},
      request: () => pool.request(),
      async commit() { events.push("commit"); controller.abort(); },
      async rollback() { events.push("rollback"); },
    }),
  });
  await assert.rejects(store.revokeAllSessions({ signal: controller.signal }), (error) =>
    error.code === "SECURITY_SQL_OUTCOME_UNKNOWN");
  assert.deepEqual(events, ["commit", "close"]);
});

test("security composition rejects the same visitor and admin pool provider", () => {
  const provider = async () => ({});
  assert.throws(() => createPersistentGenealogySecurity({
    getSecurityPool: provider, getAdminSecurityPool: provider, getGenealogyPool: async () => ({}),
    rateLimitHmacKey: Buffer.alloc(32, 7), trustedClientKey: async () => "fictional",
  }), TypeError);
});

test("initialization requires an explicit bootstrap pool and never falls back to runtime", async () => {
  const pool = mockSqlPool();
  const service = createPersistentGenealogySecurity({
    getSecurityPool: async () => pool.lease(),
    getAdminSecurityPool: async () => pool.lease(),
    createSecurityTransaction: mockTransaction,
    getGenealogyPool: async () => ({}),
    rateLimitHmacKey: Buffer.alloc(32, 7),
    trustedClientKey: async () => "fictional-client",
    requireAdminFn: async () => ({}),
    env: { NODE_ENV: "test" },
    logger: { error() {} },
  });
  const result = await service.initializePassword(new Request("http://localhost/initialize", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }),
  }));
  assert.equal(result.status, 503);
  const body = await result.json();
  assert.equal(body.error, "Password initialization is unavailable: bootstrap credentials are not configured.");
  assert.equal(pool.calls.length, 0);
});

test("revocation between authorization and repository acquisition prevents a genealogy connection", async () => {
  const pool = mockSqlPool();
  const store = createStore(pool);
  await store.initializeCredential({ hash });
  let checks = 0;
  const request = pool.request;
  pool.request = () => {
    const req = request();
    const query = req.query;
    req.query = async (statement) => {
      if (statement.includes("gs:validate-session") && ++checks === 2) await store.revokeAllSessions();
      return query(statement);
    };
    return req;
  };
  let connections = 0;
  const service = createPersistentGenealogySecurity({
    getSecurityPool: async () => pool.lease(),
    getAdminSecurityPool: async () => pool.lease(),
    createSecurityTransaction: mockTransaction,
    getGenealogyPool: async () => { connections += 1; return {}; },
    rateLimitHmacKey: Buffer.alloc(32, 7),
    trustedClientKey: async () => "fictional-client",
    getAdminSessionFn: async () => null,
    env: { NODE_ENV: "test", AZURE_SQL_SERVER: "sql-myblog-18091996", AZURE_SQL_DATABASE: "blog-staging" },
    logger: { error() {} },
  });
  const login = await service.login(new Request("http://localhost/login", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }),
  }));
  const cookie = login.headers.get("set-cookie").split(";", 1)[0];
  assert.equal((await service.read(new Request("http://localhost/tree", { headers: { cookie } }))).status, 503);
  assert.equal(connections, 0);
});

test("SQL timeout denies persistent reads without acquiring genealogy connection", async () => {
  const pool = mockSqlPool();
  const store = createStore(pool);
  await store.initializeCredential({ hash });
  let connections = 0;
  const service = createPersistentGenealogySecurity({
    getSecurityPool: async () => pool.lease(),
    getAdminSecurityPool: async () => pool.lease(),
    createSecurityTransaction: mockTransaction,
    getGenealogyPool: async () => { connections += 1; return {}; },
    rateLimitHmacKey: Buffer.alloc(32, 7),
    trustedClientKey: async () => "fictional-client",
    getAdminSessionFn: async () => null,
    env: { NODE_ENV: "test", AZURE_SQL_SERVER: "sql-myblog-18091996", AZURE_SQL_DATABASE: "blog-staging" },
    logger: { error() {} },
  });
  const login = await service.login(new Request("http://localhost/login", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }),
  }));
  const cookie = login.headers.get("set-cookie").split(";", 1)[0];
  pool.fail("validate-session");
  const read = await service.read(new Request("http://localhost/tree", { headers: { cookie } }));
  assert.equal(read.status, 503);
  assert.equal(connections, 0);
});

test("About page retains its five shared links and existing presentation attributes", async () => {
  const { contactLinks } = await import("../contact-links.mjs");
  const page = await readFile(new URL("../../about/page.js", import.meta.url), "utf8");
  assert.deepEqual(contactLinks, {
    LinkedIn: "https://www.linkedin.com/in/duc-khanh-nguyen-do-93757a17b/",
    GitHub: "https://github.com/nguyenbeo1996",
    Facebook: "https://www.facebook.com/duckhanhnguyen.do/",
    Instagram: "https://www.instagram.com/caubebandao/",
    Email: "https://mail.google.com/mail/?view=cm&fs=1&to=nguyen.ddkhanh@gmail.com",
  });
  for (const name of Object.keys(contactLinks)) {
    assert.match(page, new RegExp(`name: "${name}"[\\s\\S]*?href: contactLinks\\.${name}`));
  }
  assert.match(page, /target="_blank"/);
  assert.match(page, /rel="noopener noreferrer"/);
  assert.match(page, /socialLinks\.map/);
});
