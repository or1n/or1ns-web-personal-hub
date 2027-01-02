// The medicine and supplement list: what may be stored, when each thing runs out, when to order it, and a calendar of order days.
// Pure functions; the routes give them today's date, so the tests can too.
import { randomBytes } from "node:crypto";

export const MED_LIMITS = { items: 300, text: 200, note: 600, ingredients: 60, offers: 20, photos: 10, assumptions: 12 };
export const SUPPLY = ["self", "pharmacy"];
export const LOG_KINDS = ["took", "extra", "skipped"];
export const UNITS = ["µg", "mg", "g", "IU"];
/** Days that should always be left, on top of the delivery time. */
export const RESERVE_DAYS = 30;
/** Fields kept besides the first record's columns. */
export const EXTRA_FIELDS = ["brand", "ingredients", "purpose", "slot", "planPerDay", "unitsPerPack", "fullPacks", "looseUnits", "containerDays",
  "packPrice", "offers", "photos", "supply", "pharmacyStock", "pharmacyCounted", "pharmacyUntil", "place", "assumptions", "confirm"];
export const KINDS = ["medicine", "supplement"];
export const MED_FIELDS = ["id", "kind", "name", "strength", "dose", "perDay", "stock", "counted", "until", "lead", "source", "link", "prescriber", "note", "stopped", "estimate", ...EXTRA_FIELDS];
const DAY = 864e5;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (v, n = MED_LIMITS.text) => String(v ?? "").trim().slice(0, n);
const amount = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(Number(v), 1e5) : 0);
const date = (v) => (DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");
export const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
/** Only web addresses become links. */
const web = (v) => { const s = text(v, 300); return /^https:\/\/[^\s"<>]+$/i.test(s) ? s : ""; };

const count = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.min(Number(v), 1e5));
const rows = (v, max, fn) => (Array.isArray(v) ? v.slice(0, max).map(fn).filter(Boolean) : []);
const ingredient = (i) => (text(i?.name, 80) ? { name: text(i.name, 80), amount: amount(i.amount), unit: UNITS.includes(i.unit) ? i.unit : "mg" } : null);
const offer = (o) => {
  const price = amount(o?.price), shop = text(o?.shop, 60);
  if (!shop) return null;
  return { shop, price, units: amount(o.units), deal: /^[1-9]\+[1-9]$/.test(o.deal) ? o.deal : "", shipping: count(o.shipping), freeFrom: count(o.freeFrom), url: web(o.url), checked: date(o.checked), note: text(o.note, 200) };
};

/** The newer fields, cleaned; also what an item without them holds. */
export function cleanExtra(b = {}) {
  return {
    brand: text(b.brand, 80), ingredients: rows(b.ingredients, MED_LIMITS.ingredients, ingredient), purpose: text(b.purpose, MED_LIMITS.note), slot: text(b.slot, 40),
    planPerDay: amount(b.planPerDay), unitsPerPack: count(b.unitsPerPack), fullPacks: count(b.fullPacks), looseUnits: count(b.looseUnits), containerDays: count(b.containerDays),
    packPrice: count(b.packPrice), offers: rows(b.offers, MED_LIMITS.offers, offer), photos: rows(b.photos, MED_LIMITS.photos, (p) => text(p, 80)),
    supply: SUPPLY.includes(b.supply) ? b.supply : "self", pharmacyStock: count(b.pharmacyStock), pharmacyCounted: date(b.pharmacyCounted), pharmacyUntil: date(b.pharmacyUntil),
    place: text(b.place), assumptions: rows(b.assumptions, MED_LIMITS.assumptions, (a) => text(a)), confirm: !!b.confirm,
  };
}

/** One item as it may be stored; { error } when it has no name. */
export function cleanMed(body) {
  const name = text(body?.name);
  if (!name) return { error: "Give it a name" };
  const lead = Number(body.lead);
  return {
    id: /^[0-9a-f]{12}$/.test(body.id) ? body.id : randomBytes(6).toString("hex"),
    kind: KINDS.includes(body.kind) ? body.kind : "medicine",
    name, strength: text(body.strength, 60), dose: text(body.dose),
    perDay: amount(body.perDay), stock: amount(body.stock), counted: date(body.counted), until: date(body.until),
    lead: Number.isInteger(lead) && lead >= 0 && lead <= 90 ? lead : 10,
    source: text(body.source), link: web(body.link), prescriber: text(body.prescriber), note: text(body.note, MED_LIMITS.note),
    stopped: !!body.stopped, estimate: !!body.estimate, ...cleanExtra(body),
  };
}

/** The last day there is enough: the pharmacy's own date when given, else counted on + what the stock lasts. "" when unknown. */
export function runsOut(m) {
  if (m.until) return m.until;
  if (!m.counted || !m.perDay || !m.stock) return "";
  return addDays(m.counted, Math.floor(m.stock / m.perDay));
}

/** The units a day that stock planning counts with. */
export const planRate = (m) => m.planPerDay || m.perDay || 0;

/** Units used from the day of the count up to today: a logged day counts what was logged, any other past day the average use.
 *  "extra" comes on top. `log`: entries made after the count. */
export function used(m, today, log = []) {
  if (!m.counted || m.counted > today) return 0;
  const days = new Map();
  for (const e of log) {
    if (e.day < m.counted || e.day > today) continue;
    const d = days.get(e.day) ?? { replaced: false, units: 0 };
    if (e.kind !== "extra") d.replaced = true;
    if (e.kind !== "skipped") d.units += e.units;
    days.set(e.day, d);
  }
  let total = between(m.counted, today) * (m.perDay || 0);
  for (const [day, d] of days) {
    total += d.units;
    if (d.replaced && day < today) total -= m.perDay || 0;
  }
  return Math.max(0, total);
}

/** Units really left today, or null when nothing was counted. */
export const left = (m, today, log) => (m.counted ? Math.max(0, Math.round((m.stock - used(m, today, log)) * 100) / 100) : null);

/** The day the pharmacy thinks it runs out. */
export function pharmacyOut(m) {
  if (m.pharmacyUntil) return m.pharmacyUntil;
  const rate = planRate(m);
  return m.pharmacyStock != null && m.pharmacyCounted && rate ? addDays(m.pharmacyCounted, Math.floor(m.pharmacyStock / rate)) : "";
}

/**
 * The item with left, runOut, pharmacyOut, orderBy, daysLeft and state ("out", "order", "ok", "unknown" or "stopped") as of `today`.
 * `reserve`: days that must still be there when the delivery arrives. A pharmacy item also keeps the pharmacy's own date.
 */
export function dated(m, today, { reserve = 0, log = [] } = {}) {
  const rate = planRate(m), units = left(m, today, log);
  const runOut = m.until || (units != null && rate && (m.stock || m.counted) ? addDays(today, Math.floor(units / rate)) : "");
  const theirs = pharmacyOut(m), extra = { left: units, runOut: runOut || theirs, pharmacyOut: theirs };
  if (m.stopped) return { ...m, ...extra, orderBy: "", daysLeft: null, state: "stopped" };
  if (!extra.runOut) return { ...m, ...extra, orderBy: "", daysLeft: null, state: "unknown" };
  const days = [runOut && addDays(runOut, -(m.lead + reserve)), m.supply === "pharmacy" && theirs && addDays(theirs, -m.lead)].filter(Boolean);
  const orderBy = days.sort()[0] ?? addDays(theirs, -m.lead), daysLeft = between(today, extra.runOut);
  return { ...m, ...extra, orderBy, daysLeft, state: daysLeft < 0 || units === 0 ? "out" : today >= orderBy ? "order" : "ok" };
}

/** Soonest first; unknown after dated ones, stopped last. */
export function listMeds(items, today, { reserve = 0, logs = {} } = {}) {
  const rank = (m) => (m.state === "stopped" ? 2 : m.state === "unknown" ? 1 : 0);
  return items.map((m) => dated(m, today, { reserve, log: logs[m.id] })).sort((a, b) => rank(a) - rank(b) || a.runOut.localeCompare(b.runOut) || a.name.localeCompare(b.name));
}

/** A new delivery: what is left today plus what came in, counted from today. The pharmacy's old date no longer holds. */
export function received(m, qty, today, log = []) {
  const end = runsOut(m);
  const rest = log.length ? left(m, today, log) ?? 0 : end && m.perDay ? Math.max(0, between(today, end) * m.perDay) : 0;
  return { ...m, stock: rest + amount(qty), counted: today, until: "" };
}

const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/[;,]/g, (c) => "\\" + c).replace(/\r?\n/g, "\\n");
/** An .ics file with an all-day entry and a reminder on each order day. `title` words one entry. */
export function calendar(items, today, title, options) {
  const rows = listMeds(items, today, options).filter((m) => m.orderBy);
  const day = (d) => d.replaceAll("-", "");
  const events = rows.flatMap((m) => {
    const on = m.orderBy < today ? today : m.orderBy;
    return ["BEGIN:VEVENT", `UID:${m.id}-${day(m.runOut)}@home-inventory`, `DTSTAMP:${day(today)}T000000Z`, `DTSTART;VALUE=DATE:${day(on)}`,
      `DTEND;VALUE=DATE:${day(addDays(on, 1))}`, `SUMMARY:${esc(title(m))}`, `DESCRIPTION:${esc([m.source, m.link].filter(Boolean).join(" "))}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(title(m))}`, "TRIGGER:PT9H", "END:VALARM", "END:VEVENT"];
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//home-inventory//medicines//EN", ...events, "END:VCALENDAR", ""].join("\r\n");
}

/** Made-up entries for the example profile. */
export const demoMeds = (today) => [
  { kind: "medicine", name: "Example tablet", strength: "10 mg", dose: "1 in the morning", perDay: 1, stock: 30, counted: addDays(today, -25), source: "Example Pharmacy", link: "https://example.org/", prescriber: "Dr. Example" },
  { kind: "supplement", name: "Vitamin D", strength: "10 µg", dose: "1 a day", perDay: 1, stock: 180, counted: addDays(today, -30), source: "Example Drugstore", estimate: true },
].map(cleanMed);
