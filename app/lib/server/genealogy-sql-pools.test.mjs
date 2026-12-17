import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const { createGenealogySecurityPoolProvider } = await import("./genealogy-sql-pools.mjs");

const env = {
  AZURE_SQL_SERVER: "sql-myblog-18091996.database.windows.net",
  AZURE_SQL_DATABASE: "blog-staging",
  AZURE_SQL_GENEALOGY_VISITOR_USERNAME: "genealogy_security_visitor",
  AZURE_SQL_GENEALOGY_VISITOR_PASSWORD: "synthetic-password",
};

function fixture(row = {
  server_name: "sql-myblog-18091996",
  database_name: "blog-staging",
  user_name: "genealogy_security_visitor",
}) {
  const configs = [];
  const pools = [];
  const createPool = (config) => {
    configs.push(config);
    const pool = {
      closed: false,
      on() {},
      async connect() {},
      request() { return { async query() { return { recordset: [row] }; } }; },
      async close() { this.closed = true; },
    };
    pools.push(pool);
    return pool;
  };
  return { configs, pools, createPool };
}

test("leases a verified exclusive pool for each operation", async () => {
  const mock = fixture();
  const provider = createGenealogySecurityPoolProvider("visitor", { env, createPool: mock.createPool });
  const first = await provider();
  const second = await provider();
  assert.notEqual(first, second);
  assert.deepEqual(mock.configs[0].pool, { min: 0, max: 1 });
  assert.equal(mock.configs[0].options.trustServerCertificate, false);
  await first.close();
  await second.close();
});

test("rejects unexpected configuration before connecting", async () => {
  const mock = fixture();
  for (const overrides of [
    { AZURE_SQL_DATABASE: "production" },
    { AZURE_SQL_GENEALOGY_VISITOR_USERNAME: "blogadmin" },
    { AZURE_SQL_GENEALOGY_VISITOR_PASSWORD: "" },
  ]) {
    const provider = createGenealogySecurityPoolProvider("visitor", {
      env: { ...env, ...overrides }, createPool: mock.createPool,
    });
    await assert.rejects(provider());
  }
  assert.equal(mock.pools.length, 0);
});

test("closes and rejects a pool when connected identity does not match", async () => {
  const mock = fixture({ server_name: "other", database_name: "blog-staging", user_name: "genealogy_security_visitor" });
  const provider = createGenealogySecurityPoolProvider("visitor", { env, createPool: mock.createPool });
  await assert.rejects(provider());
  assert.equal(mock.pools[0].closed, true);
});
