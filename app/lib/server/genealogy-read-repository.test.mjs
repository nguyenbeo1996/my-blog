import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { layoutGraph } from "../../../prototypes/family-tree/graph.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { createGenealogyReadRepository } = await import("./genealogy-read-repository.mjs");

const env = { AZURE_SQL_SERVER: "sql-myblog-18091996.database.windows.net", AZURE_SQL_DATABASE: "blog-staging" };
const person = (id, fields = {}) => ({
  id, full_name: `Fictional ${id}`, given_name: null, surname: null, sex: null,
  birth_year: null, birth_place: null, death_year: null, death_place: null,
  photo_url: null, family_child: null, created_at: null, ...fields,
});
const fixture = () => ({
  individuals: [person("a", { full_name: "Nguyễn Ánh", birth_place: "Thăng Long", birth_year: "1932", photo_url: "private-photo" }),
    person("b"), person("c", { family_child: "f" }), person("d")],
  families: [{ id: "f", husband_id: "a", wife_id: "b", children_was_null: false, created_at: null }],
  family_children: [{ family_id: "f", ordinal: 2, child_value: "d" }, { family_id: "f", ordinal: 1, child_value: "c" }],
});

function setup({ data = fixture(), configured = env, identity = { server_name: "sql-myblog-18091996", database_name: "blog-staging" },
  authorized = true, failQuery = null, rollbackFails = false } = {}) {
  const calls = [];
  const transaction = {
    async begin(level) { calls.push(["begin", level]); },
    request() {
      return { async query(statement) {
        const table = ["individuals", "families", "family_children"].find((name) => statement.includes(`[genealogy].[${name}]`));
        const operation = table ?? "identity";
        calls.push(["query", operation, statement]);
        if (operation === failQuery) throw new Error("synthetic SQL failure");
        return { recordset: table ? structuredClone(data[table]) : [identity] };
      } };
    },
    async commit() { calls.push(["commit"]); },
    async rollback() { calls.push(["rollback"]); if (rollbackFails) throw new Error("synthetic rollback failure"); },
  };
  const repository = createGenealogyReadRepository({
    env: configured,
    requireReadAccess: async () => { calls.push(["authorize"]); if (!authorized) throw new Error("denied"); },
    getPool: async () => { calls.push(["pool"]); return {}; },
    createTransaction: () => transaction,
  });
  return { repository, calls };
}

test("authorized read verifies identity and maps complete ordered private graph", async () => {
  const { repository, calls } = setup();
  const result = await repository.read();
  assert.deepEqual(result.counts, { individuals: 4, families: 1, childMemberships: 2 });
  assert.equal(result.model.people[0].name, "Nguyễn Ánh");
  assert.equal(result.model.people[0].birthPlace, "Thăng Long");
  assert.equal(result.model.people[0].birthYear, "1932");
  assert.equal(result.model.people[0].photo, "private-photo");
  assert.deepEqual(result.model.families[0].childIds, ["c", "d"]);
  const graph = await layoutGraph(result.model);
  assert.equal(graph.nodes.filter((node) => node.type === "person").length, 4);
  assert.deepEqual(calls.map((call) => call[1] === undefined ? call[0] : call[0] === "query" ? call[1] : call[0]),
    ["authorize", "pool", "begin", "identity", "individuals", "families", "family_children", "commit"]);
  const statements = calls.filter((call) => call[0] === "query").map((call) => call[2]);
  assert.ok(statements.every((statement) => /^\s*SELECT\b/i.test(statement)));
});

test("unauthorized callers and wrong configured target never acquire a connection", async () => {
  for (const options of [{ authorized: false }, { configured: { ...env, AZURE_SQL_DATABASE: "production" } }]) {
    const { repository, calls } = setup(options);
    await assert.rejects(repository.read());
    assert.deepEqual(calls, [["authorize"]]);
  }
});

test("wrong connected identity aborts before genealogy queries", async () => {
  const { repository, calls } = setup({ identity: { server_name: "other", database_name: "blog-staging" } });
  await assert.rejects(repository.read(), (error) => error.code === "TARGET_MISMATCH");
  assert.deepEqual(calls.filter((call) => call[0] === "query").map((call) => call[1]), ["identity"]);
  assert.equal(calls.at(-1)[0], "rollback");
});

test("database failure and invalid relationships roll back without returning partial graph", async () => {
  const invalid = fixture();
  invalid.family_children[0].child_value = "nonexistent";
  for (const options of [{ data: invalid }, { failQuery: "families" }]) {
    const { repository, calls } = setup(options);
    await assert.rejects(repository.read());
    assert.equal(calls.at(-1)[0], "rollback");
    assert.equal(calls.some((call) => call[0] === "commit"), false);
  }
});

test("reports rollback failure instead of hiding it", async () => {
  const { repository } = setup({ failQuery: "individuals", rollbackFails: true });
  await assert.rejects(repository.read(), AggregateError);
});
