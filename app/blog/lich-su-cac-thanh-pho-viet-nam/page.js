"use client";

import { useContext, useState } from "react";
import Link from "next/link";
import Header from "../../components/Header";
import { LanguageContext } from "../../context/LanguageContext";

// Thứ tự tab: Hà Nội → Hải Phòng → Đà Nẵng → TP. Hồ Chí Minh
// Các file HTML nằm trong public/cities/ và được nhúng bằng iframe cùng domain.
const CITIES = [
  { id: "hanoi", src: "/cities/hanoi.html", vi: "Hà Nội", en: "Hanoi", period: "1010–2026" },
  { id: "haiphong", src: "/cities/haiphong.html", vi: "Hải Phòng", en: "Hai Phong", period: "1900–2026" },
  { id: "danang", src: "/cities/danang.html", vi: "Đà Nẵng", en: "Da Nang", period: "1889–2026" },
  { id: "tphcm", src: "/cities/tphcm.html", vi: "TP. Hồ Chí Minh", en: "Ho Chi Minh City", period: "1885–2026" },
];

const TEXT = {
  vi: {
    back: "Quay lại danh sách",
    title: "Lịch sử các thành phố ở Việt Nam",
    tabs: "Chọn thành phố",
    loading: "Đang tải bản đồ...",
    frameTitle: (city) => `Lịch sử ${city}`,
  },
  en: {
    back: "Back to Articles",
    title: "History of Vietnamese Cities",
    tabs: "Choose a city",
    loading: "Loading map...",
    frameTitle: (city) => `History of ${city}`,
  },
};

export default function VietnamCitiesHistoryPage() {
  const { language } = useContext(LanguageContext);
  const t = TEXT[language] || TEXT.vi;

  const [activeId, setActiveId] = useState(CITIES[0].id);
  const [loadedId, setLoadedId] = useState(null);

  const activeCity = CITIES.find((city) => city.id === activeId) || CITIES[0];
  const cityName = (city) => (language === "vi" ? city.vi : city.en);
  const isLoading = loadedId !== activeCity.id;

  const handleKeyDown = (event, index) => {
    let nextIndex = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % CITIES.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + CITIES.length) % CITIES.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = CITIES.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setActiveId(CITIES[nextIndex].id);
    document.getElementById(`city-tab-${CITIES[nextIndex].id}`)?.focus();
  };

  return (
    <div
      suppressHydrationWarning
      className="h-[100dvh] flex flex-col bg-[#FDFCF7] dark:bg-[#121211] text-[#2C2C2C] dark:text-[#E2E2E2] font-sans antialiased transition-colors duration-300"
    >
      {/* Navbar của blog luôn hiển thị */}
      <Header />

      {/* Tiêu đề + tab bar */}
      <div className="shrink-0 border-b border-[#E5E3DB] dark:border-[#2C2C2A]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="min-w-0">
            <Link
              href="/blog"
              className="inline-flex items-center text-xs font-medium text-[#824D3B] dark:text-[#D4A373] hover:underline"
            >
              &larr; {t.back}
            </Link>
            <h1 className="text-xl md:text-2xl font-bold tracking-tight text-[#2C2C2C] dark:text-[#F3F4F6] leading-tight">
              {t.title}
            </h1>
          </div>

          <div
            role="tablist"
            aria-label={t.tabs}
            className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-1 md:pb-0"
          >
            {CITIES.map((city, index) => {
              const selected = city.id === activeCity.id;
              return (
                <button
                  key={city.id}
                  id={`city-tab-${city.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="city-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveId(city.id)}
                  onKeyDown={(event) => handleKeyDown(event, index)}
                  className={`shrink-0 flex flex-col items-start px-3 py-1.5 rounded border text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#824D3B] dark:focus-visible:ring-[#D4A373] ${
                    selected
                      ? "bg-[#824D3B] border-[#824D3B] text-white dark:bg-[#D4A373] dark:border-[#D4A373] dark:text-[#121211]"
                      : "bg-white dark:bg-[#1C1C1B] border-[#DCD5C6] dark:border-[#40403F] text-[#5A5A5A] dark:text-[#A0A09C] hover:border-[#824D3B] dark:hover:border-[#D4A373]"
                  }`}
                >
                  <span className="text-sm font-semibold whitespace-nowrap">{cityName(city)}</span>
                  <span className={`text-[10px] font-mono ${selected ? "opacity-90" : "opacity-70"}`}>
                    {city.period}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Nội dung thành phố chiếm phần màn hình còn lại */}
      <main
        id="city-panel"
        role="tabpanel"
        aria-labelledby={`city-tab-${activeCity.id}`}
        className="relative flex-1 min-h-0 bg-[#0d1820]"
      >
        {isLoading && (
          <div
            aria-live="polite"
            className="absolute inset-0 z-10 flex items-center justify-center text-sm text-[#E2E2E2]"
          >
            {t.loading}
          </div>
        )}
        <iframe
          key={activeCity.id}
          src={activeCity.src}
          title={t.frameTitle(cityName(activeCity))}
          onLoad={() => setLoadedId(activeCity.id)}
          className="absolute inset-0 w-full h-full border-0"
          allow="fullscreen"
        />
      </main>
    </div>
  );
}
