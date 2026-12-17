import ELK from "elkjs/lib/elk.bundled.js";

const PERSON_WIDTH = 170;
const PERSON_HEIGHT = 72;
const PARTNER_GAP = 32;
const GROUP_GAP = 48;

function centerFamilies(rows, components, componentOf, families) {
  const personCenter = (id) => {
    const component = components[componentOf.get(id)];
    return component.x + component.people.indexOf(id) * (PERSON_WIDTH + PARTNER_GAP) + PERSON_WIDTH / 2;
  };
  const average = (ids) => ids.reduce((sum, id) => sum + personCenter(id), 0) / ids.length;

  for (let iteration = 0; iteration < 400; iteration += 1) {
    const gradient = components.map(() => 0);
    for (const family of families) {
      if (!family.childIds.length) continue;
      const difference = average(family.partnerIds) - average(family.childIds);
      for (const id of family.partnerIds) {
        gradient[componentOf.get(id)] += difference / family.partnerIds.length;
      }
      for (const id of family.childIds) {
        gradient[componentOf.get(id)] -= difference / family.childIds.length;
      }
    }

    for (const row of rows.values()) {
      for (let index = 1; index < row.length; index += 1) {
        const left = row[index - 1];
        const right = row[index];
        const extraGap = Math.max(0, right.x - left.x - left.width - GROUP_GAP);
        gradient[left.index] -= extraGap * 0.005;
        gradient[right.index] += extraGap * 0.005;
      }

      // Project each row onto the minimum-spacing constraint.
      const blocks = [];
      let offset = 0;
      for (const component of row) {
        const value = component.x - 0.12 * gradient[component.index] - offset;
        blocks.push({ value, count: 1 });
        while (blocks.length > 1 && blocks.at(-2).value > blocks.at(-1).value) {
          const right = blocks.pop();
          const left = blocks.pop();
          const count = left.count + right.count;
          blocks.push({ value: (left.value * left.count + right.value * right.count) / count, count });
        }
        offset += component.width + GROUP_GAP;
      }
      let index = 0;
      offset = 0;
      for (const block of blocks) {
        for (let count = 0; count < block.count; count += 1) {
          const component = row[index++];
          component.nextX = block.value + offset;
          offset += component.width + GROUP_GAP;
        }
      }
    }
    for (const component of components) component.x = component.nextX;
  }
}

export function roundedConnectorPath(segments, cards = []) {
  const pointKey = (point) => `${point.x},${point.y}`;
  const onSegment = (point, segment) =>
    (segment.x1 === segment.x2 && point.x === segment.x1 &&
      point.y >= Math.min(segment.y1, segment.y2) && point.y <= Math.max(segment.y1, segment.y2)) ||
    (segment.y1 === segment.y2 && point.y === segment.y1 &&
      point.x >= Math.min(segment.x1, segment.x2) && point.x <= Math.max(segment.x1, segment.x2));
  const points = new Map();
  const adjacency = new Map();
  const links = new Set();
  const addPoint = (point) => {
    const key = pointKey(point);
    points.set(key, point);
    if (!adjacency.has(key)) adjacency.set(key, new Set());
    return key;
  };
  const linkKey = (a, b) => JSON.stringify([a, b].sort());

  for (const segment of segments) {
    const split = [{ x: segment.x1, y: segment.y1 }, { x: segment.x2, y: segment.y2 }];
    for (const other of segments) {
      for (const point of [{ x: other.x1, y: other.y1 }, { x: other.x2, y: other.y2 }]) {
        if (onSegment(point, segment)) split.push(point);
      }
      if ((segment.x1 === segment.x2) !== (other.x1 === other.x2)) {
        const point = segment.x1 === segment.x2
          ? { x: segment.x1, y: other.y1 }
          : { x: other.x1, y: segment.y1 };
        if (onSegment(point, segment) && onSegment(point, other)) split.push(point);
      }
    }
    const unique = [...new Map(split.map((point) => [pointKey(point), point])).values()];
    unique.sort((a, b) => segment.x1 === segment.x2 ? a.y - b.y : a.x - b.x);
    for (let index = 1; index < unique.length; index += 1) {
      const a = addPoint(unique[index - 1]);
      const b = addPoint(unique[index]);
      adjacency.get(a).add(b);
      adjacency.get(b).add(a);
    }
  }

  function draw(chain) {
    const start = points.get(chain[0]);
    let path = `M ${start.x} ${start.y}`;
    for (let index = 1; index < chain.length - 1; index += 1) {
      const before = points.get(chain[index - 1]);
      const corner = points.get(chain[index]);
      const after = points.get(chain[index + 1]);
      const incoming = Math.abs(corner.x - before.x) + Math.abs(corner.y - before.y);
      const outgoing = Math.abs(after.x - corner.x) + Math.abs(after.y - corner.y);
      const radius = Math.min(10, incoming / 2, outgoing / 2);
      if ((before.x === corner.x) === (corner.x === after.x) || radius === 0) {
        path += ` L ${corner.x} ${corner.y}`;
        continue;
      }
      const entry = {
        x: corner.x + (before.x - corner.x) * radius / incoming,
        y: corner.y + (before.y - corner.y) * radius / incoming,
      };
      const exit = {
        x: corner.x + (after.x - corner.x) * radius / outgoing,
        y: corner.y + (after.y - corner.y) * radius / outgoing,
      };
      const crossesCard = cards.some((card) =>
        Math.max(entry.x, exit.x, corner.x) > card.x &&
        Math.min(entry.x, exit.x, corner.x) < card.x + PERSON_WIDTH &&
        Math.max(entry.y, exit.y, corner.y) > card.y &&
        Math.min(entry.y, exit.y, corner.y) < card.y + PERSON_HEIGHT
      );
      path += crossesCard
        ? ` L ${corner.x} ${corner.y}`
        : ` L ${entry.x} ${entry.y} Q ${corner.x} ${corner.y} ${exit.x} ${exit.y}`;
    }
    const end = points.get(chain.at(-1));
    return `${path} L ${end.x} ${end.y}`;
  }

  const paths = [];
  function walk(start, next) {
    const chain = [start];
    let previous = start;
    let current = next;
    links.add(linkKey(previous, current));
    while (true) {
      chain.push(current);
      if (adjacency.get(current).size !== 2) break;
      const following = [...adjacency.get(current)].find((key) => key !== previous);
      if (links.has(linkKey(current, following))) break;
      links.add(linkKey(current, following));
      previous = current;
      current = following;
    }
    paths.push(draw(chain));
  }
  for (const [start, neighbors] of adjacency) {
    if (neighbors.size === 2) continue;
    for (const next of neighbors) {
      if (!links.has(linkKey(start, next))) walk(start, next);
    }
  }
  for (const [start, neighbors] of adjacency) {
    for (const next of neighbors) {
      if (!links.has(linkKey(start, next))) walk(start, next);
    }
  }
  return paths.join(" ");
}

export function validateGraph({ people, families }) {
  if (!Array.isArray(people) || !Array.isArray(families)) {
    throw new TypeError("The family graph requires people and families arrays.");
  }

  const personIds = new Set();
  for (const person of people) {
    if (typeof person.id !== "string" || !person.id || personIds.has(person.id)) {
      throw new Error("Individual IDs must be unique non-empty strings.");
    }
    if (typeof person.name !== "string" || !person.name.trim()) {
      throw new Error(`Individual ${person.id} needs a name.`);
    }
    personIds.add(person.id);
  }

  const familyIds = new Set();
  const descendants = new Map(people.map(({ id }) => [id, []]));
  for (const family of families) {
    if (typeof family.id !== "string" || !family.id || familyIds.has(family.id)) {
      throw new Error("Family IDs must be unique non-empty strings.");
    }
    familyIds.add(family.id);
    if (!Array.isArray(family.partnerIds) || !Array.isArray(family.childIds) ||
        family.partnerIds.length < 1 || family.partnerIds.length > 2) {
      throw new Error(`Family ${family.id} needs one or two partners and a child list.`);
    }
    const members = [...family.partnerIds, ...family.childIds];
    if (members.some((id) => !personIds.has(id)) || new Set(members).size !== members.length) {
      throw new Error(`Family ${family.id} has missing or repeated people.`);
    }
    for (const parent of family.partnerIds) {
      descendants.get(parent).push(...family.childIds);
    }
  }

  const active = new Set();
  const visited = new Set();
  function visit(id) {
    if (active.has(id)) throw new Error("Parent-child relationships contain a cycle.");
    if (visited.has(id)) return;
    active.add(id);
    for (const child of descendants.get(id)) visit(child);
    active.delete(id);
    visited.add(id);
  }
  for (const id of personIds) visit(id);
}

export function visibleGraph(model, focusId, generations = null) {
  validateGraph(model);
  if (!model.people.some((person) => person.id === focusId)) {
    throw new Error("The focused person does not exist.");
  }
  if (generations !== null && (!Number.isInteger(generations) || generations < 1)) {
    throw new TypeError("Visible generations must be a positive integer or null.");
  }

  if (generations === null) return model;

  const connections = new Map(model.people.map(({ id }) => [id, []]));
  const connect = (a, b, cost) => {
    connections.get(a).push({ id: b, cost });
    connections.get(b).push({ id: a, cost });
  };
  for (const family of model.families) {
    if (family.partnerIds.length === 2) {
      connect(family.partnerIds[0], family.partnerIds[1], 0);
    }
    for (const parent of family.partnerIds) {
      for (const child of family.childIds) connect(parent, child, 1);
    }
  }

  const distances = new Map([[focusId, 0]]);
  const pending = [focusId];
  while (pending.length) {
    const current = pending.shift();
    for (const neighbor of connections.get(current)) {
      const distance = distances.get(current) + neighbor.cost;
      if (distance <= generations && distance < (distances.get(neighbor.id) ?? Infinity)) {
        distances.set(neighbor.id, distance);
        if (neighbor.cost === 0) pending.unshift(neighbor.id);
        else pending.push(neighbor.id);
      }
    }
  }

  const people = model.people.filter((person) => distances.has(person.id));
  const families = model.families.map((family) => ({
    ...family,
    partnerIds: family.partnerIds.filter((id) => distances.has(id)),
    childIds: family.childIds.filter((id) => distances.has(id)),
  })).filter((family) =>
    family.partnerIds.length > 0 &&
    (family.partnerIds.length > 1 || family.childIds.length > 0)
  );
  return { people, families };
}

export async function layoutGraph(model) {
  validateGraph(model);
  if (!model.people.length) return { nodes: [], edges: [] };

  const peopleById = new Map(model.people.map((person) => [person.id, person]));
  const partners = new Map(model.people.map((person) => [person.id, new Set()]));
  for (const family of model.families) {
    if (family.partnerIds.length === 2) {
      const [a, b] = family.partnerIds;
      partners.get(a).add(b);
      partners.get(b).add(a);
    }
  }

  const components = [];
  const componentOf = new Map();
  for (const person of model.people) {
    if (componentOf.has(person.id)) continue;
    const members = [];
    const pending = [person.id];
    componentOf.set(person.id, components.length);
    while (pending.length) {
      const id = pending.pop();
      members.push(id);
      for (const partner of partners.get(id)) {
        if (!componentOf.has(partner)) {
          componentOf.set(partner, components.length);
          pending.push(partner);
        }
      }
    }
    const unplaced = new Set(members);
    const order = [];
    let current = members.find((id) => partners.get(id).size === 1) ?? members[0];
    while (unplaced.size) {
      order.push(current);
      unplaced.delete(current);
      current = [...partners.get(current)].find((id) => unplaced.has(id)) ?? unplaced.values().next().value;
    }
    components.push({ id: `group:${components.length}`, people: order, rank: 0 });
  }

  function rankGroups() {
    const outgoing = components.map(() => new Set());
    const indegree = components.map(() => 0);
    for (const component of components) component.rank = 0;
    for (const family of model.families) {
      for (const parent of family.partnerIds) {
        const parentGroup = componentOf.get(parent);
        for (const child of family.childIds) {
          const childGroup = componentOf.get(child);
          if (parentGroup === childGroup) return null;
          if (!outgoing[parentGroup].has(childGroup)) {
            outgoing[parentGroup].add(childGroup);
            indegree[childGroup] += 1;
          }
        }
      }
    }
    const ready = components.map((_, index) => index).filter((index) => indegree[index] === 0);
    let processed = 0;
    while (ready.length) {
      const index = ready.shift();
      processed += 1;
      for (const child of outgoing[index]) {
        components[child].rank = Math.max(components[child].rank, components[index].rank + 1);
        indegree[child] -= 1;
        if (indegree[child] === 0) ready.push(child);
      }
    }
    return processed === components.length ? outgoing : null;
  }

  let outgoing = rankGroups();
  if (!outgoing) {
    // Conflicting partner generations cannot all share a row; retain each person and relationship.
    components.length = 0;
    componentOf.clear();
    model.people.forEach((person, index) => {
      componentOf.set(person.id, index);
      components.push({ id: `group:${index}`, people: [person.id], rank: 0 });
    });
    outgoing = rankGroups();
  }

  const result = await new ELK().layout({
    id: "family-tree",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.spacing.nodeNode": String(GROUP_GAP),
      "elk.layered.spacing.nodeNodeBetweenLayers": "90",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
    },
    children: components.map((component) => ({
      id: component.id,
      width: component.people.length * PERSON_WIDTH + (component.people.length - 1) * PARTNER_GAP,
      height: PERSON_HEIGHT,
    })),
    edges: outgoing.flatMap((targets, index) => [...targets].map((target) => ({
      id: `group-edge:${index}:${target}`,
      sources: [components[index].id],
      targets: [components[target].id],
    }))),
  });

  const elkPositions = new Map(result.children.map((node) => [node.id, node.x]));
  const familyCounts = new Map();
  for (const family of model.families) {
    const rank = Math.max(...family.partnerIds.map((id) => components[componentOf.get(id)].rank));
    familyCounts.set(rank, (familyCounts.get(rank) ?? 0) + 1);
  }
  const rowGap = Math.max(100, 50 + Math.max(0, ...familyCounts.values()) * 14);
  const positions = new Map();
  const rows = new Map();
  for (const [index, component] of components.entries()) {
    component.index = index;
    component.width = component.people.length * PERSON_WIDTH + (component.people.length - 1) * PARTNER_GAP;
    if (!rows.has(component.rank)) rows.set(component.rank, []);
    rows.get(component.rank).push(component);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => elkPositions.get(a.id) - elkPositions.get(b.id));
    let right = -Infinity;
    for (const component of row) {
      component.x = Math.max(elkPositions.get(component.id), right + GROUP_GAP);
      right = component.x + component.width;
    }
  }
  for (const rank of [...rows.keys()].sort((a, b) => a - b)) {
    if (rank === 0) continue;
    const row = rows.get(rank);
    const targets = new Map(row.map((component) => [component.index, []]));
    for (const family of model.families) {
      const parentCenter = family.partnerIds.reduce((sum, id) => {
        const component = components[componentOf.get(id)];
        return sum + component.x + component.people.indexOf(id) * (PERSON_WIDTH + PARTNER_GAP) + PERSON_WIDTH / 2;
      }, 0) / family.partnerIds.length;
      for (const id of family.childIds) {
        const values = targets.get(componentOf.get(id));
        if (values) values.push(parentCenter);
      }
    }
    const target = (component) => {
      const values = targets.get(component.index);
      return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : component.x;
    };
    const start = Math.min(...row.map((component) => component.x));
    row.sort((a, b) => target(a) - target(b));
    let x = start;
    for (const component of row) {
      component.x = x;
      x += component.width + GROUP_GAP;
    }
  }
  centerFamilies(rows, components, componentOf, model.families);
  for (const [rank, row] of rows) {
    for (const component of row) {
      component.people.forEach((id, index) => {
        positions.set(id, { x: Math.round(component.x) + index * (PERSON_WIDTH + PARTNER_GAP), y: 20 + rank * (PERSON_HEIGHT + rowGap) });
      });
    }
  }

  const cards = [...positions.values()];
  const maxRight = Math.max(...[...positions.values()].map((position) => position.x + PERSON_WIDTH));
  const familyLane = new Map();
  const edges = [];
  for (const [familyIndex, family] of model.families.entries()) {
    const parentPositions = family.partnerIds.map((id) => positions.get(id));
    const parent = parentPositions.reduce((lowest, position) => position.y > lowest.y ? position : lowest);
    const rank = Math.max(...family.partnerIds.map((id) => components[componentOf.get(id)].rank));
    const lane = familyLane.get(rank) ?? 0;
    familyLane.set(rank, lane + 1);
    const segments = [];
    const line = (x1, y1, x2, y2) => {
      if (x1 !== x2 || y1 !== y2) segments.push({ x1, y1, x2, y2 });
    };
    let junctionX = parent.x + PERSON_WIDTH / 2;
    let junctionY = parent.y + PERSON_HEIGHT;
    if (family.partnerIds.length === 2) {
      const pair = parentPositions.sort((a, b) => a.x - b.x);
      if (pair[0].y !== pair[1].y) {
        junctionX = maxRight + 35 + familyIndex * 16;
        junctionY = parent.y + PERSON_HEIGHT + 12 + lane * 12;
        for (const position of pair) {
          const x = position.x + PERSON_WIDTH / 2;
          const exitY = position.y + PERSON_HEIGHT + 12 + lane * 12;
          line(x, position.y + PERSON_HEIGHT, x, exitY);
          line(x, exitY, junctionX, exitY);
          line(junctionX, exitY, junctionX, junctionY);
        }
      } else if (pair[1].x - (pair[0].x + PERSON_WIDTH) === PARTNER_GAP) {
        junctionX = pair[0].x + PERSON_WIDTH + PARTNER_GAP / 2;
        junctionY = pair[0].y + PERSON_HEIGHT / 2;
        line(pair[0].x + PERSON_WIDTH, junctionY, pair[1].x, junctionY);
      } else {
        junctionX = (pair[0].x + pair[1].x + PERSON_WIDTH) / 2;
        junctionY = pair[0].y + PERSON_HEIGHT + 12 + lane * 12;
        for (const position of pair) {
          const x = position.x + PERSON_WIDTH / 2;
          line(x, position.y + PERSON_HEIGHT, x, junctionY);
        }
        line(pair[0].x + PERSON_WIDTH / 2, junctionY, pair[1].x + PERSON_WIDTH / 2, junctionY);
      }
    }

    const childrenByRank = new Map();
    for (const id of family.childIds) {
      const childRank = components[componentOf.get(id)].rank;
      if (!childrenByRank.has(childRank)) childrenByRank.set(childRank, []);
      childrenByRank.get(childRank).push(positions.get(id));
    }
    for (const [childRank, children] of childrenByRank) {
      const childTop = children[0].y;
      const busY = childRank === rank + 1
        ? parent.y + PERSON_HEIGHT + 35 + lane * 12
        : childTop - 20 - lane * 12;
      if (childRank === rank + 1) {
        line(junctionX, junctionY, junctionX, busY);
      } else {
        const exitY = parent.y + PERSON_HEIGHT + 16 + lane * 12;
        const corridorX = maxRight + 35 + lane * 16;
        line(junctionX, junctionY, junctionX, exitY);
        line(junctionX, exitY, corridorX, exitY);
        line(corridorX, exitY, corridorX, busY);
        line(corridorX, busY, junctionX, busY);
      }
      const childXs = children.map((child) => child.x + PERSON_WIDTH / 2);
      line(Math.min(junctionX, ...childXs), busY, Math.max(junctionX, ...childXs), busY);
      for (const x of childXs) line(x, busY, x, childTop);
    }
    const target = family.childIds[0] ?? family.partnerIds[1];
    if (target && segments.length) {
      edges.push({
        id: `family:${family.id}`,
        source: `person:${family.partnerIds[0]}`,
        target: `person:${target}`,
        type: "family",
        data: { familyId: family.id, segments, path: roundedConnectorPath(segments, cards) },
        selectable: false,
      });
    }
  }

  const nodes = model.people.map((person) => ({
      id: `person:${person.id}`,
      type: "person",
      position: positions.get(person.id),
      data: { person: peopleById.get(person.id) },
      selectable: true,
      draggable: false,
    }));
  const maxConnectorX = Math.max(maxRight, ...edges.flatMap((edge) =>
    edge.data.segments.flatMap((segment) => [segment.x1, segment.x2])
  ));
  if (maxConnectorX > maxRight) {
    nodes.push({
      id: "layout-boundary",
      type: "boundary",
      position: { x: maxConnectorX, y: 20 },
      data: {},
      style: { width: 1, height: 1, opacity: 0, pointerEvents: "none" },
      selectable: false,
      draggable: false,
      focusable: false,
    });
  }
  return { nodes, edges };
}
