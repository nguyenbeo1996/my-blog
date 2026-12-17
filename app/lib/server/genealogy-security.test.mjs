import assert from "node:assert/strict";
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

const { AdminAuthenticationError, AdminAuthorizationError } = await import("./admin-auth.js");
const { createGenealogySecurity, hashSharedPassword, verifySharedPassword } = await import("./genealogy-security.mjs");
const testPassword = "synthetic-only-passphrase";
const secondPassword = "another-synthetic-passphrase";
const initialHash = await hashSharedPassword(testPassword);

function fakeStore() {
  let credential = { hash: initialHash, version: 1 };
  const sessions = new Map();
  const attempts = new Map();
  return {
    async consumeAttempt({ clientKey, now }) {
      const window = Math.floor(now / 900000);
      const global = `global:${window}`;
      const client = `client:${clientKey}:${window}`;
      const globalCount = (attempts.get(global) ?? 0) + 1;
      const clientCount = (attempts.get(client) ?? 0) + 1;
      attempts.set(global, globalCount);
      attempts.set(client, clientCount);
      return globalCount <= 100 && clientCount <= 5;
    },
    async getCredential() { return { ...credential }; },
    async createSessionIfCurrent({ tokenHash, credentialVersion, expiresAt }) {
      if (credential.version !== credentialVersion) return false;
      sessions.set(tokenHash, { credentialVersion, expiresAt });
      return true;
    },
    async isSessionValid({ tokenHash, now }) {
      const session = sessions.get(tokenHash);
      return Boolean(session && session.credentialVersion === credential.version && now < session.expiresAt);
    },
    async rotateCredential({ hash }) {
      credential = { hash, version: credential.version + 1 };
      return true;
    },
  };
}

function setup({ store = fakeStore(), admin = false, clientKey = "trusted-test-client", env = { NODE_ENV: "test" } } = {}) {
  let clock = 1700000000000;
  const logs = [];
  let reads = 0;
  let writes = 0;
  const service = createGenealogySecurity({
    store,
    env,
    now: () => clock,
    trustedClientKey: async () => clientKey,
    getAdminSessionFn: async () => admin ? { user: { isAdmin: true } } : null,
    requireAdminFn: async () => {
      if (!admin) throw new AdminAuthenticationError();
      return { user: { isAdmin: true } };
    },
    readGenealogy: async () => { reads += 1; return { people: [{ id: "fictional" }], families: [] }; },
    writeGenealogy: async () => { writes += 1; return { ok: true }; },
    logger: { error: (...args) => logs.push(args) },
  });
  return { service, logs, counts: () => ({ reads, writes }), setTime: (value) => { clock = value; }, time: () => clock };
}

function request(path, { method = "POST", password, origin = "http://localhost", cookie, contentType = ["/login", "/rotate"].includes(path) ? "application/x-www-form-urlencoded" : "application/json" } = {}) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      ...(origin === null ? {} : { origin }),
      ...(contentType === null ? {} : { "content-type": contentType }),
      ...(cookie ? { cookie } : {}),
    },
    ...(method === "GET" ? {} : {
      body: contentType === "application/x-www-form-urlencoded"
        ? new URLSearchParams({ password }).toString()
        : JSON.stringify({ password }),
    }),
  });
}

function cookieOf(result) {
  return result.headers.get("set-cookie")?.split(";", 1)[0];
}

test("scrypt uses unique salts, checks passwords, and rejects malformed stored hashes", async () => {
  const otherHash = await hashSharedPassword(testPassword);
  assert.notEqual(otherHash, initialHash);
  assert.equal(await verifySharedPassword(testPassword, initialHash), true);
  assert.equal(await verifySharedPassword("incorrect", initialHash), false);
  await assert.rejects(hashSharedPassword("too-short"), TypeError);
  await assert.rejects(verifySharedPassword(testPassword, "invalid"), /Invalid stored credential/);
});

test("anonymous denied; visitor session reads, expires, and cannot write", async () => {
  const { service, counts, time, setTime } = setup();
  const anonymous = await service.read(request("/tree", { method: "GET" }));
  assert.equal(anonymous.status, 401);
  assert.deepEqual(counts(), { reads: 0, writes: 0 });
  assert.equal((await service.login(request("/login", { password: "wrong" }))).status, 401);
  const login = await service.login(request("/login", { password: testPassword }));
  assert.equal(login.status, 200);
  const loginBody = JSON.stringify(await login.json());
  assert.deepEqual(JSON.parse(loginBody), { ok: true });
  assert.equal(loginBody.includes(testPassword), false);
  assert.equal(loginBody.includes(initialHash), false);
  assert.equal(JSON.stringify(service).includes(testPassword), false);
  assert.match(login.headers.get("set-cookie"), /^__Host-genealogy_session=[A-Za-z0-9_-]+; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/);
  const cookie = cookieOf(login);
  const read = await service.read(request("/tree", { method: "GET", cookie }));
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), { people: [{ id: "fictional" }], families: [] });
  assert.equal(read.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(read.headers.get("vary"), "Cookie");
  assert.equal(read.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await service.write(request("/write", { cookie, password: "unused" }))).status, 401);
  assert.equal(counts().writes, 0);
  assert.equal((await service.read(request("/tree", { method: "GET", cookie: `${cookie}; ${cookie}` }))).status, 401);
  assert.equal((await service.read(request("/tree", { method: "GET", cookie: "__Host-genealogy_session=invalid" }))).status, 401);
  setTime(time() + 12 * 60 * 60 * 1000);
  assert.equal((await service.read(request("/tree", { method: "GET", cookie }))).status, 401);
  assert.equal(counts().reads, 1);
});

test("admin rotation revokes old sessions and old password, while new password works", async () => {
  const store = fakeStore();
  const visitor = setup({ store });
  const admin = setup({ store, admin: true });
  const oldCookie = cookieOf(await visitor.service.login(request("/login", { password: testPassword })));
  const anotherOldCookie = cookieOf(await visitor.service.login(request("/login", { password: testPassword })));
  assert.equal((await visitor.service.rotatePassword(request("/rotate", { password: secondPassword }))).status, 401);
  const rotation = await admin.service.rotatePassword(request("/rotate", { password: secondPassword }));
  assert.equal(rotation.status, 200);
  const rotationBody = JSON.stringify(await rotation.json());
  assert.equal(rotationBody.includes(secondPassword), false);
  assert.equal(rotationBody.includes(initialHash), false);
  assert.equal((await visitor.service.read(request("/tree", { method: "GET", cookie: oldCookie }))).status, 401);
  assert.equal((await visitor.service.read(request("/tree", { method: "GET", cookie: anotherOldCookie }))).status, 401);
  assert.equal((await visitor.service.login(request("/login", { password: testPassword }))).status, 401);
  const newLogin = await visitor.service.login(request("/login", { password: secondPassword }));
  assert.equal(newLogin.status, 200);
  assert.equal((await visitor.service.read(request("/tree", { method: "GET", cookie: cookieOf(newLogin) }))).status, 200);
  assert.equal((await admin.service.read(request("/tree", { method: "GET" }))).status, 200);
  assert.equal((await admin.service.write(request("/write", { password: "unused" }))).status, 200);
});

test("rotation racing with login cannot issue a stale session", async () => {
  const store = fakeStore();
  const create = store.createSessionIfCurrent;
  store.createSessionIfCurrent = async (input) => {
    await store.rotateCredential({ hash: initialHash });
    return create(input);
  };
  const result = await setup({ store }).service.login(request("/login", { password: testPassword }));
  assert.equal(result.status, 401);
  assert.equal(result.headers.get("set-cookie"), null);
});

test("rate limits are shared across simulated server instances", async () => {
  const store = fakeStore();
  const a = setup({ store });
  const b = setup({ store });
  for (let index = 0; index < 5; index += 1) {
    const result = await (index % 2 ? a : b).service.login(request("/login", { password: "" }));
    assert.equal(result.status, 401);
  }
  assert.equal((await a.service.login(request("/login", { password: testPassword }))).status, 429);
  b.setTime(b.time() + 900000);
  assert.equal((await b.service.login(request("/login", { password: testPassword }))).status, 200);
});

test("origin, content type, and admin checks protect state-changing operations", async () => {
  const admin = setup({ admin: true, env: { NODE_ENV: "production", AUTH_URL: "https://example.test" } });
  assert.equal((await admin.service.rotatePassword(request("/rotate", { password: secondPassword, origin: "https://evil.test" }))).status, 403);
  assert.equal((await admin.service.login(request("/login", { password: testPassword, origin: null }))).status, 403);
  assert.equal((await admin.service.write(request("/write", { password: "unused", origin: "https://evil.test" }))).status, 403);
  assert.equal((await admin.service.rotatePassword(request("/rotate", { password: secondPassword, origin: "https://example.test", contentType: "text/plain" }))).status, 415);
  assert.equal((await admin.service.login(request("/login", { password: testPassword, origin: "https://example.test", contentType: "application/json" }))).status, 415);
  assert.equal((await admin.service.write(request("/write", { method: "GET", origin: "https://example.test" }))).status, 405);
  assert.equal((await admin.service.rotatePassword(request("/rotate", {
    password: "too-short", origin: "https://example.test",
  }))).status, 400);
  assert.equal(admin.counts().writes, 0);
  const missing = setup({ admin: true, env: { NODE_ENV: "production" } });
  assert.equal((await missing.service.rotatePassword(request("/rotate", { password: secondPassword }))).status, 503);
  const store = fakeStore();
  const service = createGenealogySecurity({
    store, env: { NODE_ENV: "test" }, trustedClientKey: async () => "test",
    readGenealogy: async () => ({}), writeGenealogy: async () => ({}),
    requireAdminFn: async () => { throw new AdminAuthorizationError(); },
    getAdminSessionFn: async () => null,
  });
  assert.equal((await service.rotatePassword(request("/rotate", { password: secondPassword }))).status, 403);
});

test("storage failures fail closed without leaking secrets in logs or JSON", async () => {
  for (const method of ["consumeAttempt", "getCredential", "createSessionIfCurrent", "isSessionValid", "rotateCredential"]) {
    const store = fakeStore();
    const visitor = setup({ store });
    const admin = setup({ store, admin: true });
    const cookie = method === "isSessionValid"
      ? cookieOf(await visitor.service.login(request("/login", { password: testPassword })))
      : null;
    store[method] = async () => { throw new Error(`${testPassword} ${initialHash}`); };
    const result = method === "isSessionValid"
      ? await visitor.service.read(request("/tree", { method: "GET", cookie }))
      : method === "rotateCredential"
        ? await admin.service.rotatePassword(request("/rotate", { password: secondPassword }))
        : await visitor.service.login(request("/login", { password: testPassword }));
    assert.equal(result.status, 503, method);
    const json = JSON.stringify(await result.json());
    const logs = JSON.stringify([...visitor.logs, ...admin.logs]);
    for (const secret of [testPassword, secondPassword, initialHash]) {
      assert.equal(json.includes(secret), false);
      assert.equal(logs.includes(secret), false);
    }
    assert.equal(result.headers.get("cache-control"), "private, no-store, max-age=0");
    assert.equal(visitor.counts().reads, 0);
  }
});

test("uninitialized credential with missing bootstrap returns 503 message without failing status", async () => {
  const store = fakeStore();
  store.getCredential = async () => null;
  const admin = setup({ store, admin: true });
  const status = await admin.service.securityStatus(request("/status", { method: "GET" }));
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { initialized: false });
  const init = await admin.service.initializePassword(request("/initialize", {
    password: secondPassword,
    contentType: "application/x-www-form-urlencoded",
  }));
  assert.equal(init.status, 503);
  assert.deepEqual(await init.json(), {
    error: "Password initialization is unavailable: bootstrap credentials are not configured.",
  });
});
