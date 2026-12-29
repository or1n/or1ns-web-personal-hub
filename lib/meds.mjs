// The medicine and supplement list: what may be stored, when each thing runs out, when to order it, and a calendar of order days.
// Pure functions; the routes give them today's date, so the tests can too.
import { randomBytes } from "node:crypto";

export const MED_LIMITS = { items: 300, text: 200, note: 600 };
export const KINDS = ["medicine", "supplement"];
export const MED_FIELDS = ["id", "kind", "name", "strength", "dose", "perDay", "stock", "counted", "until", "lead", "source", "link", "prescriber", "note", "stopped", "estimate"];
const DAY = 864e5;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (v, n = MED_LIMITS.text) => String(v ?? "").trim().slice(0, n);
const amount = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(Number(v), 1e5) : 0);
const date = (v) => (DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");
export const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
/** Only web addresses become links. */
const web = (v) => { const s = text(v, 300); return /^https:\/\/[^\s"<>]+$/i.test(s) ? s : ""; };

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
    stopped: !!body.stopped, estimate: !!body.estimate,
  };
}

/** The last day there is enough: the pharmacy's own date when given, else counted on + what the stock lasts. "" when unknown. */
export function runsOut(m) {
  if (m.until) return m.until;
  if (!m.counted || !m.perDay || !m.stock) return "";
  return addDays(m.counted, Math.floor(m.stock / m.perDay));
}

/** The item with runOut, orderBy, daysLeft and state ("out", "order", "ok", "unknown" or "stopped") as of `today`. */
export function dated(m, today) {
  const runOut = runsOut(m);
  if (m.stopped) return { ...m, runOut, orderBy: "", daysLeft: null, state: "stopped" };
  if (!runOut) return { ...m, runOut, orderBy: "", daysLeft: null, state: "unknown" };
  const orderBy = addDays(runOut, -m.lead), daysLeft = between(today, runOut);
  return { ...m, runOut, orderBy, daysLeft, state: daysLeft < 0 ? "out" : today >= orderBy ? "order" : "ok" };
}

/** Soonest first; unknown after dated ones, stopped last. */
export function listMeds(items, today) {
  const rank = (m) => (m.state === "stopped" ? 2 : m.state === "unknown" ? 1 : 0);
  return items.map((m) => dated(m, today)).sort((a, b) => rank(a) - rank(b) || a.runOut.localeCompare(b.runOut) || a.name.localeCompare(b.name));
}

/** A new delivery: what is left today plus what came in, counted from today. The pharmacy's old date no longer holds. */
export function received(m, qty, today) {
  const end = runsOut(m);
  const left = end && m.perDay ? Math.max(0, between(today, end) * m.perDay) : 0;
  return { ...m, stock: left + amount(qty), counted: today, until: "" };
}

const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/[;,]/g, (c) => "\\" + c).replace(/\r?\n/g, "\\n");
/** An .ics file with an all-day entry and a reminder on each order day. `title` words one entry. */
export function calendar(items, today, title) {
  const rows = listMeds(items, today).filter((m) => m.orderBy);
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
