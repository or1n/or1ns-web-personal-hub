// The shared records of the Personal hub, one hub.db per profile: organisations, products and their prices, categories, links between
// records of different apps, and shared values. Apps keep their own data; nothing is written here without the owner asking for it.
import { join } from "node:path";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PROFILE_RE } from "../../../shared/node/profile-store.mjs";
import { userDataDir } from "../../../shared/node/userdir.mjs";
import { backupDatabaseDaily } from "../../../shared/node/backup.mjs";
import { CATEGORIES } from "../../../apps/finance/js/categories.mjs";

export const PARTY_KINDS = ["pharmacy", "carer", "insurer", "government", "employer", "shop", "garage", "bank", "person", "other"];
export const PRODUCT_KINDS = ["food", "medicine", "supplement", "household", "material", "part", "other"];
export const OFFER_SOURCES = ["manual", "receipt", "bank"];
export const LINK_RELS = ["proof_of", "paid_by", "part_of", "reorder_of", "replaces", "about", "stored_in"];
export const HUB_LIMITS = { party: 2000, alias: 6000, product: 2000, offer: 20000, link: 10000, param: 200 };
/** A record of any app: app:type:id. */
export const REF = /^[a-z][a-z-]{1,30}:[a-z][a-z-]{1,30}:[A-Za-z0-9_.-]{1,80}$/;
const TABLES = ["party", "party_alias", "product", "offer", "category", "link", "link_no", "param"];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS party(id INTEGER PRIMARY KEY, name TEXT NOT NULL, norm TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS party_alias(alias TEXT NOT NULL, norm TEXT PRIMARY KEY, party INTEGER NOT NULL REFERENCES party(id) ON DELETE CASCADE, source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS product(id INTEGER PRIMARY KEY, name_nl TEXT NOT NULL, name_en TEXT NOT NULL, brand TEXT NOT NULL, unit TEXT NOT NULL,
  pack_size REAL NOT NULL, barcode TEXT NOT NULL, kind TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS offer(id INTEGER PRIMARY KEY, product INTEGER NOT NULL REFERENCES product(id) ON DELETE CASCADE, party INTEGER NOT NULL REFERENCES party(id) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL, seen_at TEXT NOT NULL, url TEXT NOT NULL, source TEXT NOT NULL, UNIQUE(product, party, seen_at, source));
CREATE TABLE IF NOT EXISTS category(key TEXT PRIMARY KEY, name_nl TEXT NOT NULL, name_en TEXT NOT NULL, type TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS link(id INTEGER PRIMARY KEY, from_ref TEXT NOT NULL, rel TEXT NOT NULL, to_ref TEXT NOT NULL, source TEXT NOT NULL, why TEXT NOT NULL,
  at TEXT NOT NULL, UNIQUE(from_ref, rel, to_ref));
CREATE TABLE IF NOT EXISTS link_no(from_ref TEXT NOT NULL, rel TEXT NOT NULL, to_ref TEXT NOT NULL, PRIMARY KEY(from_ref, rel, to_ref));
CREATE TABLE IF NOT EXISTS param(key TEXT PRIMARY KEY, value TEXT NOT NULL, unit TEXT NOT NULL, valid_from TEXT NOT NULL, source_url TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, ref TEXT NOT NULL, n INTEGER NOT NULL);`;

/** How a name is compared: no case, accents, punctuation or doubled spaces. */
export const normName = (s) => String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const text = (v, n = 120) => String(v ?? "").trim().slice(0, n);
const web = (v) => { const u = text(v, 300); return /^https:\/\/[^\s"<>]+$/i.test(u) ? u : ""; };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const oneOf = (v, list, other) => (list.includes(v) ? v : other);

/** @param {{ dir?: string }} [o] dir: the hub's data folder; one folder per profile under profiles/. */
export function createHubDb({ dir = userDataDir({ suite: "PersonalSuite", app: "hub" }) } = {}) {
  const root = join(dir, "profiles"), open = new Map();
  const fileOf = (profile) => join(root, profile, "hub.db");

  function db(profile) {
    if (!PROFILE_RE.test(profile)) throw Object.assign(new Error("Bad profile name"), { status: 400 });
    let d = open.get(profile);
    if (d) return d;
    mkdirSync(join(root, profile), { recursive: true });
    d = new DatabaseSync(fileOf(profile));
    d.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;");
    d.exec(SCHEMA);
    const seed = d.prepare("INSERT OR IGNORE INTO category(key,name_nl,name_en,type) VALUES(?,?,?,?)");
    for (const c of CATEGORIES) seed.run(c.id, "", "", c.type);   // empty = the name Finance shows
    open.set(profile, d);
    return d;
  }
  const all = (p, sql, ...args) => /** @type {any[]} */ (db(p).prepare(sql).all(...args));
  const get = (p, sql, ...args) => /** @type {any} */ (db(p).prepare(sql).get(...args));
  const run = (p, sql, ...args) => db(p).prepare(sql).run(...args);
  const full = (p, table) => get(p, "SELECT count(*) AS n FROM " + table).n >= HUB_LIMITS[table === "party_alias" ? "alias" : table];
  const note = (p, action, ref, n = 1) => run(p, "INSERT INTO audit(at,action,ref,n) VALUES(?,?,?,?)", new Date().toISOString(), action, ref, n);
  const keep = (p) => backupDatabaseDaily(db(p), fileOf(p));

  const parties = (p) => {
    const aliases = all(p, "SELECT party, alias FROM party_alias ORDER BY alias");
    return all(p, "SELECT id, name, kind, url, note FROM party ORDER BY name COLLATE NOCASE LIMIT 2000").map((r) => ({ ...r, aliases: aliases.filter((a) => a.party === r.id).map((a) => a.alias) }));
  };
  const partyByName = (p, name) => get(p, "SELECT id FROM party WHERE norm=? UNION SELECT party AS id FROM party_alias WHERE norm=?", normName(name), normName(name))?.id;

  /** Adds a party or changes the one with this id. */
  function saveParty(p, b) {
    const name = text(b.name), norm = normName(name);
    if (!norm) return { error: "Give it a name" };
    const taken = partyByName(p, name);
    if (taken && taken !== b.id) return { error: "That name is already in use", status: 409 };
    const row = [name, norm, oneOf(b.kind, PARTY_KINDS, "other"), web(b.url), text(b.note, 600)];
    keep(p);
    if (b.id) {
      if (!run(p, "UPDATE party SET name=?,norm=?,kind=?,url=?,note=? WHERE id=?", ...row, b.id).changes) return { error: "Not found", status: 404 };
      return { id: b.id };
    }
    if (full(p, "party")) return { error: `At most ${HUB_LIMITS.party} organisations` };
    const id = Number(run(p, "INSERT INTO party(name,norm,kind,url,note) VALUES(?,?,?,?,?)", ...row).lastInsertRowid);
    note(p, "party", `hub:party:${id}`);
    return { id };
  }
  /** Another spelling of a party's name, as an app writes it. */
  function addAlias(p, party, alias, source = "manual") {
    const a = text(alias), norm = normName(a);
    if (!norm || !get(p, "SELECT id FROM party WHERE id=?", party)) return { error: "Not found", status: 404 };
    const taken = partyByName(p, a);
    if (taken) return taken === party ? { ok: true } : { error: "That name is already in use", status: 409 };
    if (full(p, "party_alias")) return { error: "Too many spellings" };
    keep(p);
    run(p, "INSERT INTO party_alias(alias,norm,party,source) VALUES(?,?,?,?)", a, norm, party, text(source, 30));
    return { ok: true };
  }
  function removeParty(p, id) { keep(p); return run(p, "DELETE FROM party WHERE id=?", id).changes ? { ok: true } : { error: "Not found", status: 404 }; }

  const products = (p) => all(p, `SELECT pr.id, pr.name_nl AS nameNl, pr.name_en AS nameEn, pr.brand, pr.unit, pr.pack_size AS packSize, pr.barcode, pr.kind,
    o.price_cents AS cents, o.seen_at AS seenAt, pa.name AS shop FROM product pr
    LEFT JOIN offer o ON o.id=(SELECT id FROM offer x WHERE x.product=pr.id ORDER BY seen_at DESC, price_cents LIMIT 1) LEFT JOIN party pa ON pa.id=o.party
    ORDER BY pr.name_en COLLATE NOCASE LIMIT 2000`);
  function saveProduct(p, b) {
    const nameEn = text(b.nameEn) || text(b.nameNl), nameNl = text(b.nameNl) || nameEn;
    if (!nameEn) return { error: "Give it a name" };
    const size = Number(b.packSize);
    const row = [nameNl, nameEn, text(b.brand, 60), text(b.unit, 20), size > 0 && size < 1e6 ? size : 0, text(b.barcode, 20).replace(/\D/g, ""), oneOf(b.kind, PRODUCT_KINDS, "other")];
    keep(p);
    if (b.id) return run(p, "UPDATE product SET name_nl=?,name_en=?,brand=?,unit=?,pack_size=?,barcode=?,kind=? WHERE id=?", ...row, b.id).changes ? { id: b.id } : { error: "Not found", status: 404 };
    if (full(p, "product")) return { error: `At most ${HUB_LIMITS.product} products` };
    const id = Number(run(p, "INSERT INTO product(name_nl,name_en,brand,unit,pack_size,barcode,kind) VALUES(?,?,?,?,?,?,?)", ...row).lastInsertRowid);
    note(p, "product", `hub:product:${id}`);
    return { id };
  }
  function removeProduct(p, id) { keep(p); return run(p, "DELETE FROM product WHERE id=?", id).changes ? { ok: true } : { error: "Not found", status: 404 }; }
  /** A price seen at a shop. History only grows; the same shop, day and source replaces its own figure. */
  function addOffer(p, b) {
    const cents = Math.round(Number(b.cents)), seenAt = DATE.test(b.seenAt) ? b.seenAt : "";
    const shop = text(b.shop);
    if (!(cents >= 0 && cents < 1e9) || !seenAt || !shop) return { error: "Give a shop, a price and a date" };
    if (!get(p, "SELECT id FROM product WHERE id=?", b.product)) return { error: "Not found", status: 404 };
    if (full(p, "offer")) return { error: "Too many prices" };
    let party = partyByName(p, shop);
    if (!party) { const made = saveParty(p, { name: shop, kind: "shop" }); if ("error" in made) return made; party = made.id; }
    keep(p);
    run(p, `INSERT INTO offer(product,party,price_cents,seen_at,url,source) VALUES(?,?,?,?,?,?)
      ON CONFLICT(product,party,seen_at,source) DO UPDATE SET price_cents=excluded.price_cents, url=excluded.url`, b.product, party, cents, seenAt, web(b.url), oneOf(b.source, OFFER_SOURCES, "manual"));
    return { ok: true };
  }
  const offers = (p, product) => all(p, `SELECT o.id, pa.name AS shop, o.price_cents AS cents, o.seen_at AS seenAt, o.url, o.source FROM offer o JOIN party pa ON pa.id=o.party
    WHERE o.product=? ORDER BY o.seen_at DESC, o.price_cents LIMIT 200`, product);

  const categories = (p) => all(p, "SELECT key, name_nl AS nameNl, name_en AS nameEn, type FROM category ORDER BY rowid");
  /** Names change; keys never do. */
  function renameCategory(p, b) {
    const nl = text(b.nameNl, 60), en = text(b.nameEn, 60);
    if (!nl || !en) return { error: "Give both names" };
    keep(p);
    return run(p, "UPDATE category SET name_nl=?, name_en=? WHERE key=?", nl, en, String(b.key)).changes ? { ok: true } : { error: "Not found", status: 404 };
  }

  /** Links of one record in both directions, or all of them. */
  const links = (p, ref = "") => all(p, "SELECT id, from_ref AS [from], rel, to_ref AS [to], source, why, at FROM link " + (ref ? "WHERE from_ref=?1 OR to_ref=?1 " : "") + "ORDER BY id DESC LIMIT 500", ...(ref ? [ref] : []));
  const linkCount = (p) => Number(get(p, "SELECT count(*) AS n FROM link").n);
  function addLink(p, b) {
    if (!REF.test(b.from) || !REF.test(b.to) || b.from === b.to || !LINK_RELS.includes(b.rel)) return { error: "A link needs two records written as app:type:id and a relation" };
    if (full(p, "link")) return { error: "Too many links" };
    keep(p);
    run(p, "INSERT OR IGNORE INTO link(from_ref,rel,to_ref,source,why,at) VALUES(?,?,?,?,?,?)", b.from, b.rel, b.to, text(b.source, 30) || "manual", text(b.why, 200), new Date().toISOString());
    return { ok: true };
  }
  function removeLink(p, id) { keep(p); return run(p, "DELETE FROM link WHERE id=?", id).changes ? { ok: true } : { error: "Not found", status: 404 }; }

  const params = (p) => all(p, "SELECT key, value, unit, valid_from AS validFrom, source_url AS url FROM param ORDER BY key");
  function putParam(p, b) {
    const key = text(b.key, 40), value = text(b.value, 60);
    if (!/^[a-z][A-Za-z0-9.]*$/.test(key) || !value) return { error: "A value needs a short key (letters and digits) and a value" };
    if (full(p, "param") && !get(p, "SELECT key FROM param WHERE key=?", key)) return { error: "Too many values" };
    keep(p);
    run(p, "INSERT INTO param(key,value,unit,valid_from,source_url) VALUES(?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,unit=excluded.unit,valid_from=excluded.valid_from,source_url=excluded.source_url",
      key, value, text(b.unit, 20), DATE.test(b.validFrom) ? b.validFrom : "", web(b.url));
    return { ok: true };
  }

  /**
   * Names the apps use that the hub does not know yet, most used first. Nothing is stored until the owner answers.
   * @param {string} p @param {Array<{ app: string, names: Array<{ name: string, n: number }> }>} found
   */
  function suggestions(p, found) {
    const known = new Set(all(p, "SELECT norm FROM party UNION SELECT norm FROM party_alias UNION SELECT substr(from_ref, 12) FROM link_no WHERE from_ref LIKE 'name:alias:%'").map((r) => r.norm));
    const out = new Map();
    for (const { app, names } of found) {
      for (const { name, n } of names) {
        const norm = normName(name);
        if (!norm || known.has(norm)) continue;
        const s = out.get(norm) ?? { name: text(name), n: 0, apps: [] };
        s.n += n;
        if (!s.apps.includes(app)) s.apps.push(app);
        out.set(norm, s);
      }
    }
    return [...out.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 50);
  }
  /** The owner's "no" for a suggested name. */
  function refuse(p, name) {
    const norm = normName(name);
    if (!norm) return { error: "Give it a name" };
    keep(p);
    run(p, "INSERT OR IGNORE INTO link_no(from_ref,rel,to_ref) VALUES(?,?,?)", `name:alias:${norm}`, "about", "");
    return { ok: true };
  }

  /** Name lists other apps offer while typing. */
  const names = (p) => ({ parties: parties(p).map((r) => r.name), products: products(p).map((r) => r.nameEn),
    categories: categories(p).filter((c) => c.nameNl || c.nameEn).map((c) => ({ key: c.key, nl: c.nameNl, en: c.nameEn })) });

  const exportAll = (p) => ({ version: 1, parties: parties(p), products: products(p).map((r) => ({ ...r, offers: offers(p, r.id) })), categories: categories(p), links: links(p), params: params(p) });

  /** Adds what is missing from an export; nothing existing is changed. Without apply only the counts are returned. */
  function importAll(p, data, apply = false) {
    if (data?.version !== 1) return { error: "Not a hub export (version 1)" };
    const list = (v) => (Array.isArray(v) ? v.slice(0, 2000) : []);
    const newParties = list(data.parties).filter((r) => normName(r?.name) && !partyByName(p, r.name));
    const haveProducts = new Set(products(p).map((r) => normName(r.nameEn)));
    const newProducts = list(data.products).filter((r) => normName(r?.nameEn) && !haveProducts.has(normName(r.nameEn)));
    const haveParams = new Set(params(p).map((r) => r.key));
    const newParams = list(data.params).filter((r) => r?.key && !haveParams.has(r.key));
    const haveLinks = new Set(links(p).map((r) => `${r.from} ${r.rel} ${r.to}`));
    const newLinks = list(data.links).filter((r) => r && REF.test(r.from) && REF.test(r.to) && !haveLinks.has(`${r.from} ${r.rel} ${r.to}`));
    const counts = { parties: newParties.length, products: newProducts.length, params: newParams.length, links: newLinks.length };
    if (!apply) return { dryRun: true, counts };
    for (const r of newParties) {
      const made = saveParty(p, { ...r, id: undefined });
      if ("id" in made) for (const a of list(r.aliases)) addAlias(p, made.id, a, "import");
    }
    for (const r of newProducts) {
      const made = saveProduct(p, { ...r, id: undefined });
      if ("id" in made) for (const o of list(r.offers)) addOffer(p, { ...o, product: made.id });
    }
    for (const r of newParams) putParam(p, r);
    for (const r of newLinks) addLink(p, r);
    note(p, "import", "hub", Object.values(counts).reduce((a, b) => a + b, 0));
    return { dryRun: false, counts };
  }

  return {
    parties, saveParty, addAlias, removeParty, products, saveProduct, removeProduct, addOffer, offers, categories, renameCategory,
    links, linkCount, addLink, removeLink, params, putParam, suggestions, refuse, names, exportAll, importAll, tables: TABLES,
    /** Profiles that have a hub.db. */
    profiles: () => (existsSync(root) ? readdirSync(root).filter((n) => PROFILE_RE.test(n) && existsSync(fileOf(n))).sort() : []),
    close: () => { for (const d of open.values()) d.close(); open.clear(); },
  };
}
