import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { layoutGraph, validateGraph } from "../../../prototypes/family-tree/graph.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { adaptGenealogyRows } = await import("./genealogy-adapter.mjs");

function individual(id, overrides = {}) {
  return {
    id, full_name: `Fictional ${id}`, given_name: null, surname: null, sex: null,
    birth_year: null, birth_place: null, death_year: null, death_place: null,
    photo_url: null, family_child: null, created_at: null, ...overrides,
  };
}

function fixture() {
  return {
    individuals: [
      individual("P-A", {
        given_name: "A", birth_year: "1996", birth_place: "Đà Nẵng — quê gốc",
        photo_url: "private-photo-key", created_at: new Date("2020-01-01T00:00:00Z"),
      }),
      individual("p-b"),
      individual("child-1", { family_child: "Fam-1" }),
      individual("child-2", { family_child: "Fam-1" }),
      individual("partner"),
      individual("grandchild", { family_child: "Fam-2" }),
      individual("isolated"),
    ],
    families: [
      { id: "Fam-1", husband_id: "P-A", wife_id: "p-b", children_was_null: false, created_at: null },
      { id: "Fam-2", husband_id: "child-1", wife_id: "partner", children_was_null: false, created_at: null },
      { id: "Fam-3", husband_id: null, wife_id: "child-2", children_was_null: true, created_at: null },
    ],
    family_children: [
      { family_id: "Fam-1", ordinal: 2, child_value: "child-2" },
      { family_id: "Fam-2", ordinal: 1, child_value: "grandchild" },
      { family_id: "Fam-1", ordinal: 1, child_value: "child-1" },
    ],
  };
}

const codes = (issues) => issues.map((issue) => issue.code);

test("maps SQL rows without changing IDs, nulls, sibling order, or family relationships", async () => {
  const rows = fixture();
  const before = structuredClone(rows);
  const { model, errors, warnings } = adaptGenealogyRows(rows);
  assert.deepEqual(rows, before);
  assert.deepEqual(errors, []);
  assert.deepEqual(codes(warnings).sort(), [
    "DISCONNECTED_COMPONENTS", "DISCONNECTED_INDIVIDUAL", "INCOMPLETE_FAMILY",
  ]);
  assert.deepEqual(model.people[0], {
    id: "P-A", name: "Fictional P-A", givenName: "A", surname: null, sex: null,
    birthYear: "1996", birthPlace: "Đà Nẵng — quê gốc", deathYear: null, deathPlace: null,
    photo: "private-photo-key", familyChild: null, createdAt: new Date("2020-01-01T00:00:00Z"),
  });
  assert.equal(Object.hasOwn(model.people[0], "birthDate"), false);
  assert.equal(model.people[0].birthPlace, "Đà Nẵng — quê gốc");
  assert.deepEqual(model.families[0], {
    id: "Fam-1", partnerIds: ["P-A", "p-b"], childIds: ["child-1", "child-2"],
    husbandId: "P-A", wifeId: "p-b", childrenWasNull: false,
    children: [{ id: "child-1", ordinal: 1 }, { id: "child-2", ordinal: 2 }], createdAt: null,
  });
  assert.deepEqual(model.families[2].partnerIds, ["child-2"]);
  assert.equal(model.families[2].husbandId, null);
  assert.equal(model.families[2].childrenWasNull, true);
  assert.deepEqual(model.families[2].childIds, []);
  assert.deepEqual(model.families[1].childIds, ["grandchild"]);
  validateGraph(model);
  const graph = await layoutGraph(model);
  assert.deepEqual(new Set(graph.nodes.filter((node) => node.type === "person").map((node) => node.data.person.id)),
    new Set(rows.individuals.map((row) => row.id)));
  assert.deepEqual(new Set(graph.edges.map((edge) => edge.data.familyId)), new Set(["Fam-1", "Fam-2"]));
});

test("reports invalid source relationships and never returns a partial graph", () => {
  const cases = [
    ["MISSING_INDIVIDUAL_REFERENCE", (rows) => { rows.families[0].husband_id = "missing"; }],
    ["MISSING_INDIVIDUAL_REFERENCE", (rows) => { rows.family_children[0].child_value = "missing"; }],
    ["MISSING_FAMILY_REFERENCE", (rows) => { rows.family_children[0].family_id = "missing"; }],
    ["MISSING_FAMILY_REFERENCE", (rows) => { rows.individuals[2].family_child = "missing"; }],
    ["DUPLICATE_CHILD_RELATIONSHIP", (rows) => {
      rows.family_children.push({ family_id: "Fam-1", ordinal: 3, child_value: "child-1" });
    }],
    ["DUPLICATE_ORDINAL", (rows) => { rows.family_children[0].ordinal = 1; }],
    ["SELF_PARTNERSHIP", (rows) => { rows.families[0].wife_id = "P-A"; }],
    ["SELF_PARENT_CHILD", (rows) => { rows.family_children[0].child_value = "P-A"; }],
    ["CONFLICTING_FAMILY_CHILD", (rows) => { rows.individuals[2].family_child = "Fam-2"; }],
    ["NULL_CHILD_VALUE", (rows) => { rows.family_children[0].child_value = null; }],
    ["FAMILY_WITHOUT_PARENTS", (rows) => { rows.families[0].husband_id = null; rows.families[0].wife_id = null; }],
    ["NULL_CHILDREN_WITH_ROWS", (rows) => { rows.families[0].children_was_null = true; }],
    ["MISSING_DISPLAY_NAME", (rows) => { rows.individuals[0].full_name = null; }],
    ["DUPLICATE_INDIVIDUAL_ID", (rows) => { rows.individuals.push({ ...rows.individuals[0] }); }],
    ["DUPLICATE_FAMILY_ID", (rows) => { rows.families.push({ ...rows.families[0] }); }],
    ["INVALID_ORDINAL", (rows) => { rows.family_children[0].ordinal = 0; }],
    ["INVALID_TIMESTAMP", (rows) => { rows.individuals[0].created_at = undefined; }],
    ["MISSING_COLUMN", (rows) => { delete rows.individuals[0].birth_year; }],
  ];
  for (const [expected, mutate] of cases) {
    const rows = fixture();
    mutate(rows);
    const result = adaptGenealogyRows(rows);
    assert.equal(result.model, null, expected);
    assert.ok(codes(result.errors).includes(expected), expected);
    assert.ok(result.errors.every((error) =>
      typeof error.code === "string" && Object.hasOwn(error, "table") &&
      Object.hasOwn(error, "row") && Object.hasOwn(error, "field")));
  }
});

test("warns about separate family branches even when everyone has relatives", () => {
  const rows = {
    individuals: ["a", "b", "c", "d"].map((id) => individual(id)),
    families: [
      { id: "one", husband_id: "a", wife_id: "b", children_was_null: false, created_at: null },
      { id: "two", husband_id: "c", wife_id: "d", children_was_null: false, created_at: null },
    ],
    family_children: [],
  };
  const { model, errors, warnings } = adaptGenealogyRows(rows);
  assert.ok(model);
  assert.deepEqual(errors, []);
  assert.deepEqual(codes(warnings), ["DISCONNECTED_COMPONENTS"]);
});

test("detects circular ancestry across multiple generations", () => {
  const rows = fixture();
  rows.families.push({
    id: "cycle", husband_id: "grandchild", wife_id: null, children_was_null: false, created_at: null,
  });
  rows.family_children.push({ family_id: "cycle", ordinal: 1, child_value: "P-A" });
  const { model, errors } = adaptGenealogyRows(rows);
  assert.equal(model, null);
  assert.ok(codes(errors).includes("CIRCULAR_ANCESTRY"));
});

test("keeps multiple source family relationships and warns about repeated pairs", async () => {
  const rows = fixture();
  rows.families.push({
    id: "Fam-4", husband_id: "P-A", wife_id: "p-b", children_was_null: false, created_at: null,
  });
  rows.family_children.push({ family_id: "Fam-4", ordinal: 4, child_value: "child-1" });
  const { model, errors, warnings } = adaptGenealogyRows(rows);
  assert.deepEqual(errors, []);
  assert.ok(codes(warnings).includes("REPEATED_PARTNERSHIP"));
  assert.ok(codes(warnings).includes("REPEATED_PARENT_CHILD"));
  assert.deepEqual(model.families.at(-1).children, [{ id: "child-1", ordinal: 4 }]);
  assert.equal(model.people.find((person) => person.id === "child-1").familyChild, "Fam-1");
  validateGraph(model);
  const graph = await layoutGraph(model);
  assert.ok(graph.edges.some((edge) => edge.data.familyId === "Fam-4"));
});

test("compares IDs exactly without changing case or trimming whitespace", () => {
  const rows = fixture();
  rows.family_children[0].child_value = "CHILD-2";
  assert.ok(codes(adaptGenealogyRows(rows).errors).includes("MISSING_INDIVIDUAL_REFERENCE"));
  rows.family_children[0].child_value = "child-2 ";
  assert.ok(codes(adaptGenealogyRows(rows).errors).includes("MISSING_INDIVIDUAL_REFERENCE"));
  assert.throws(() => adaptGenealogyRows({ individuals: [], families: [] }), TypeError);
});
