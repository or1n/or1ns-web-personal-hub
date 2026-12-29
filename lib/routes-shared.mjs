// Routes of the shared records (?profile=, else the owner's first profile). Reads are lists; every change is one explicit POST.
import { join } from "node:path";
import { s } from "../../../shared/node/schema.mjs";
import { search } from "./search.mjs";

const BIG = 2 * 1024 * 1024;
const whole = () => s.number({ min: 1 });

/**
 * @param {(route: object, fn: (c: any) => Promise<any>) => void} route
 * @param {{ hub: ReturnType<typeof import("./hubdb.mjs").createHubDb>, apps: any[], fallback: () => string }} o
 */
export function sharedRoutes(route, { hub, apps, fallback }) {
  const who = (c) => c.url.searchParams.get("profile") || fallback();
  const num = (c, key) => Number(c.url.searchParams.get(key)) || 0;
  const get = (path, summary, fn) => route({ method: "GET", path: `/api/hub/${path}`, summary }, async (c) => fn(who(c), c));
  const post = (path, summary, shape, fn, limit = 4096) => route({ method: "POST", path: `/api/hub/${path}`, summary, limit, body: shape }, async (c) => fn(who(c), c.body));
  const any = s.record(s.any(), { maxKeys: 20 });

  get("names", "Names other apps offer while typing (?profile=).", (p) => hub.names(p));
  get("parties", "Organisations and their other spellings.", (p) => ({ profile: p, parties: hub.parties(p) }));
  get("products", "Products with their latest price.", (p) => ({ products: hub.products(p) }));
  get("offers", "Price history of one product (?product=).", (p, c) => ({ offers: hub.offers(p, num(c, "product")) }));
  get("categories", "Category names in both languages.", (p) => ({ categories: hub.categories(p) }));
  get("links", "Links between records (?ref=).", (p, c) => ({ links: hub.links(p, c.url.searchParams.get("ref") || ""), total: hub.linkCount(p) }));
  get("params", "Shared values such as rates.", (p) => ({ params: hub.params(p) }));
  get("export", "All shared records as versioned JSON.", (p) => hub.exportAll(p));
  get("suggestions", "Names the apps use that the hub does not know yet; nothing is stored.", async (p) => {
    const found = [];
    for (const a of apps.filter((x) => x.parties)) {
      try { found.push({ app: a.app, names: await a.parties(join(a.dir, "profiles", p)) }); } catch { /* a damaged app never hides the others */ }
    }
    return { suggestions: hub.suggestions(p, found) };
  });

  post("search", "Search the apps' own data and the shared records: titles, dates and amounts, 25 a page.", s.object({ q: s.string({ max: 100 }), page: s.any() }),
    (p, b) => search(apps, { q: b.q, page: b.page, hub, hubProfile: p }));
  post("party", "Add or change an organisation.", any, (p, b) => hub.saveParty(p, b));
  post("party/alias", "Add another spelling of an organisation.", s.object({ party: whole(), alias: s.string({ max: 120 }) }), (p, b) => hub.addAlias(p, b.party, b.alias));
  post("party/delete", "Remove an organisation, its spellings and prices.", s.object({ id: whole() }), (p, b) => hub.removeParty(p, b.id));
  post("product", "Add or change a product.", any, (p, b) => hub.saveProduct(p, b));
  post("product/delete", "Remove a product and its prices.", s.object({ id: whole() }), (p, b) => hub.removeProduct(p, b.id));
  post("offer", "A price seen at a shop.", any, (p, b) => hub.addOffer(p, b));
  post("category", "Rename a category.", any, (p, b) => hub.renameCategory(p, b));
  post("link", "Link two records.", any, (p, b) => hub.addLink(p, b));
  post("link/delete", "Remove a link.", s.object({ id: whole() }), (p, b) => hub.removeLink(p, b.id));
  post("param", "Set a shared value.", any, (p, b) => hub.putParam(p, b));
  post("suggestion", "Answer a suggested name: yes adds the organisation, no hides it.", s.object({ name: s.string({ min: 1, max: 120 }), yes: s.any(), kind: s.string({ max: 20 }) }),
    (p, b) => (b.yes === true ? hub.saveParty(p, { name: b.name, kind: b.kind }) : hub.refuse(p, b.name)));
  post("import", "Add missing records from an export; a dry run unless apply is true.", s.object({ data: s.any(), apply: s.any() }), (p, b) => hub.importAll(p, b.data, b.apply === true), BIG);
}
