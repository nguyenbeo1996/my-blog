"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import "./health-dashboard.css";

const DAY = 86_400_000;
const toTime = (d) => Date.parse(`${d}T00:00:00Z`);
const toISO = (t) => new Date(t).toISOString().slice(0, 10);

const T = {
  vi: {
    title: "Bảng điều khiển sức khỏe", locked: "Dữ liệu sức khỏe cá nhân được bảo vệ. Nhập mã PIN để xem.",
    pin: "Mã PIN", unlock: "Mở khóa", wrong: "Mã PIN không đúng.", tooMany: "Nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.",
    error: "Không tải được dữ liệu. Vui lòng thử lại.", loading: "Đang tải dữ liệu...",
    last12: "12 tháng gần nhất", all: "Toàn bộ", period: "Khoảng thời gian",
    avg: "Trung bình", days: "ngày có dữ liệu", vsPrev: "so với kỳ trước", noData: "Không có dữ liệu",
    trend: "Xu hướng", rolling: (n) => `Trung bình trượt ${n} ngày`, daily: "Theo ngày",
    heatmap: "Lịch bước chân", heatmapSub: "53 tuần, kết thúc tại cuối khoảng đã chọn", less: "Ít", more: "Nhiều",
    monthly: "Trung bình theo tháng", highlights: "Điểm nổi bật", sources: "Nguồn đếm bước", coverage: "Độ phủ dữ liệu",
    maxSteps: "Ngày đi nhiều nhất", totalKm: "Tổng quãng đường", bestMonth: "Tháng năng động nhất", longestSleep: "Đêm ngủ dài nhất",
    unknown: "Không rõ", updated: (d) => `Dữ liệu đến ${d} · cập nhật hàng tháng`,
    disclaimer: "Số liệu từ điện thoại và đồng hồ, chỉ mang tính tham khảo cá nhân, không phải chẩn đoán y tế.",
  },
  en: {
    title: "Health dashboard", locked: "Personal health data is protected. Enter the PIN to view.",
    pin: "PIN", unlock: "Unlock", wrong: "Incorrect PIN.", tooMany: "Too many attempts. Please try again in a few minutes.",
    error: "Could not load data. Please try again.", loading: "Loading data...",
    last12: "Last 12 months", all: "All time", period: "Period",
    avg: "Average", days: "days with data", vsPrev: "vs previous period", noData: "No data",
    trend: "Trend", rolling: (n) => `${n}-day rolling average`, daily: "Daily",
    heatmap: "Step calendar", heatmapSub: "53 weeks ending at the end of the selected period", less: "Less", more: "More",
    monthly: "Monthly average", highlights: "Highlights", sources: "Step source", coverage: "Data coverage",
    maxSteps: "Most active day", totalKm: "Total distance", bestMonth: "Most active month", longestSleep: "Longest night of sleep",
    unknown: "Unknown", updated: (d) => `Data through ${d} · updated monthly`,
    disclaimer: "Phone and watch data for personal reference only, not a medical diagnosis.",
  },
};

const METRICS = [
  { key: "steps", vi: "Bước chân", en: "Steps", unit: { vi: "bước", en: "steps" }, digits: 0, color: "var(--hd-steps)", zero: true, higher: "good" },
  { key: "sleep", vi: "Giấc ngủ", en: "Sleep", unit: { vi: "giờ", en: "h" }, digits: 1, color: "var(--hd-sleep)", zero: true, higher: "good" },
  { key: "rhr", vi: "Nhịp tim nghỉ", en: "Resting HR", unit: { vi: "bpm", en: "bpm" }, digits: 0, color: "var(--hd-rhr)", zero: false, higher: "bad" },
  { key: "spo2", vi: "SpO₂", en: "SpO₂", unit: { vi: "%", en: "%" }, digits: 1, color: "var(--hd-spo2)", zero: false, higher: "good" },
  { key: "stress", vi: "Căng thẳng", en: "Stress", unit: { vi: "điểm", en: "pts" }, digits: 0, color: "var(--hd-stress)", zero: false, higher: "bad" },
];

const THEME = [
  "[--hd-steps:#824D3B] dark:[--hd-steps:#D4A373]",
  "[--hd-sleep:#4F6490] dark:[--hd-sleep:#9AAED6]",
  "[--hd-rhr:#A04848] dark:[--hd-rhr:#E08A7E]",
  "[--hd-spo2:#2F7A70] dark:[--hd-spo2:#7FC4B8]",
  "[--hd-stress:#A8741F] dark:[--hd-stress:#E2B85C]",
  "[--hd-grid:#E5E3DB] dark:[--hd-grid:#2C2C2A]",
  "[--hd-muted:#AC9E85] dark:[--hd-muted:#8B8B87]",
  "[--hd-empty:#EFEBE0] dark:[--hd-empty:#1F1F1E]",
].join(" ");

const card = "rounded border border-[#DCD5C6] dark:border-[#40403F] bg-[#FFFEFA] dark:bg-[#171716]";

function fmt(value, digits, locale) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
}
const fmtDate = (iso, locale, opts = { day: "numeric", month: "short", year: "numeric" }) =>
  iso ? new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" }).format(new Date(toTime(iso))) : "–";
const avgOf = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

function CountUp({ value, digits, locale, reduced }) {
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (value === null || !Number.isFinite(value)) { setShown(null); return undefined; }
    if (reduced) { setShown(value); from.current = value; return undefined; }
    const start = performance.now();
    const begin = Number.isFinite(from.current) ? from.current : 0;
    let frame;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / 900);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(begin + (value - begin) * eased);
      if (p < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, reduced]);
  return <>{fmt(shown, digits, locale)}</>;
}

// ---------- Lock screen ----------
function PinGate({ t, onUnlocked }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [shake, setShake] = useState(0);

  async function submit(event) {
    event.preventDefault();
    if (!pin) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/health/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ pin }),
        cache: "no-store",
      });
      setPin("");
      if (res.ok) { onUnlocked(); return; }
      setMessage(res.status === 401 ? t.wrong : res.status === 429 ? t.tooMany : t.error);
      setShake((n) => n + 1);
    } catch {
      setMessage(t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${card} p-8 text-center hd-rise`}>
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#F3EFDF] dark:bg-[#1C1C1B] text-[#824D3B] dark:text-[#D4A373]" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 12h4l2-5 4 10 2-5h6" />
        </svg>
      </div>
      <h2 className="mb-2 text-xl font-bold">{t.title}</h2>
      <p className="mb-6 text-sm text-[#5A5A5A] dark:text-[#A0A09C]">{t.locked}</p>
      <form onSubmit={submit} key={shake} className={`flex flex-wrap justify-center gap-3 ${shake ? "hd-shake" : ""}`}>
        <label className="sr-only" htmlFor="health-pin">{t.pin}</label>
        <input id="health-pin" type="password" inputMode="numeric" autoComplete="off" pattern="\d*" maxLength={12} required
          value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          className="w-40 rounded border border-[#DCD5C6] dark:border-[#40403F] bg-white dark:bg-[#121211] px-3 py-2 text-center font-mono text-2xl tracking-[0.5em] text-[#2C2C2C] dark:text-[#E2E2E2] focus:outline-none focus:ring-2 focus:ring-[#824D3B] dark:focus:ring-[#D4A373]" />
        <button type="submit" disabled={busy || !pin}
          className="rounded bg-[#824D3B] dark:bg-[#D4A373] px-5 py-2 font-medium text-white dark:text-[#121211] transition-opacity disabled:opacity-50">
          {busy ? "..." : t.unlock}
        </button>
      </form>
      <p role="alert" aria-live="polite" className="mt-3 min-h-5 text-sm text-red-600 dark:text-red-400">{message}</p>
    </div>
  );
}

// ---------- Trend chart ----------
function TrendChart({ series, metric, locale, t, reduced }) {
  const W = 720, H = 240, P = { l: 44, r: 12, t: 14, b: 26 };
  const [hover, setHover] = useState(null);
  const svgRef = useRef(null);
  const n = series.length;
  const win = n > 400 ? 30 : 7;

  const rolling = useMemo(() => {
    const out = new Array(n).fill(null);
    let sum = 0, count = 0;
    for (let i = 0; i < n; i++) {
      const add = series[i].v; if (add !== null) { sum += add; count++; }
      if (i >= win) { const rem = series[i - win].v; if (rem !== null) { sum -= rem; count--; } }
      out[i] = count >= Math.ceil(win / 3) ? sum / count : null;
    }
    return out;
  }, [series, n, win]);

  const values = series.map((s) => s.v).filter((v) => v !== null);
  if (!values.length) return <p className="py-16 text-center text-sm text-[var(--hd-muted)]">{t.noData}</p>;
  const sorted = [...values].sort((a, b) => a - b);
  let lo = metric.zero ? 0 : sorted[Math.floor(sorted.length * 0.01)];
  let hi = sorted[Math.floor((sorted.length - 1) * 0.99)];
  if (hi === lo) { hi += 1; lo = metric.zero ? 0 : lo - 1; }
  const pad = (hi - lo) * 0.08; hi += pad; if (!metric.zero) lo -= pad;
  const x = (i) => P.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - P.l - P.r));
  const y = (v) => P.t + (1 - (Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * (H - P.t - P.b);

  let d = "", pen = false;
  rolling.forEach((v, i) => {
    if (v === null) { pen = false; return; }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true;
  });
  const ticks = Array.from({ length: 4 }, (_, k) => lo + ((hi - lo) * k) / 3);
  const yearMarks = series.map((s, i) => [s.d, i]).filter(([dd], i) => dd.endsWith("-01-01") || (n < 400 && dd.endsWith("-01") && i > 0));
  const barW = Math.max(1, (W - P.l - P.r) / Math.max(n, 1) * 0.7);

  function onMove(event) {
    const rect = svgRef.current.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((px - P.l) / (W - P.l - P.r)) * (n - 1));
    setHover(i >= 0 && i < n ? i : null);
  }
  const h = hover !== null ? series[hover] : null;

  return (
    <div className="relative">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none select-none" role="img"
        aria-label={`${metric[locale.startsWith("vi") ? "vi" : "en"]} – ${t.rolling(win)}`}
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {ticks.map((tv) => (
          <g key={tv}>
            <line x1={P.l} x2={W - P.r} y1={y(tv)} y2={y(tv)} stroke="var(--hd-grid)" />
            <text x={P.l - 6} y={y(tv) + 4} textAnchor="end" fontSize="10" fill="var(--hd-muted)">{fmt(tv, metric.digits > 0 && hi - lo < 10 ? 1 : 0, locale)}</text>
          </g>
        ))}
        {yearMarks.map(([dd, i]) => (
          <text key={dd} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--hd-muted)">
            {n >= 400 ? dd.slice(0, 4) : fmtDate(dd, locale, { month: "short" })}
          </text>
        ))}
        <g className="hd-fade" style={{ animationDelay: "250ms" }}>
          {series.map((s, i) => s.v === null ? null : (
            <rect key={s.d} x={x(i) - barW / 2} width={barW} y={y(s.v)} height={Math.max(0, H - P.b - y(s.v))}
              fill={metric.color} opacity={metric.zero ? 0.18 : 0} />
          ))}
          {!metric.zero && series.map((s, i) => s.v === null ? null : (
            <circle key={s.d} cx={x(i)} cy={y(s.v)} r="1.6" fill={metric.color} opacity="0.3" />
          ))}
        </g>
        <path key={`${metric.key}-${n}-${series[0]?.d}`} d={d} pathLength="1" fill="none" stroke={metric.color}
          strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={reduced ? "" : "hd-draw"} />
        {h && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="var(--hd-muted)" strokeDasharray="3 3" />
            {rolling[hover] !== null && <circle cx={x(hover)} cy={y(rolling[hover])} r="4.5" fill={metric.color} stroke="white" strokeWidth="1.5" />}
          </g>
        )}
      </svg>
      <div aria-live="polite" className="mt-2 flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--hd-muted)]">
        <span className="inline-flex items-center gap-1.5"><span className="inline-block h-0.5 w-5 rounded" style={{ background: metric.color }} />{t.rolling(win)}</span>
        {h ? (
          <span className="font-mono text-[#2C2C2C] dark:text-[#E2E2E2]">
            {fmtDate(h.d, locale)} · {t.daily}: {fmt(h.v, metric.digits, locale)} · {t.avg}: {fmt(rolling[hover], metric.digits, locale)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ---------- Calendar heatmap ----------
function Heatmap({ byDate, endISO, locale, t, reduced }) {
  const end = toTime(endISO);
  const endDow = (new Date(end).getUTCDay() + 6) % 7; // Monday = 0
  const start = end - (52 * 7 + endDow) * DAY;
  const cells = [];
  for (let time = start, i = 0; time <= end; time += DAY, i++) {
    const iso = toISO(time);
    cells.push({ iso, col: Math.floor(i / 7), row: i % 7, v: byDate.get(iso)?.steps ?? null });
  }
  const vals = cells.map((c) => c.v).filter((v) => v !== null).sort((a, b) => a - b);
  const q = [0.2, 0.4, 0.6, 0.8].map((p) => vals[Math.floor((vals.length - 1) * p)] ?? 0);
  const level = (v) => (v === null ? -1 : q.filter((th) => v > th).length);
  const S = 12, G = 3, L = 22;
  const cols = cells.at(-1).col + 1;
  const months = cells.filter((c) => c.row === 0 && Number(c.iso.slice(8)) <= 7);
  const dayNames = locale.startsWith("vi") ? ["T2", "", "T4", "", "T6", "", ""] : ["Mon", "", "Wed", "", "Fri", "", ""];

  return (
    <div>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${L + cols * (S + G)} ${7 * (S + G) + 16}`} className="min-w-[560px] w-full" role="img" aria-label={t.heatmap}>
          {months.map((c) => (
            <text key={c.iso} x={L + c.col * (S + G)} y="10" fontSize="9" fill="var(--hd-muted)">{fmtDate(c.iso, locale, { month: "short" })}</text>
          ))}
          {dayNames.map((name, r) => !name ? null : (
            <text key={name} x="0" y={16 + r * (S + G) + S - 2} fontSize="9" fill="var(--hd-muted)">{name}</text>
          ))}
          {cells.map((c) => {
            const lv = level(c.v);
            return (
              <rect key={c.iso} x={L + c.col * (S + G)} y={16 + c.row * (S + G)} width={S} height={S} rx="2.5"
                className={`hd-cell ${reduced ? "" : "hd-fade"}`} style={reduced ? undefined : { animationDelay: `${c.col * 12}ms` }}
                fill={lv < 0 ? "var(--hd-empty)" : "var(--hd-steps)"} fillOpacity={lv < 0 ? 1 : 0.2 + lv * 0.2}>
                <title>{`${fmtDate(c.iso, locale)}: ${c.v === null ? t.noData : `${fmt(c.v, 0, locale)} ${locale.startsWith("vi") ? "bước" : "steps"}`}`}</title>
              </rect>
            );
          })}
        </svg>
      </div>
      <div className="mt-2 flex items-center justify-end gap-1 text-[10px] text-[var(--hd-muted)]">
        {t.less}
        {[0, 1, 2, 3, 4].map((lv) => <span key={lv} className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: "var(--hd-steps)", opacity: 0.2 + lv * 0.2 }} />)}
        {t.more}
      </div>
    </div>
  );
}

// ---------- Monthly bars ----------
function MonthlyBars({ months, metric, locale, reduced }) {
  const W = 720, H = 150, P = { l: 8, r: 8, t: 10, b: 20 };
  const [hover, setHover] = useState(null);
  const vals = months.map((m) => m.v).filter((v) => v !== null);
  if (!vals.length) return null;
  const max = Math.max(...vals);
  const min = metric.zero ? 0 : Math.min(...vals) * 0.97;
  const bw = (W - P.l - P.r) / months.length;
  const yv = (v) => ((v - min) / ((max - min) || 1)) * (H - P.t - P.b);
  const hm = hover !== null ? months[hover] : null;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="monthly" onPointerLeave={() => setHover(null)}>
        {months.map((m, i) => (
          <g key={m.key} onPointerEnter={() => setHover(i)}>
            <rect x={P.l + i * bw} y={P.t} width={bw} height={H - P.t - P.b} fill="transparent" />
            {m.v !== null && (
              <rect x={P.l + i * bw + bw * 0.15} width={Math.max(1, bw * 0.7)} y={H - P.b - Math.max(2, yv(m.v))} height={Math.max(2, yv(m.v))} rx="1.5"
                fill={metric.color} opacity={hover === null || hover === i ? 0.9 : 0.35}
                className={reduced ? "" : "hd-grow"} style={reduced ? undefined : { animationDelay: `${i * 18}ms` }} />
            )}
            {(months.length <= 14 || m.key.endsWith("-01")) && (
              <text x={P.l + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize="9" fill="var(--hd-muted)">
                {months.length <= 14 ? m.key.slice(5) : m.key.slice(0, 4)}
              </text>
            )}
          </g>
        ))}
      </svg>
      <p aria-live="polite" className="mt-1 min-h-5 text-xs font-mono text-[var(--hd-muted)]">
        {hm ? `${fmtDate(`${hm.key}-01`, locale, { month: "long", year: "numeric" })}: ${fmt(hm.v, metric.digits, locale)} ${metric.unit[locale.startsWith("vi") ? "vi" : "en"]}` : " "}
      </p>
    </div>
  );
}

// ---------- Dashboard ----------
function Dashboard({ data, language, t }) {
  const locale = language === "vi" ? "vi-VN" : "en-US";
  const lang = language === "vi" ? "vi" : "en";
  const reduced = usePrefersReducedMotion();
  const { days, meta } = data;
  const byDate = useMemo(() => new Map(days.map((d) => [d.d, d])), [days]);
  const years = useMemo(() => [...new Set(days.map((d) => d.d.slice(0, 4)))].sort().reverse(), [days]);
  const [period, setPeriod] = useState("12m");
  const [metricKey, setMetricKey] = useState("steps");
  const metric = METRICS.find((m) => m.key === metricKey);

  const range = useMemo(() => {
    const last = meta.last, first = meta.first;
    if (period === "all") return { from: first, to: last };
    if (period === "12m") return { from: toISO(Math.max(toTime(first), toTime(last) - 364 * DAY)), to: last };
    return { from: `${period}-01-01` < first ? first : `${period}-01-01`, to: `${period}-12-31` > last ? last : `${period}-12-31` };
  }, [period, meta]);

  const inRange = useMemo(() => days.filter((d) => d.d >= range.from && d.d <= range.to), [days, range]);
  const spanDays = Math.round((toTime(range.to) - toTime(range.from)) / DAY) + 1;

  const prevRange = useMemo(() => {
    if (period === "all") return null;
    const to = toTime(range.from) - DAY, from = to - (spanDays - 1) * DAY;
    if (to < toTime(meta.first)) return null;
    return { from: toISO(from), to: toISO(to) };
  }, [period, range, spanDays, meta]);

  const stats = useMemo(() => Object.fromEntries(METRICS.map((m) => {
    const cur = inRange.map((d) => d[m.key]).filter((v) => v !== null);
    const prev = prevRange ? days.filter((d) => d.d >= prevRange.from && d.d <= prevRange.to).map((d) => d[m.key]).filter((v) => v !== null) : [];
    const a = avgOf(cur), b = avgOf(prev);
    return [m.key, { avg: a, count: cur.length, delta: a !== null && b !== null && prev.length >= 7 && b !== 0 ? (a - b) / b : null }];
  })), [inRange, prevRange, days]);

  const series = useMemo(() => {
    const out = [];
    for (let time = toTime(range.from); time <= toTime(range.to); time += DAY) {
      const iso = toISO(time);
      out.push({ d: iso, v: byDate.get(iso)?.[metricKey] ?? null });
    }
    return out;
  }, [range, byDate, metricKey]);

  const months = useMemo(() => {
    const map = new Map();
    for (const d of inRange) {
      const k = d.d.slice(0, 7);
      if (!map.has(k)) map.set(k, []);
      if (d[metricKey] !== null) map.get(k).push(d[metricKey]);
    }
    return [...map.entries()].map(([key, vs]) => ({ key, v: avgOf(vs) }));
  }, [inRange, metricKey]);

  const highlights = useMemo(() => {
    const withSteps = inRange.filter((d) => d.steps !== null);
    const maxDay = withSteps.reduce((best, d) => (!best || d.steps > best.steps ? d : best), null);
    const km = inRange.reduce((s, d) => s + (d.km ?? 0), 0);
    const stepMonths = new Map();
    for (const d of withSteps) { const k = d.d.slice(0, 7); stepMonths.set(k, [...(stepMonths.get(k) ?? []), d.steps]); }
    const bestMonth = [...stepMonths.entries()].filter(([, v]) => v.length >= 10)
      .map(([k, v]) => ({ k, v: avgOf(v) })).sort((a, b) => b.v - a.v)[0] ?? null;
    const sleepDay = inRange.filter((d) => d.sleep !== null).reduce((best, d) => (!best || d.sleep > best.sleep ? d : best), null);
    return [
      { label: t.maxSteps, value: maxDay ? `${fmt(maxDay.steps, 0, locale)}` : "–", sub: maxDay ? fmtDate(maxDay.d, locale) : "" },
      { label: t.totalKm, value: km ? `${fmt(km, 0, locale)} km` : "–", sub: "" },
      { label: t.bestMonth, value: bestMonth ? fmt(bestMonth.v, 0, locale) : "–", sub: bestMonth ? fmtDate(`${bestMonth.k}-01`, locale, { month: "long", year: "numeric" }) : "" },
      { label: t.longestSleep, value: sleepDay ? `${fmt(sleepDay.sleep, 1, locale)} ${lang === "vi" ? "giờ" : "h"}` : "–", sub: sleepDay ? fmtDate(sleepDay.d, locale) : "" },
    ];
  }, [inRange, t, locale, lang]);

  const sources = useMemo(() => {
    const c = { iphone: 0, xiaomi: 0, other: 0 };
    for (const d of inRange) { if (d.steps === null) continue; c[d.src ?? "other"]++; }
    return c;
  }, [inRange]);
  const srcTotal = sources.iphone + sources.xiaomi + sources.other;

  const chip = (active) => `rounded-full border px-3 py-1 text-xs font-medium transition-colors ${active
    ? "border-[#824D3B] bg-[#824D3B] text-white dark:border-[#D4A373] dark:bg-[#D4A373] dark:text-[#121211]"
    : "border-[#DCD5C6] dark:border-[#40403F] text-[#5A5A5A] dark:text-[#A0A09C] hover:border-[#824D3B] dark:hover:border-[#D4A373]"}`;

  return (
    <div className="space-y-6">
      <div className="hd-rise flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold">{t.title}</h2>
          <p className="text-xs font-mono text-[var(--hd-muted)]">{t.updated(fmtDate(meta.last, locale))}</p>
        </div>
      </div>

      <div role="radiogroup" aria-label={t.period} className="hd-rise flex flex-wrap gap-2" style={{ animationDelay: "60ms" }}>
        {[["12m", t.last12], ["all", t.all], ...years.map((y) => [y, y])].map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={period === k} className={chip(period === k)} onClick={() => setPeriod(k)}>{label}</button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" role="tablist" aria-label={t.trend}>
        {METRICS.map((m, i) => {
          const s = stats[m.key];
          const active = m.key === metricKey;
          const good = s.delta === null ? null : (s.delta > 0) === (m.higher === "good");
          return (
            <button key={m.key} type="button" role="tab" aria-selected={active} onClick={() => setMetricKey(m.key)}
              className={`${card} hd-rise relative overflow-hidden p-3 text-left transition-all hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#824D3B] ${active ? "shadow-md" : "opacity-80 hover:opacity-100"}`}
              style={{ animationDelay: `${100 + i * 60}ms`, borderColor: active ? m.color : undefined }}>
              <span className="absolute inset-x-0 top-0 h-1 transition-opacity" style={{ background: m.color, opacity: active ? 1 : 0.35 }} />
              <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--hd-muted)]">{m[lang]}</span>
              <span className="mt-1 block font-mono text-xl font-bold" style={{ color: m.color }}>
                <CountUp value={s.avg} digits={m.digits} locale={locale} reduced={reduced} />
                <span className="ml-1 text-xs font-normal text-[var(--hd-muted)]">{m.unit[lang]}</span>
              </span>
              <span className="mt-1 block text-[10px] text-[var(--hd-muted)]">{fmt(s.count, 0, locale)} {t.days}</span>
              {s.delta !== null && (
                <span className={`mt-0.5 block text-[10px] font-medium ${good ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}`}
                  title={t.vsPrev}>
                  {s.delta > 0 ? "▲" : "▼"} {fmt(Math.abs(s.delta) * 100, 1, locale)}% {t.vsPrev}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <section className={`${card} hd-rise p-4`} style={{ animationDelay: "400ms" }} aria-label={t.trend}>
        <h3 className="mb-3 text-sm font-bold">{t.trend} · {metric[lang]}</h3>
        <TrendChart series={series} metric={metric} locale={locale} t={t} reduced={reduced} />
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className={`${card} hd-rise p-4`} style={{ animationDelay: "480ms" }}>
          <h3 className="mb-3 text-sm font-bold">{t.monthly} · {metric[lang]}</h3>
          <MonthlyBars key={`${metricKey}-${period}`} months={months} metric={metric} locale={locale} reduced={reduced} />
        </section>
        <section className={`${card} hd-rise p-4`} style={{ animationDelay: "540ms" }}>
          <h3 className="mb-3 text-sm font-bold">{t.highlights}</h3>
          <dl className="grid grid-cols-2 gap-3">
            {highlights.map((h) => (
              <div key={h.label} className="rounded bg-[#F3EFDF]/60 dark:bg-[#1C1C1B] p-3">
                <dt className="text-[10px] uppercase tracking-wider text-[var(--hd-muted)]">{h.label}</dt>
                <dd className="mt-1 font-mono text-lg font-bold text-[#824D3B] dark:text-[#D4A373]">{h.value}</dd>
                <dd className="text-[10px] text-[var(--hd-muted)]">{h.sub}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <section className={`${card} hd-rise p-4`} style={{ animationDelay: "600ms" }}>
        <h3 className="text-sm font-bold">{t.heatmap}</h3>
        <p className="mb-3 text-[11px] text-[var(--hd-muted)]">{t.heatmapSub}</p>
        <Heatmap key={range.to} byDate={byDate} endISO={range.to} locale={locale} t={t} reduced={reduced} />
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className={`${card} hd-rise p-4`} style={{ animationDelay: "660ms" }}>
          <h3 className="mb-3 text-sm font-bold">{t.sources}</h3>
          {srcTotal ? (
            <>
              <div className="flex h-3 overflow-hidden rounded-full bg-[var(--hd-empty)]">
                {[["iphone", "var(--hd-steps)"], ["xiaomi", "var(--hd-spo2)"], ["other", "var(--hd-muted)"]].map(([k, c]) => (
                  <span key={`${k}-${period}`} className={reduced ? "" : "hd-rise"} style={{ width: `${(sources[k] / srcTotal) * 100}%`, background: c }} />
                ))}
              </div>
              <ul className="mt-3 space-y-1 text-xs">
                {[["iphone", "iPhone", "var(--hd-steps)"], ["xiaomi", "Xiaomi", "var(--hd-spo2)"], ["other", t.unknown, "var(--hd-muted)"]]
                  .filter(([k]) => sources[k] > 0).map(([k, label, c]) => (
                    <li key={k} className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: c }} />{label}</span>
                      <span className="font-mono">{fmt(sources[k], 0, locale)} · {fmt((sources[k] / srcTotal) * 100, 0, locale)}%</span>
                    </li>
                  ))}
              </ul>
            </>
          ) : <p className="text-sm text-[var(--hd-muted)]">{t.noData}</p>}
        </section>
        <section className={`${card} hd-rise p-4`} style={{ animationDelay: "720ms" }}>
          <h3 className="mb-3 text-sm font-bold">{t.coverage}</h3>
          <ul className="space-y-2">
            {METRICS.map((m) => {
              const pct = Math.min(100, (stats[m.key].count / spanDays) * 100);
              return (
                <li key={m.key} className="text-xs">
                  <div className="mb-1 flex justify-between"><span>{m[lang]}</span><span className="font-mono text-[var(--hd-muted)]">{fmt(pct, 0, locale)}%</span></div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--hd-empty)]">
                    <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${pct}%`, background: m.color }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <p className="text-center text-[11px] italic text-[var(--hd-muted)]">{t.disclaimer}</p>
    </div>
  );
}

export default function HealthDashboardPanel({ language }) {
  const t = T[language] ?? T.vi;
  const [state, setState] = useState({ status: "checking", data: null });

  async function load() {
    setState((s) => ({ ...s, status: "loading" }));
    try {
      const res = await fetch("/api/health/data", { cache: "no-store" });
      if (res.status === 401) { setState({ status: "locked", data: null }); return; }
      if (!res.ok) throw new Error("Unavailable");
      const data = await res.json();
      if (!Array.isArray(data?.days) || !data.days.length || !data.meta?.last) throw new Error("Empty");
      setState({ status: "ready", data });
    } catch {
      setState({ status: "error", data: null });
    }
  }

  useEffect(() => { load(); }, []);

  return (
    <section className={`hd-scope mt-12 ${THEME}`} aria-label={t.title}>
      {state.status === "ready" && <Dashboard data={state.data} language={language} t={t} />}
      {state.status === "locked" && <PinGate t={t} onUnlocked={load} />}
      {(state.status === "checking" || state.status === "loading") && (
        <p className="py-12 text-center text-sm text-[var(--hd-muted)] animate-pulse">{t.loading}</p>
      )}
      {state.status === "error" && (
        <div className={`${card} p-6 text-center`}>
          <p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-400">{t.error}</p>
          <button type="button" onClick={load} className="rounded border border-[#824D3B] dark:border-[#D4A373] px-4 py-1.5 text-sm text-[#824D3B] dark:text-[#D4A373]">↻</button>
        </div>
      )}
    </section>
  );
}
