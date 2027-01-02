// Brings the intake files of a profile (its current use and stock, plus research) into the health record. The files are private and
// live in the profile's data folder, under intake/. A preview changes nothing; a second run adds nothing twice.
import { join } from "node:path";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cleanMed, MED_LIMITS } from "./meds.mjs";

const norm = (v) => String(v ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9µ]+/g, " ").trim();
const keyOf = (name, strength) => `${norm(name)}|${norm(strength)}`;

/** intake.json, overlay.json and every research*.json of a folder; a damaged file is an error, a missing one is nothing. */
export function readIntake(dir) {
  const read = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const names = existsSync(dir) ? readdirSync(dir).sort() : [];
  return {
    intake: names.includes("intake.json") ? read("intake.json") : null,
    overlay: names.includes("overlay.json") ? read("overlay.json") : {},
    research: names.filter((f) => /^research.*\.json$/i.test(f)).map((f) => read(f)),
  };
}

const HTTPS = /^https:\/\//;
const sourceOf = (x) => [x.source, ...(x.sources ?? [])].find((u) => HTTPS.test(u ?? "")) ?? "";
const clip = (v, n = 900) => String(v ?? "").trim().slice(0, n);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

/** What the research says, only where it names its source: which things clash, cautions per item, other options, open questions. */
/** @param {{ research?: any[], overlay?: any }} files */
export function findings({ research = [], overlay = {} }) {
  const all = (key) => research.flatMap((r) => r[key] ?? []);
  const entry = (items, text, source) => ({ items, text: clip(text), source });
  const clashes = all("interactions").map((x) => entry([x.items ?? [x.a, x.b]].flat().filter(Boolean).map(String), x.text ?? [x.what, x.detail, x.do].filter(Boolean).join(". "), sourceOf(x)));
  const cautions = [
    ...(overlay.warnings ?? []).map((w) => entry([w.items].flat().map(String), w.text, sourceOf(w))),
    ...all("items").flatMap((i) => [i.verdict?.mayNotBe, i.verdict?.realProblem].filter(Boolean).map((t) => entry([String(i.name)], t, sourceOf(i)))),
  ];
  const sourced = (list) => list.filter((x) => x.text && x.source).slice(0, 200);
  return {
    interactions: sourced(clashes), cautions: sourced(cautions),
    options: all("alternatives").filter((o) => o?.name && HTTPS.test(o.url ?? "")).slice(0, 50)
      .map((o) => ({ for: clip(o.for, 80), name: clip(o.name, 120), url: o.url, price: Number(o.priceEUR) || null, note: clip(o.note, 200) })),
    questions: all("askPharmacistOrGP").map((q) => clip(q, 300)).filter(Boolean).slice(0, 40),
  };
}

/** What one research record adds to an item: what it is for, and where it is sold at what price. A deal is never guessed from a label. */
function fromResearch(found) {
  const out = {};
  if (found.forWhat && sourceOf(found)) out.purpose = clip(found.forWhat, 600);
  if (HTTPS.test(found.url ?? "")) {
    out.link = found.url;
    out.offers = [{ shop: host(found.url), url: found.url, price: found.priceEUR, units: found.unitsPerPack, shipping: found.shippingEUR, freeFrom: found.freeShippingFromEUR, checked: found.checked,
      note: [found.priceSource, typeof found.offers === "string" ? found.offers : ""].filter(Boolean).join("; ") }];
  }
  if (Array.isArray(found.ingredients)) out.ingredients = found.ingredients;
  if (Array.isArray(found.offers)) out.offers = found.offers;
  return out;
}

const known = (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);

/** One intake line as item fields; stock only when something was really counted. */
function fromIntake(line, /** @type {any} */ { counted, rules = {} }) {
  const days = line.slot === rules.steelContainerApplies ? Number(rules.steelContainerDaysFilled) || 0 : 0;
  const counts = line.fullPacks != null || line.looseUnits != null;
  const stock = counts ? (line.fullPacks ?? 0) * (line.unitsPerPack ?? 0) + (line.looseUnits ?? 0) + days * (line.perDay ?? 0) : null;
  return {
    name: line.name, brand: line.brand, strength: line.strength, kind: line.kind, perDay: line.perDay, planPerDay: line.planPerDay, slot: line.slot,
    fullPacks: line.fullPacks, unitsPerPack: line.unitsPerPack, looseUnits: line.looseUnits, containerDays: days || null,
    supply: line.source === "self" ? "self" : "pharmacy", note: line.note, ...(stock == null ? {} : { stock, counted }),
  };
}

/**
 * The record as it would be after the intake files. Nothing is removed: what the intake does not name is marked "confirm".
 * overlay.items maps "name|strength" of an intake line to { id (an existing entry), ingredients, place, assumptions, ... }.
 * @param {Array<Record<string, any>>} current
 * @param {{ intake: any, overlay?: any, research?: any[] }} files
 */
export function plan(current, { intake, overlay = {}, research = [] }) {
  if (!intake) return { error: "There is no intake file for this profile" };
  const save = [], add = [], change = [], confirm = [], used = new Set();
  const records = new Map(research.flatMap((r) => (r.items ?? []).map((x) => [norm(x.match ?? x.name), { ...x, checked: r.date ?? r.checked ?? "" }])));
  const over = new Map(Object.entries(overlay.items ?? {}).map(([k, v]) => [keyOf(...k.split("|")), v]));
  for (const line of intake.items ?? []) {
    const o = over.get(keyOf(line.name, line.strength)) ?? {};
    const old = current.find((m) => !used.has(m.id) && (o.id ? m.id === o.id : keyOf(m.name, m.strength) === keyOf(line.name, line.strength)));
    const names = o.research ?? [`${line.name} ${line.strength}`, line.name];
    const found = names.map((n) => records.get(norm(n))).filter(Boolean).reduce((all, r) => ({ ...all, ...fromResearch(r) }), {});
    const fresh = fromIntake(line, intake);
    const { id: _id, research: _names, ...mine } = o;
    let next;
    if (!old) next = { lead: 10, source: fresh.supply === "self" ? "" : line.source, ...found, ...fresh, ...mine };
    else {
      used.add(old.id);
      // the first run replaces the older record; later runs only fill what is still empty, so edits and recounts stay
      const newer = !old.counted || old.counted < intake.counted || !old.slot;
      next = { ...old };
      if (newer && !old.slot) {
        // the earlier record's dates and stock are the pharmacy's view
        if (fresh.supply === "pharmacy") Object.assign(next, { pharmacyUntil: old.until, pharmacyStock: old.stock || null, pharmacyCounted: old.counted, stock: 0, counted: "" });
        else Object.assign(next, { stock: 0, counted: "" });
        next.until = "";
      }
      for (const [k, v] of Object.entries({ ...found, ...fresh, ...mine })) if (known(v) && (!old.slot || !known(old[k]))) next[k] = v;
    }
    const m = cleanMed(next);
    if ("error" in m) return m;
    if (!old) add.push(m.name); else if (JSON.stringify(cleanMed(old)) !== JSON.stringify(m)) change.push(m.name);
    else continue;
    save.push(m);
  }
  for (const old of current.filter((m) => !used.has(m.id))) {
    confirm.push(old.name);
    if (old.confirm) continue;
    const moved = old.source && /apotheek|pharmacy/i.test(old.source) && old.until ? { supply: "pharmacy", pharmacyUntil: old.until, pharmacyStock: old.stock || null, pharmacyCounted: old.counted, until: "", stock: 0, counted: "" } : {};
    save.push(cleanMed({ ...old, ...moved, confirm: true }));
  }
  if (current.length + add.length > MED_LIMITS.items) return { error: `At most ${MED_LIMITS.items} entries` };
  return { save, add, change, confirm };
}
