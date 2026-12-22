import "server-only";
import { getPublicSqlPool } from "./azure-sql.js";

// Monthly imports show up automatically once this short cache expires.
const CACHE_MS = 60 * 60 * 1000;
const cacheKey = Symbol.for("my-blog.health-days-cache");
const cache = globalThis[cacheKey] ??= { at: 0, value: null };

const num = (v, digits) => (v === null || v === undefined || Number.isNaN(Number(v))
  ? null : Number(Number(v).toFixed(digits)));

export async function readHealthDays() {
  if (cache.value && Date.now() - cache.at < CACHE_MS) return cache.value;
  const pool = await getPublicSqlPool();
  const result = await pool.request().query(`
    SELECT CONVERT(char(10), [date], 23) AS d,
           steps_final, steps_source, distance_km, calories,
           resting_hr, hr_avg, spo2_avg, stress_avg, sleep_total_hours
    FROM health.daily_metrics
    ORDER BY [date]`);
  const days = result.recordset.map((r) => ({
    d: String(r.d).slice(0, 10),
    steps: num(r.steps_final, 0),
    src: r.steps_source === "iphone" || r.steps_source === "xiaomi" ? r.steps_source : null,
    km: num(r.distance_km, 2),
    kcal: num(r.calories, 0),
    rhr: num(r.resting_hr, 0),
    hr: num(r.hr_avg, 0),
    spo2: num(r.spo2_avg, 1),
    stress: num(r.stress_avg, 0),
    sleep: num(r.sleep_total_hours, 2),
  }));
  const value = {
    days,
    meta: { first: days[0]?.d ?? null, last: days.at(-1)?.d ?? null, count: days.length },
  };
  cache.value = value;
  cache.at = Date.now();
  return value;
}
