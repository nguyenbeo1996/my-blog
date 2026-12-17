"use client";

import Link from "next/link";
import { useContext, useEffect, useState } from "react";
import { LanguageContext } from "../../context/LanguageContext";
import { translations } from "../../translations";

export default function GenealogyPasswordForm() {
  const { language } = useContext(LanguageContext);
  const t = translations[language].familyTree;
  const [initialized, setInitialized] = useState(null);
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/genealogy/status", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Status unavailable.");
        const data = await response.json();
        if (typeof data.initialized !== "boolean") throw new Error("Invalid status.");
        setInitialized(data.initialized);
      } catch {
        if (!controller.signal.aborted) setMessage("statusError");
      }
    }
    load();
    return () => controller.abort();
  }, []);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/genealogy/${initialized ? "rotate" : "initialize"}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ password }),
        cache: "no-store",
      });
      setPassword("");
      if (!response.ok) {
        if (!initialized && response.status === 503) {
          const data = await response.json();
          if (data.error === "Password initialization is unavailable: bootstrap credentials are not configured.") {
            setMessage("bootstrapUnavailable");
            return;
          }
        }
        throw new Error("Password update failed.");
      }
      setInitialized(true);
      setMessage("passwordSaved");
    } catch {
      setMessage("passwordError");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <Link href="/admin" className="underline">{t.adminBack}</Link>
      <h1 className="mt-6 text-2xl font-bold">{t.adminTitle}</h1>
      <div className="mt-6">
      {initialized !== null && <p>{initialized ? t.configured : t.notConfigured}</p>}
      {initialized !== null && <form onSubmit={submit} className="mt-4 flex flex-wrap gap-3">
        <label htmlFor="viewing-password" className="sr-only">{t.newPassword}</label>
        <input id="viewing-password" type="password" autoComplete="new-password" minLength={16} required
          value={password} onChange={(event) => setPassword(event.target.value)}
          className="rounded border px-3 py-2 text-black" />
        <button type="submit" disabled={busy} className="rounded bg-[#824D3B] px-4 py-2 text-white disabled:opacity-50">
          {initialized ? t.changePassword : t.setPassword}
        </button>
      </form>}
      <p className="mt-3 text-sm">{t.passwordHint}</p>
      {message && <p role="status" className="mt-3">{t[message]}</p>}
      </div>
    </main>
  );
}
