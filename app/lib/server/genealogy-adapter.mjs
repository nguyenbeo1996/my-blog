import "server-only";

const individualColumns = [
  "id", "full_name", "given_name", "surname", "sex", "birth_year",
  "birth_place", "death_year", "death_place", "photo_url", "family_child", "created_at",
];
const familyColumns = ["id", "husband_id", "wife_id", "children_was_null", "created_at"];
const childColumns = ["family_id", "ordinal", "child_value"];

const isId = (value) => typeof value === "string" && value.trim().length > 0;
const isNullableText = (value) => value === null || typeof value === "string";
const isNullableTimestamp = (value) =>
  value === null || (value instanceof Date && Number.isFinite(value.getTime()));

export function adaptGenealogyRows({ individuals, families, family_children: familyChildren }) {
  if (!Array.isArray(individuals) || !Array.isArray(families) || !Array.isArray(familyChildren)) {
    throw new TypeError("Genealogy input requires three row arrays.");
  }

  const errors = [];
  const warnings = [];
  const issue = (list, code, table, row, field) => list.push({ code, table, row, field });
  const validColumns = (record, columns, table, row) => {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      issue(errors, "INVALID_ROW", table, row, null);
      return false;
    }
    let valid = true;
    for (const column of columns) {
      if (!Object.hasOwn(record, column)) {
        issue(errors, "MISSING_COLUMN", table, row, column);
        valid = false;
      }
    }
    return valid;
  };
  const people = new Map();
  const familyMap = new Map();
  const childrenByFamily = new Map();
  const descendants = new Map();
  const neighbors = new Map();
  const parentChildPairs = new Set();
  const partnerPairs = new Set();

  for (const [index, person] of individuals.entries()) {
    if (!validColumns(person, individualColumns, "individuals", index)) continue;
    if (!isId(person.id)) {
      issue(errors, "INVALID_INDIVIDUAL_ID", "individuals", index, "id");
      continue;
    }
    if (people.has(person.id)) {
      issue(errors, "DUPLICATE_INDIVIDUAL_ID", "individuals", index, "id");
      continue;
    }
    people.set(person.id, { row: person, index });
    descendants.set(person.id, new Set());
    neighbors.set(person.id, new Set());
    for (const field of individualColumns.slice(1, -1)) {
      if (!isNullableText(person[field])) issue(errors, "INVALID_TEXT", "individuals", index, field);
    }
    if (typeof person.full_name !== "string" || !person.full_name.trim()) {
      issue(errors, "MISSING_DISPLAY_NAME", "individuals", index, "full_name");
    }
    if (person.family_child !== null && !isId(person.family_child)) {
      issue(errors, "INVALID_FAMILY_REFERENCE", "individuals", index, "family_child");
    }
    if (!isNullableTimestamp(person.created_at)) {
      issue(errors, "INVALID_TIMESTAMP", "individuals", index, "created_at");
    }
  }

  for (const [index, family] of families.entries()) {
    if (!validColumns(family, familyColumns, "families", index)) continue;
    if (!isId(family.id)) {
      issue(errors, "INVALID_FAMILY_ID", "families", index, "id");
      continue;
    }
    if (familyMap.has(family.id)) {
      issue(errors, "DUPLICATE_FAMILY_ID", "families", index, "id");
      continue;
    }
    familyMap.set(family.id, { row: family, index });
    childrenByFamily.set(family.id, []);
    if (typeof family.children_was_null !== "boolean") {
      issue(errors, "INVALID_NULL_MARKER", "families", index, "children_was_null");
    }
    if (!isNullableTimestamp(family.created_at)) {
      issue(errors, "INVALID_TIMESTAMP", "families", index, "created_at");
    }
    const parents = [];
    for (const field of ["husband_id", "wife_id"]) {
      const id = family[field];
      if (id === null) continue;
      if (!isId(id)) {
        issue(errors, "INVALID_INDIVIDUAL_REFERENCE", "families", index, field);
      } else {
        parents.push(id);
        if (!people.has(id)) issue(errors, "MISSING_INDIVIDUAL_REFERENCE", "families", index, field);
      }
    }
    if (parents.length < 2) issue(warnings, "INCOMPLETE_FAMILY", "families", index, null);
    if (parents.length === 0) issue(errors, "FAMILY_WITHOUT_PARENTS", "families", index, null);
    if (parents.length === 2) {
      if (parents[0] === parents[1]) {
        issue(errors, "SELF_PARTNERSHIP", "families", index, null);
      } else {
        const key = JSON.stringify([...parents].sort());
        if (partnerPairs.has(key)) issue(warnings, "REPEATED_PARTNERSHIP", "families", index, null);
        partnerPairs.add(key);
        if (people.has(parents[0]) && people.has(parents[1])) {
          neighbors.get(parents[0]).add(parents[1]);
          neighbors.get(parents[1]).add(parents[0]);
        }
      }
    }
  }

  const ordinals = new Set();
  const memberships = new Set();
  for (const [index, child] of familyChildren.entries()) {
    if (!validColumns(child, childColumns, "family_children", index)) continue;
    if (!isId(child.family_id)) {
      issue(errors, "INVALID_FAMILY_REFERENCE", "family_children", index, "family_id");
      continue;
    }
    const family = familyMap.get(child.family_id);
    if (!family) issue(errors, "MISSING_FAMILY_REFERENCE", "family_children", index, "family_id");
    if (family?.row.children_was_null === true) {
      issue(errors, "NULL_CHILDREN_WITH_ROWS", "family_children", index, "family_id");
    }
    if (!Number.isSafeInteger(child.ordinal) || child.ordinal < 1) {
      issue(errors, "INVALID_ORDINAL", "family_children", index, "ordinal");
    } else {
      const ordinal = JSON.stringify([child.family_id, child.ordinal]);
      if (ordinals.has(ordinal)) issue(errors, "DUPLICATE_ORDINAL", "family_children", index, "ordinal");
      ordinals.add(ordinal);
    }
    if (child.child_value === null) {
      issue(errors, "NULL_CHILD_VALUE", "family_children", index, "child_value");
      continue;
    }
    if (!isId(child.child_value)) {
      issue(errors, "INVALID_INDIVIDUAL_REFERENCE", "family_children", index, "child_value");
      continue;
    }
    if (!people.has(child.child_value)) {
      issue(errors, "MISSING_INDIVIDUAL_REFERENCE", "family_children", index, "child_value");
    }
    const membership = JSON.stringify([child.family_id, child.child_value]);
    if (memberships.has(membership)) {
      issue(errors, "DUPLICATE_CHILD_RELATIONSHIP", "family_children", index, "child_value");
    }
    memberships.add(membership);
    if (!family) continue;
    childrenByFamily.get(child.family_id).push(child);
    for (const parent of [family.row.husband_id, family.row.wife_id]) {
      if (!isId(parent)) continue;
      if (parent === child.child_value) {
        issue(errors, "SELF_PARENT_CHILD", "family_children", index, "child_value");
      }
      if (!people.has(parent) || !people.has(child.child_value)) continue;
      const pair = JSON.stringify([parent, child.child_value]);
      if (parentChildPairs.has(pair)) {
        issue(warnings, "REPEATED_PARENT_CHILD", "family_children", index, "child_value");
      }
      parentChildPairs.add(pair);
      descendants.get(parent).add(child.child_value);
      if (parent !== child.child_value) {
        neighbors.get(parent).add(child.child_value);
        neighbors.get(child.child_value).add(parent);
      }
    }
  }

  for (const [id, person] of people) {
    const familyId = person.row.family_child;
    if (isId(familyId)) {
      if (!familyMap.has(familyId)) {
        issue(errors, "MISSING_FAMILY_REFERENCE", "individuals", person.index, "family_child");
      } else if (!memberships.has(JSON.stringify([familyId, id]))) {
        issue(errors, "CONFLICTING_FAMILY_CHILD", "individuals", person.index, "family_child");
      }
    }
    if (neighbors.get(id).size === 0) issue(warnings, "DISCONNECTED_INDIVIDUAL", "individuals", person.index, "id");
  }

  const visited = new Set();
  let componentCount = 0;
  for (const id of people.keys()) {
    if (visited.has(id)) continue;
    componentCount += 1;
    const pending = [id];
    visited.add(id);
    while (pending.length) {
      for (const neighbor of neighbors.get(pending.pop())) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          pending.push(neighbor);
        }
      }
    }
  }
  if (componentCount > 1) issue(warnings, "DISCONNECTED_COMPONENTS", "individuals", null, null);

  const indegree = new Map([...people.keys()].map((id) => [id, 0]));
  for (const children of descendants.values()) {
    for (const child of children) indegree.set(child, indegree.get(child) + 1);
  }
  const queue = [...indegree.keys()].filter((id) => indegree.get(id) === 0);
  for (let index = 0; index < queue.length; index += 1) {
    for (const child of descendants.get(queue[index])) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) queue.push(child);
    }
  }
  if (queue.length !== people.size) issue(errors, "CIRCULAR_ANCESTRY", "individuals", null, null);

  if (errors.length) return { model: null, errors, warnings };
  return {
    model: {
      people: [...people.values()].map(({ row }) => ({
        id: row.id,
        name: row.full_name,
        givenName: row.given_name,
        surname: row.surname,
        sex: row.sex,
        birthYear: row.birth_year,
        birthPlace: row.birth_place,
        deathYear: row.death_year,
        deathPlace: row.death_place,
        photo: row.photo_url,
        familyChild: row.family_child,
        createdAt: row.created_at,
      })),
      families: [...familyMap.values()].map(({ row }) => {
        const children = [...childrenByFamily.get(row.id)].sort((a, b) => a.ordinal - b.ordinal);
        return {
          id: row.id,
          partnerIds: [row.husband_id, row.wife_id].filter((id) => id !== null),
          childIds: children.map((child) => child.child_value),
          husbandId: row.husband_id,
          wifeId: row.wife_id,
          childrenWasNull: row.children_was_null,
          children: children.map((child) => ({ id: child.child_value, ordinal: child.ordinal })),
          createdAt: row.created_at,
        };
      }),
    },
    errors,
    warnings,
  };
}
