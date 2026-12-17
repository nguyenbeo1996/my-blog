"use client";

/* eslint-disable @next/next/no-img-element -- The standalone preview uses synthetic data URLs, not Next image optimization. */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  BaseEdge,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import { layoutGraph, visibleGraph } from "./graph.mjs";
import { contactLinks } from "../../app/lib/contact-links.mjs";
import { translations } from "../../app/translations.js";

function PersonNode({ data }) {
  const { person, selected, onSelect, labels } = data;
  return (
    <button
      type="button"
      className={`person-card tone-${person.tone || "neutral"}${selected ? " is-selected" : ""}`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(person.id);
      }}
      aria-label={labels.viewPerson.replace("{name}", person.name)}
      aria-pressed={selected}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} />
      {person.photo ? <img src={person.photo} alt="" /> : <span className="avatar-placeholder" aria-hidden="true">●</span>}
      <span className="person-card-text">
        <strong>{person.name}</strong>
        <span>{person.birthYear || "?"}{person.deathYear ? ` – ${person.deathYear}` : ""}</span>
      </span>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </button>
  );
}

function FamilyEdge({ id, data }) {
  return <BaseEdge id={id} path={data.path} interactionWidth={0} style={{ stroke: "#a7adb0", strokeWidth: 1.5 }} />;
}

function BoundaryNode() {
  return <span aria-hidden="true" />;
}

const nodeTypes = { person: PersonNode, boundary: BoundaryNode };
const edgeTypes = { family: FamilyEdge };
const proOptions = { hideAttribution: true };

function relationships(model, personId) {
  const names = new Map(model.people.map((person) => [person.id, person.name]));
  const partners = new Set();
  const parents = new Set();
  const children = new Set();
  for (const family of model.families) {
    if (family.partnerIds.includes(personId)) {
      family.partnerIds.filter((id) => id !== personId).forEach((id) => partners.add(names.get(id)));
      family.childIds.forEach((id) => children.add(names.get(id)));
    }
    if (family.childIds.includes(personId)) {
      family.partnerIds.forEach((id) => parents.add(names.get(id)));
    }
  }
  return { partners: [...partners], parents: [...parents], children: [...children] };
}

function AccessRequest({ labels }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="access-request">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {labels.requestPreview}
      </button>
      <div id={id} hidden={!open}>
        <p>{labels.contactPrompt}</p>
        <div className="access-contacts">
          {Object.entries(contactLinks).map(([name, href]) => (
            <a key={name} href={href} target="_blank" rel="noopener noreferrer">{name}</a>
          ))}
        </div>
      </div>
    </div>
  );
}

function Details({ person, model, realData, labels }) {
  const family = relationships(model, person.id);
  return (
    <aside className="details-panel" aria-label={labels.personDetails}>
      <div className="profile-summary">
        {person.photo ? <img className="profile-photo" src={person.photo} alt="" /> : <span className="profile-photo avatar-placeholder" aria-hidden="true">●</span>}
        <div>
          <span className="eyebrow">{labels.personDetails}</span>
          <h2>{person.name}</h2>
          <p>{labels.selectedPerson}</p>
        </div>
      </div>
      <section className="detail-section">
        <h3>{labels.facts}</h3>
        <dl>
          <div><dt>{labels.born}</dt><dd>{person.birthYear || labels.unknown}</dd></div>
          {person.deathYear && <div><dt>{labels.died}</dt><dd>{person.deathYear}</dd></div>}
        </dl>
      </section>
      <section className="detail-section">
        <h3>{labels.immediateFamily}</h3>
        {[
          [labels.parents, family.parents],
          [labels.partners, family.partners],
          [labels.children, family.children],
        ].map(([label, names]) => (
          <div className="relative-group" key={label}>
            <span>{label}</span>
            <p>{names.length ? names.join(", ") : labels.notRecorded}</p>
          </div>
        ))}
      </section>
      {!realData && <p className="demo-note">{labels.demoNote}</p>}
      {!realData && <AccessRequest labels={labels} />}
    </aside>
  );
}

function FamilyTreeView({ model, initialPersonId, selectedPersonId, onSelectPerson, renderDetails, realData, language }) {
  const [internalSelectedId, setInternalSelectedId] = useState(initialPersonId);
  const requestedId = selectedPersonId ?? internalSelectedId;
  const selectedId = model.people.some((person) => person.id === requestedId) ? requestedId : model.people[0]?.id;
  const [generations, setGenerations] = useState("all");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [layout, setLayout] = useState({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const canvasRef = useRef(null);
  const labels = translations[language].familyTree;
  const pendingView = useRef(
    typeof window !== "undefined" && window.matchMedia("(max-width: 700px)").matches
      ? "center"
      : "fit"
  );
  const { fitView, setCenter, zoomIn, zoomOut } = useReactFlow();
  const selected = model.people.find((person) => person.id === selectedId);
  const isEditing = Boolean(renderDetails);

  const selectPerson = useCallback((id) => {
    if (id === selectedId) {
      const node = layout.nodes.find((item) => item.id === `person:${id}`);
      if (node) setCenter(node.position.x + 85, node.position.y + 36, { zoom: 1.1, duration: 250 });
    } else {
      pendingView.current = "center";
      if (onSelectPerson) onSelectPerson(id);
      else setInternalSelectedId(id);
    }
    setQuery("");
    setSearchOpen(false);
  }, [layout.nodes, selectedId, setCenter, onSelectPerson]);

  useEffect(() => {
    let active = true;
    async function updateLayout() {
      if (isEditing) pendingView.current = "center";
      setLoading(true);
      setError(null);
      try {
        const visible = visibleGraph(
          model,
          selectedId,
          generations === "all" ? null : Number(generations)
        );
        const next = await layoutGraph(visible);
        if (active) setLayout(next);
      } catch {
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    updateLayout();
    return () => { active = false; };
  }, [model, selectedId, generations, isEditing]);

  useEffect(() => {
    if (loading || error || !layout.nodes.length) return undefined;
    const timer = setTimeout(() => {
      if (pendingView.current === "center") {
        const node = layout.nodes.find((item) => item.id === `person:${selectedId}`);
        if (node) setCenter(node.position.x + 85, node.position.y + 36, { zoom: 1.1, duration: 250 });
      } else {
        fitView({ padding: 0.18, duration: 250 });
      }
      pendingView.current = null;
    }, 80);
    return () => clearTimeout(timer);
  }, [layout, loading, error, selectedId, fitView, setCenter]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || loading || error || !layout.nodes.length) return undefined;
    let timer;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      if (window.matchMedia("(min-width: 701px)").matches) {
        timer = setTimeout(() => fitView({ padding: 0.18, duration: 250 }), 100);
      }
    });
    observer.observe(canvas);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [loading, error, layout.nodes.length, fitView]);

  const nodes = useMemo(() => layout.nodes.map((node) =>
    node.type === "person"
      ? { ...node, data: { ...node.data, selected: node.data.person.id === selectedId, onSelect: selectPerson, labels } }
      : node
  ), [layout.nodes, selectedId, selectPerson, labels]);
  const matches = query.trim()
    ? model.people.filter((person) => person.name.toLowerCase().includes(query.trim().toLowerCase()))
    : [];

  function centerSelected() {
    const node = layout.nodes.find((item) => item.id === `person:${selectedId}`);
    if (node) setCenter(node.position.x + 85, node.position.y + 36, { zoom: 1.1, duration: 250 });
  }

  if (!selected) {
    return <p role="alert" className="tree-error">{labels.missingPerson}</p>;
  }

  return (
    <div className="family-app">
      <header className="app-header">
        <strong>{labels.title}</strong>
        <span className="header-divider" aria-hidden="true" />
        <span>{realData ? labels.subtitle : labels.preview}</span>
        <span className="header-view">{labels.familyView}</span>
      </header>
      <div className="family-body">
        {renderDetails ? renderDetails(selected) : <Details person={selected} model={model} realData={realData} labels={labels} />}
        <main className="tree-main">
          <div className="tree-toolbar">
            <span className="people-count">{labels.peopleCount.replace("{shown}", layout.nodes.filter((node) => node.type === "person").length).replace("{total}", model.people.length)}</span>
            <div className="toolbar-controls">
              <label className="generation-label">
                {labels.generations}
                <select
                  aria-label={labels.visibleGenerations}
                  value={generations}
                  onChange={(event) => {
                    pendingView.current = "fit";
                    setGenerations(event.target.value);
                  }}
                >
                  <option value="all">{labels.all}</option>
                  {[1, 2, 3, 4, 5].map((number) => <option value={number} key={number}>{number}</option>)}
                </select>
              </label>
              <div className="search-wrap">
                <input
                  type="search"
                  aria-label={labels.search}
                  placeholder={labels.searchPlaceholder}
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }}
                  onFocus={() => setSearchOpen(true)}
                />
                {searchOpen && query.trim() && (
                  <div className="search-results" role="group" aria-label={labels.searchResults}>
                    {matches.length
                      ? matches.map((person) => <button key={person.id} type="button" onClick={() => selectPerson(person.id)}>{person.name}</button>)
                      : <p>{labels.noPeople}</p>}
                  </div>
                )}
              </div>
            </div>
          </div>
          <div ref={canvasRef} className="canvas" aria-label={labels.interactive}>
            {error && <div role="alert" className="canvas-message tree-error">{labels.layoutError}</div>}
            {!error && loading && <div role="status" className="canvas-message">{labels.loading}</div>}
            <ReactFlow
              nodes={nodes}
              edges={layout.edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              proOptions={proOptions}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable
              panOnDrag
              minZoom={0.15}
              maxZoom={2}
            />
            <div className="canvas-controls" aria-label={labels.navigation}>
              <button type="button" aria-label={labels.center} onClick={centerSelected}>◎</button>
              <button type="button" aria-label={labels.fit} onClick={() => fitView({ padding: 0.18, duration: 250 })}>⛶</button>
              <button type="button" aria-label={labels.zoomIn} onClick={() => zoomIn({ duration: 200 })}>+</button>
              <button type="button" aria-label={labels.zoomOut} onClick={() => zoomOut({ duration: 200 })}>−</button>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export default function FamilyTree({ model, initialPersonId, selectedPersonId, onSelectPerson, renderDetails, realData = false, language = "en" }) {
  return (
    <ReactFlowProvider>
      <FamilyTreeView model={model} initialPersonId={initialPersonId} selectedPersonId={selectedPersonId} onSelectPerson={onSelectPerson} renderDetails={renderDetails} realData={realData} language={language} />
    </ReactFlowProvider>
  );
}
