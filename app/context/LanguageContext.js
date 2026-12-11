"use client";

import { createContext, useSyncExternalStore } from "react";

export const LanguageContext = createContext();

const LANGUAGE_CHANGE_EVENT = "my-blog:language-change";

function subscribeToLanguage(onChange) {
  window.addEventListener(LANGUAGE_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(LANGUAGE_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function getLanguageSnapshot() {
  return localStorage.getItem("language") ?? "vi";
}

function getServerLanguageSnapshot() {
  return "vi";
}

export const LanguageProvider = ({ children }) => {
  const language = useSyncExternalStore(
    subscribeToLanguage,
    getLanguageSnapshot,
    getServerLanguageSnapshot
  );

  const changeLanguage = (lang) => {
    localStorage.setItem("language", lang);
    window.dispatchEvent(new Event(LANGUAGE_CHANGE_EVENT));
  };

  return (
    <LanguageContext.Provider value={{ language, changeLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
};
