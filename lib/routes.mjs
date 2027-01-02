// Health routes of the hub: a table with a size limit and body shape each; only declared fields leave.
import { createRouteTable } from "../../../shared/node/route-table.mjs";
import { s } from "../../../shared/node/schema.mjs";
import { MED_FIELDS, MED_LIMITS, LOG_KINDS, RESERVE_DAYS, cleanMed, listMeds, received, calendar } from "./meds.mjs";
import { totals } from "./totals.mjs";
import { costs, shoppingList } from "./shop.mjs";
import { readIntake, findings, plan } from "./intake.mjs";
import { addPlaces } from "./places.mjs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { photoKind, TYPE_OF, PHOTO_BODY_LIMIT, PHOTO_MAX_BYTES } from "../../../apps/home-inventory/lib/store.mjs";
import { overview, defaultApps } from "./overview.mjs";
import { PROFILE_RE } from "../../../shared/node/profile-store.mjs";
import { sharedRoutes } from "./routes-shared.mjs";

const ID = /^[0-9a-f]{12}$/;
const PHOTO = /^[0-9a-f]{16}\.(png|jpg|webp)$/;
const id = s.string({ pattern: ID });
const langOf = (url) => (url.searchParams.get("lang") === "nl" ? "nl" : "en");
const today = () => new Date().toLocaleDateString("sv-SE");
const pick = (o, fields) => Object.fromEntries(fields.filter((k) => k in o).map((k) => [k, o[k]]));

/** @param {any} store @param {{ apps?: any[], hub?: any, intakeDir?: string, home?: { store: any, profile: string }, demo?: boolean, photoDir?: string }} [o] */
export function createRoutes(store, { apps = defaultApps(), hub, intakeDir = "", home, demo = false, photoDir = "" } = {}) {
  const t = createRouteTable();
  const opts = () => ({ reserve: RESERVE_DAYS, logs: store.logs() });
  const listed = (day) => listMeds(store.items(), day, opts()).map((m) => ({ ...m, ...costs(m) }));
  const files = () => (intakeDir ? readIntake(intakeDir) : { intake: null, overlay: {}, research: [] });
  const SHOWN = [...MED_FIELDS, "left", "runOut", "pharmacyOut", "orderBy", "daysLeft", "state", "shop", "perUnit", "priceChecked", "priceNote", "costDay", "costMonth"];
  const route = (r, fn) => t.add({ ...r, handler: async (req, res, c) => {
    const out = await fn(c);
    return out?.error ? c.send(req, res, out.status || 400, { error: out.error }) : c.send(req, res, 200, out);
  } });
  route({ method: "GET", path: "/api/medicines", summary: "Medicines and supplements with run-out and order dates, soonest first." }, async () => {
    const day = today();
    const items = listed(day).map((m) => pick(m, SHOWN));
    return { today: day, reserve: RESERVE_DAYS, demo, items, recent: store.recent(), importable: !!files().intake };
  });
  route({ method: "POST", path: "/api/medicines", summary: "Add or change one medicine or supplement.", limit: 32 * 1024, body: s.record(s.any(), { maxKeys: 60 }) }, async (c) => {
    const m = cleanMed(c.body);
    if ("error" in m) return m;
    if (store.total() >= MED_LIMITS.items && !store.items().some((x) => x.id === m.id)) return { error: `At most ${MED_LIMITS.items} entries` };
    store.save(m);
    return { ok: true };
  });
  route({ method: "POST", path: "/api/medicines/received", summary: "A delivery came in: add it to what is left.", limit: 1024, body: s.object({ id, qty: s.number() }) }, async (c) => {
    const m = store.items().find((x) => x.id === c.body.id);
    if (!m) return { error: "Not found", status: 404 };
    store.save(received(m, c.body.qty, today(), store.logs()[m.id]));
    return { ok: true };
  });
  route({ method: "POST", path: "/api/medicines/delete", summary: "Remove one entry.", limit: 1024, body: s.object({ id }) }, async (c) => (store.remove(c.body.id) ? { ok: true } : { error: "Not found", status: 404 }));
  route({ method: "GET", path: "/api/medicines/calendar", summary: "The order days as an .ics calendar file." }, async (c) => {
    const word = langOf(c.url) === "nl" ? "Bestellen" : "Order";
    return { ics: calendar(store.items(), today(), (m) => `${word}: ${m.name} ${m.strength}`.trim(), opts()) };
  });
  route({ method: "POST", path: "/api/meds/log", summary: "One intake: took it, an extra dose, or skipped today.", limit: 1024, body: s.object({ id, units: s.number({ min: 0, max: 100 }), kind: s.string({ max: 10 }) }) }, async (c) => {
    if (!LOG_KINDS.includes(c.body.kind)) return { error: "Unknown kind" };
    if (!store.items().some((x) => x.id === c.body.id)) return { error: "Not found", status: 404 };
    store.log(c.body.id, { day: today(), units: c.body.kind === "skipped" ? 0 : c.body.units, kind: c.body.kind });
    return { ok: true };
  });
  route({ method: "POST", path: "/api/meds/log/undo", summary: "Remove one intake entry.", limit: 1024, body: s.object({ entry: s.number({ min: 1 }) }) }, async (c) =>
    (store.unlog(c.body.entry) ? { ok: true } : { error: "Not found", status: 404 }));
  const found = (key) => store.items().find((x) => x.id === key);
  route({ method: "POST", path: "/api/meds/photos", summary: "Add one photo to an item (PNG, JPEG or WebP, up to 2 MB; base64 in JSON).", limit: PHOTO_BODY_LIMIT, body: s.object({ id, data: s.string({ min: 16, max: PHOTO_BODY_LIMIT, trim: false }) }) }, async (c) => {
    const m = found(c.body.id);
    if (!m || !photoDir) return { error: "Not found", status: 404 };
    const buf = Buffer.from(c.body.data, "base64"), kind = photoKind(buf);
    if (!kind || buf.length > PHOTO_MAX_BYTES) return { error: "Only PNG, JPEG or WebP pictures up to 2 MB" };
    if (m.photos.length >= MED_LIMITS.photos) return { error: `At most ${MED_LIMITS.photos} photos` };
    const name = `${randomBytes(8).toString("hex")}.${kind.ext}`;
    await mkdir(photoDir, { recursive: true });
    await writeFile(join(photoDir, name), buf);
    store.save({ ...m, photos: [...m.photos, name] });
    return { ok: true, photo: name };
  });
  route({ method: "POST", path: "/api/meds/photos/remove", summary: "Take a photo off an item; the file stays.", limit: 1024, body: s.object({ id, photo: s.string({ max: 40 }) }) }, async (c) => {
    const m = found(c.body.id);
    if (!m) return { error: "Not found", status: 404 };
    store.save({ ...m, photos: m.photos.filter((p) => p !== c.body.photo) });
    return { ok: true };
  });
  t.add({ method: "GET", path: "/api/meds/photos/:name", summary: "One stored photo.", handler: async (req, res, c) => {
    const name = c.params.name;
    const buf = photoDir && PHOTO.test(name) ? await readFile(join(photoDir, name)).catch(() => null) : null;
    if (!buf) return c.send(req, res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": TYPE_OF[name.split(".")[1]], "Content-Length": buf.length, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
    res.end(buf);
  } });
  route({ method: "GET", path: "/api/meds/totals", summary: "Each ingredient a day across all items against published upper limits, and researched interactions." }, async () =>
    ({ ...totals(store.items()), ...findings(files()) }));
  route({ method: "GET", path: "/api/meds/shopping", summary: "What self-bought items need for ?days= (30 to 730) and what each shop charges with shipping." }, async (c) => {
    const days = Math.min(730, Math.max(30, Math.round(Number(c.url.searchParams.get("days")) || 180)));
    return shoppingList(listed(today()), { days, reserve: RESERVE_DAYS });
  });
  route({ method: "GET", path: "/api/meds/export", summary: "The whole health list as versioned JSON." }, async () => ({ version: 1, exported: today(), items: store.items(), recent: store.recent(1000) }));
  route({ method: "POST", path: "/api/meds/import", summary: "Bring in this profile's intake and research files; a dry run unless apply is true.", limit: 256, body: s.object({ apply: s.any() }) }, async (c) => {
    const found = files();
    const result = /** @type {any} */ (plan(store.items(), found));
    if ("error" in result) return result;
    const { save, ...summary } = result;
    if (c.body.apply !== true) return { ...summary, applied: false };
    for (const m of save) store.save(m);
    let places = { places: 0, things: 0 };
    if (home && found.overlay.places?.length) {
      const out = await home.store.mutate(home.profile, (data) => addPlaces(data, found.overlay.places));
      if (out?.error) return { error: out.error };
      places = out;
    }
    return { ...summary, places, applied: true };
  });
  route({ method: "GET", path: "/api/documents", summary: "Health documents held by the Documents app (?profile=), labels only." }, async (c) =>
    ({ documents: store.documents(c.url.searchParams.get("profile") || store.documentsProfile()) }));
  route({ method: "GET", path: "/api/overview", summary: "Every Personal app: how much it holds and what is due (?profile=). Counts and dates only." }, async (c) => {
    const profile = c.url.searchParams.get("profile") || "";
    if (profile && !PROFILE_RE.test(profile)) return { error: "Bad profile name (a to z, 0 to 9 and dashes)" };
    const day = today(), health = listMeds(store.items(), day, opts()).filter((m) => !m.stopped && m.orderBy).map((m) => ({ date: m.orderBy }));
    return overview(apps, { today: day, profile, health });
  });
  if (hub) sharedRoutes(route, { hub, apps, fallback: () => store.documentsProfile() });
  return t;
}
