// The Personal hub's health record (docs/hub-personal.md 3.2): one row per medicine or supplement, its stock counts and the documents
// that back it, plus what was really taken. One health.db per profile (profiles/<name>/) in the Personal user data folder.
// Documents stay in the Documents app and are only read here.
import { PROFILE_RE } from "../../../shared/node/profile-store.mjs";
import { join } from "node:path";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { userDataDir } from "../../../shared/node/userdir.mjs";
import { backupDatabaseDaily } from "../../../shared/node/backup.mjs";
import { cleanExtra, EXTRA_FIELDS } from "./meds.mjs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS medicine(
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, strength TEXT NOT NULL, dose TEXT NOT NULL, per_day REAL NOT NULL,
  lead INTEGER NOT NULL, source TEXT NOT NULL, link TEXT NOT NULL, prescriber TEXT NOT NULL, note TEXT NOT NULL,
  stopped INTEGER NOT NULL, estimate INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock(
  id INTEGER PRIMARY KEY, medicine TEXT NOT NULL REFERENCES medicine(id) ON DELETE CASCADE,
  counted TEXT NOT NULL, units REAL NOT NULL, until TEXT NOT NULL, addedAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS stock_medicine ON stock(medicine, id DESC);
CREATE TABLE IF NOT EXISTS health_doc(medicine TEXT NOT NULL REFERENCES medicine(id) ON DELETE CASCADE, ref TEXT NOT NULL, PRIMARY KEY(medicine, ref));
CREATE TABLE IF NOT EXISTS intake_log(
  id INTEGER PRIMARY KEY, medicine TEXT NOT NULL REFERENCES medicine(id) ON DELETE CASCADE,
  day TEXT NOT NULL, units REAL NOT NULL, kind TEXT NOT NULL, addedAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS intake_medicine ON intake_log(medicine, day);`;

/** Where a profile's health record lives. */
export const healthDir = (hubDir, profile) => {
  if (!PROFILE_RE.test(profile)) throw Object.assign(new Error("Bad profile name"), { status: 400 });
  return join(hubDir, "profiles", profile);
};

/**
 * The record used to sit directly in the hub folder, for the owner only. Copies it once into the owner's profile folder: a dated
 * backup first, then the copy, then a row count of both. The old file is left where it is.
 * @returns {"copied" | "kept" | "none"}
 */
export function moveHealth(hubDir, own, today = new Date().toISOString().slice(0, 10)) {
  const from = join(hubDir, "health.db"), dir = healthDir(hubDir, own), to = join(dir, "health.db");
  if (existsSync(to)) return "kept";
  if (!existsSync(from)) return "none";
  const backup = join(hubDir, "backups", `health-before-profiles-${today}.db`), part = `${to}.part`;
  mkdirSync(join(hubDir, "backups"), { recursive: true });
  mkdirSync(dir, { recursive: true });
  const old = new DatabaseSync(from);
  const count = (d) => ["SELECT count(*) AS n FROM medicine", "SELECT count(*) AS n FROM stock", "SELECT count(*) AS n FROM health_doc"].map((sql) => d.prepare(sql).get().n).join("/");
  try {
    for (const file of [backup, part]) { rmSync(file, { force: true }); old.prepare("VACUUM INTO ?").run(file); }
    const copy = new DatabaseSync(part);
    const same = count(copy) === count(old);
    copy.close();
    if (!same) throw new Error("The copied health record does not match the old one");
    renameSync(part, to);
    return "copied";
  } finally { old.close(); }
}

const LIST = `SELECT m.id, m.kind, m.name, m.strength, m.dose, m.per_day AS perDay, m.lead, m.source, m.link, m.prescriber, m.note, m.stopped, m.estimate, m.extra,
  COALESCE(t.counted, '') AS counted, COALESCE(t.units, 0) AS stock, COALESCE(t.until, '') AS until
  FROM medicine m LEFT JOIN stock t ON t.id=(SELECT id FROM stock s WHERE s.medicine=m.id ORDER BY id DESC LIMIT 1)`;

/** @param {{ dir?: string, documents?: string }} [o] documents: the Documents app's database, opened read-only. */
export function createStore({ dir = userDataDir({ suite: "PersonalSuite", app: "hub" }), documents = join(userDataDir({ suite: "PersonalSuite", app: "documents" }), "profiles") } = {}) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "health.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;");
  db.exec(SCHEMA);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('medicine') WHERE name='extra'").get()) db.exec("ALTER TABLE medicine ADD COLUMN extra TEXT NOT NULL DEFAULT '{}'");
  const put = db.prepare(`INSERT INTO medicine(id,kind,name,strength,dose,per_day,lead,source,link,prescriber,note,stopped,estimate,extra) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,name=excluded.name,strength=excluded.strength,dose=excluded.dose,per_day=excluded.per_day,lead=excluded.lead,
    source=excluded.source,link=excluded.link,prescriber=excluded.prescriber,note=excluded.note,stopped=excluded.stopped,estimate=excluded.estimate,extra=excluded.extra`);
  const count = db.prepare("INSERT INTO stock(medicine,counted,units,until,addedAt) VALUES(?,?,?,?,?)");
  /** @returns {Array<Record<string, any>>} */
  const items = () => db.prepare(LIST).all().map(({ extra, ...r }) => ({ ...r, stopped: !!r.stopped, estimate: !!r.estimate, ...cleanExtra(JSON.parse(String(extra))) }));
  const LOGS = `SELECT l.id, l.medicine, l.day, l.units, l.kind FROM intake_log l
    WHERE l.addedAt > COALESCE((SELECT addedAt FROM stock s WHERE s.medicine=l.medicine ORDER BY id DESC LIMIT 1), '') ORDER BY l.id`;

  /** Before the first change of a day: a dated copy of the record as it was. */
  const keep = () => backupDatabaseDaily(db, file);

  return {
    items,
    total: () => db.prepare("SELECT count(*) AS n FROM medicine").get().n,
    /** Adds or changes one cleaned item; a stock row is added only when the count, date or end date differs. */
    save(m) {
      const before = items().find((x) => x.id === m.id);
      keep();
      db.exec("BEGIN");
      try {
        put.run(m.id, m.kind, m.name, m.strength, m.dose, m.perDay, m.lead, m.source, m.link, m.prescriber, m.note, +m.stopped, +m.estimate, JSON.stringify(Object.fromEntries(EXTRA_FIELDS.map((k) => [k, cleanExtra(m)[k]]))));
        if (!before || before.stock !== m.stock || before.counted !== m.counted || before.until !== m.until) count.run(m.id, m.counted, m.stock, m.until, new Date().toISOString());
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    /** Entries made since each item's last count, per item id. */
    logs() {
      /** @type {Record<string, any[]>} */
      const out = {};
      for (const e of /** @type {any[]} */ (db.prepare(LOGS).all())) (out[e.medicine] ??= []).push(e);
      return out;
    },
    /** The newest entries with their item's name, for the page. */
    recent: (limit = 30) => db.prepare("SELECT l.id, l.medicine, m.name, m.strength, l.day, l.units, l.kind FROM intake_log l JOIN medicine m ON m.id=l.medicine ORDER BY l.id DESC LIMIT ?").all(limit),
    log(id, { day, units, kind }) { keep(); db.prepare("INSERT INTO intake_log(medicine,day,units,kind,addedAt) VALUES(?,?,?,?,?)").run(id, day, units, kind, new Date().toISOString()); },
    unlog: (id) => { keep(); return db.prepare("DELETE FROM intake_log WHERE id=?").run(id).changes; },
    remove: (id) => { keep(); return db.prepare("DELETE FROM medicine WHERE id=?").run(id).changes; },
    link: (id, ref) => { keep(); return db.prepare("INSERT OR IGNORE INTO health_doc(medicine,ref) VALUES(?,?)").run(id, ref); },
    /** The first named Documents profile that has data, the example one left out; "jane-doe" on a fresh clone. */
    documentsProfile: () => (existsSync(documents) ? readdirSync(documents).filter((n) => n !== "jane-doe" && existsSync(join(documents, n, "documents.db"))).sort()[0] : undefined) ?? "jane-doe",
    /** Health documents from the Documents app (newest first, at most 200): labels only, never their text. */
    documents(profile) {
      const file = join(documents, profile, "documents.db");
      if (!PROFILE_RE.test(profile) || !existsSync(file)) return [];
      const docs = new DatabaseSync(file, { readOnly: true });
      try { return docs.prepare("SELECT id, date, title, correspondent FROM doc WHERE trashed=0 AND category='health' ORDER BY date DESC, id DESC LIMIT 200").all(); }
      finally { docs.close(); }
    },
    close: () => db.close(),
  };
}
