// Health routes of the hub: a table with a size limit and body shape each; only declared fields leave.
import { createRouteTable } from "../../../shared/node/route-table.mjs";
import { s } from "../../../shared/node/schema.mjs";
import { MED_FIELDS, MED_LIMITS, cleanMed, listMeds, received, calendar } from "./meds.mjs";
import { overview, defaultApps } from "./overview.mjs";
import { PROFILE_RE } from "../../../shared/node/profile-store.mjs";
import { sharedRoutes } from "./routes-shared.mjs";

const ID = /^[0-9a-f]{12}$/;
const id = s.string({ pattern: ID });
const langOf = (url) => (url.searchParams.get("lang") === "nl" ? "nl" : "en");
const today = () => new Date().toLocaleDateString("sv-SE");
const pick = (o, fields) => Object.fromEntries(fields.filter((k) => k in o).map((k) => [k, o[k]]));

/** @param {any} store @param {{ apps?: any[], hub?: any }} [o] */
export function createRoutes(store, { apps = defaultApps(), hub } = {}) {
  const t = createRouteTable();
  const route = (r, fn) => t.add({ ...r, handler: async (req, res, c) => {
    const out = await fn(c);
    return out?.error ? c.send(req, res, out.status || 400, { error: out.error }) : c.send(req, res, 200, out);
  } });
  route({ method: "GET", path: "/api/medicines", summary: "Medicines and supplements with run-out and order dates, soonest first." }, async () => {
    const day = today();
    return { today: day, items: listMeds(store.items(), day).map((m) => pick(m, [...MED_FIELDS, "runOut", "orderBy", "daysLeft", "state"])) };
  });
  route({ method: "POST", path: "/api/medicines", summary: "Add or change one medicine or supplement.", limit: 8 * 1024, body: s.record(s.any(), { maxKeys: 30 }) }, async (c) => {
    const m = cleanMed(c.body);
    if ("error" in m) return m;
    if (store.total() >= MED_LIMITS.items && !store.items().some((x) => x.id === m.id)) return { error: `At most ${MED_LIMITS.items} entries` };
    store.save(m);
    return { ok: true };
  });
  route({ method: "POST", path: "/api/medicines/received", summary: "A delivery came in: add it to what is left.", limit: 1024, body: s.object({ id, qty: s.number() }) }, async (c) => {
    const m = store.items().find((x) => x.id === c.body.id);
    if (!m) return { error: "Not found", status: 404 };
    store.save(received(m, c.body.qty, today()));
    return { ok: true };
  });
  route({ method: "POST", path: "/api/medicines/delete", summary: "Remove one entry.", limit: 1024, body: s.object({ id }) }, async (c) => (store.remove(c.body.id) ? { ok: true } : { error: "Not found", status: 404 }));
  route({ method: "GET", path: "/api/medicines/calendar", summary: "The order days as an .ics calendar file." }, async (c) => {
    const word = langOf(c.url) === "nl" ? "Bestellen" : "Order";
    return { ics: calendar(store.items(), today(), (m) => `${word}: ${m.name} ${m.strength}`.trim()) };
  });
  route({ method: "GET", path: "/api/documents", summary: "Health documents held by the Documents app (?profile=), labels only." }, async (c) =>
    ({ documents: store.documents(c.url.searchParams.get("profile") || store.documentsProfile()) }));
  route({ method: "GET", path: "/api/overview", summary: "Every Personal app: how much it holds and what is due (?profile=). Counts and dates only." }, async (c) => {
    const profile = c.url.searchParams.get("profile") || "";
    if (profile && !PROFILE_RE.test(profile)) return { error: "Bad profile name (a to z, 0 to 9 and dashes)" };
    const day = today(), health = listMeds(store.items(), day).filter((m) => !m.stopped && m.orderBy).map((m) => ({ date: m.orderBy }));
    return overview(apps, { today: day, profile, health });
  });
  if (hub) sharedRoutes(route, { hub, apps, fallback: () => store.documentsProfile() });
  return t;
}
