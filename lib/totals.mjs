// Totals per ingredient per day across all items, against the adult upper intake levels EFSA publishes. Pure functions.
// The levels are general reference values, not advice for one person.
export const LIMIT_SOURCE = "https://www.efsa.europa.eu/sites/default/files/2024-05/ul-summary-report.pdf";

/** max in the unit given; scope "supplement": the level counts supplements only, food not included; "safe": a safe level, not an upper limit. */
export const UPPER_LIMITS = [
  { key: "vitamin d", max: 100, unit: "µg", also: ["vitamin d3", "vitamine d", "vitamine d3", "cholecalciferol", "colecalciferol"] },
  { key: "vitamin a", max: 3000, unit: "µg", also: ["vitamine a", "retinol"] },
  { key: "vitamin e", max: 300, unit: "mg", also: ["vitamine e"] },
  { key: "vitamin b6", max: 12, unit: "mg", also: ["vitamine b6", "pyridoxine"] },
  { key: "folic acid", max: 1000, unit: "µg", also: ["foliumzuur", "folate"] },
  { key: "nicotinamide", max: 900, unit: "mg", also: [] },
  { key: "calcium", max: 2500, unit: "mg", also: [] },
  { key: "copper", max: 5, unit: "mg", also: ["koper"] },
  { key: "iodine", max: 600, unit: "µg", also: ["jodium", "iodide"] },
  { key: "magnesium", max: 250, unit: "mg", also: [], scope: "supplement" },
  { key: "molybdenum", max: 600, unit: "µg", also: ["molybdeen"] },
  { key: "selenium", max: 255, unit: "µg", also: ["seleen"] },
  { key: "zinc", max: 25, unit: "mg", also: ["zink"] },
  { key: "iron", max: 40, unit: "mg", also: ["ijzer"], scope: "safe" },
  { key: "manganese", max: 8, unit: "mg", also: ["mangaan"], scope: "safe" },
];

const NAMES = new Map(UPPER_LIMITS.flatMap((l) => [l.key, ...l.also].map((n) => [n, l])));
const MG = { g: 1000, mg: 1, "µg": 0.001 };
const round = (n) => Math.round(n * 1000) / 1000;

/**
 * One row per ingredient taken by a running item: planned and average actual amount a day, the items that hold it,
 * the limit when one is published, and state "over", "near" (80 % or more), "ok" or "none" (no published level).
 * Also the items whose ingredients are not filled in, which the totals therefore miss.
 */
export function totals(items) {
  const sum = new Map(), missing = [];
  for (const m of items) {
    if (m.stopped) continue;
    if (!m.ingredients?.length) { missing.push(m.name); continue; }
    for (const i of m.ingredients) {
      const lower = i.name.toLowerCase().trim(), limit = NAMES.get(lower), key = limit?.key ?? lower;
      const unit = limit?.unit ?? i.unit;
      // IU is only turned into weight for vitamin D (EFSA: 40 IU is 1 µg)
      const factor = i.unit === unit ? 1 : i.unit === "IU" ? (key === "vitamin d" && unit === "µg" ? 1 / 40 : 0) : MG[i.unit] && MG[unit] ? MG[i.unit] / MG[unit] : 0;
      const id = factor ? `${key}|${unit}` : `${key}|${i.unit}`;
      const row = sum.get(id) ?? { name: key, unit: factor ? unit : i.unit, planned: 0, actual: 0, items: [], unknown: 0 };
      if (!i.amount) row.unknown++;
      row.planned += i.amount * (factor || 1) * (m.planPerDay || m.perDay || 0);
      row.actual += i.amount * (factor || 1) * (m.perDay || 0);
      row.items.push({ id: m.id, name: m.name });
      sum.set(id, row);
    }
  }
  const rows = [...sum.values()].map((r) => {
    const limit = NAMES.get(r.name), comparable = limit && limit.unit === r.unit;
    const share = comparable ? r.planned / limit.max : null;
    return { ...r, planned: round(r.planned), actual: round(r.actual), overlap: r.items.length > 1,
      max: comparable ? limit.max : null, scope: comparable ? limit.scope ?? "upper" : "",
      share: share == null ? null : Math.round(share * 100), state: share == null ? "none" : share > 1 ? "over" : share >= 0.8 ? "near" : "ok" };
  });
  const rank = { over: 0, near: 1, ok: 2, none: 3 };
  return { rows: rows.sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name)), missing, source: LIMIT_SOURCE };
}
