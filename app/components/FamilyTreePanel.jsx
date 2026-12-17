"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { contactLinks } from "../lib/contact-links.mjs";
import { translations } from "../translations";
import "@xyflow/react/dist/style.css";
import "./family-tree.css";

const FamilyTree = dynamic(() => import("../../prototypes/family-tree/FamilyTree.jsx"), { ssr: false });

export default function FamilyTreePanel({ language }) {
  const [password, setPassword] = useState("");
  const [model, setModel] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [contactsOpen, setContactsOpen] = useState(false);
  const t = translations[language].familyTree;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const login = await fetch("/api/genealogy/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ password }),
        cache: "no-store",
      });
      setPassword("");
      if (!login.ok) {
        setMessage(login.status === 401 ? "wrongPassword" : "unlockError");
        return;
      }
      const response = await fetch("/api/genealogy/tree", { cache: "no-store" });
      if (!response.ok) throw new Error("Tree unavailable.");
      const data = await response.json();
      if (!Array.isArray(data.people) || !Array.isArray(data.families)) throw new Error("Invalid tree.");
      setModel(data);
    } catch {
      setMessage("loadError");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="family-tree-scope mt-12" aria-label={t.title}>
      {model ? <FamilyTree model={model} realData language={language} /> : (
        <div className="rounded border border-[#DCD5C6] p-6">
          <h2 className="mb-3 text-xl font-bold">{t.title}</h2>
          <form onSubmit={submit} className="flex flex-wrap gap-3">
            <label className="sr-only" htmlFor="family-tree-password">{t.password}</label>
            <input id="family-tree-password" type="password" autoComplete="current-password" required
              value={password} onChange={(event) => setPassword(event.target.value)}
              className="rounded border border-[#DCD5C6] bg-white px-3 py-2 text-[#2C2C2C]" />
            <button type="submit" disabled={busy} className="rounded bg-[#824D3B] px-4 py-2 text-white disabled:opacity-50">
              {busy ? "..." : t.unlock}
            </button>
          </form>
          {message && <p role="alert" className="mt-3 text-sm text-red-600">{t[message]}</p>}
          <button type="button" className="mt-4 underline" aria-expanded={contactsOpen}
            onClick={() => setContactsOpen((open) => !open)}>
            {t.requestAccess}
          </button>
          {contactsOpen && <><p className="mt-3">{t.contactPrompt}</p><div className="mt-3 flex flex-wrap gap-3">
            {Object.entries(contactLinks).map(([name, href]) => (
              <a key={name} href={href} target="_blank" rel="noopener noreferrer" className="underline">{name}</a>
            ))}
          </div></>}
        </div>
      )}
    </section>
  );
}
