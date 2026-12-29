import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { search } from "../lib/search.mjs";
import { search as planner } from "../../../apps/planner/lib/provider.mjs";
import { search as home } from "../../../apps/home-inventory/lib/provider.mjs";
import { search as books } from "../../../apps/bookkeeping/lib/provider.mjs";
import { search as finance } from "../../../apps/finance/lib/provider.mjs";
import { search as documents } from "../../../apps/documents/lib/provider.mjs";
import { createStore as financeStore } from "../../../apps/finance/lib/db.mjs";
import { createStore as documentsStore } from "../../../apps/documents/lib/db.mjs";

const put = (dir, file, data) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, file), JSON.stringify(data)); };

test("finds the owner's records in every app, paged, declared fields only; examples and damaged files are left out or named", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-search-"));
  put(join(dir, "p", "profiles", "sam"), "tasks.json", { tasks: [{ id: "a", title: "Call Example Shop", notes: "secret note", due: "2030-02-01" }, { id: "b", title: "Example gone", deleted_at: "x" }] });
  put(join(dir, "p", "profiles", "jane-doe"), "tasks.json", { tasks: [{ id: "c", title: "Example of the example profile" }] });
  put(join(dir, "h"), "home-inventory.json", { items: [{ id: "i", name: "Lamp", note: "from Example Shop", node: "n1" }], nodes: [] });
  put(join(dir, "b"), "bookkeeping.json", { expense: [{ id: "e", date: "2030-03-01", supplier: "Example Shop", description: "paper", amountCents: 250 }] });
  mkdirSync(join(dir, "broken"));
  writeFileSync(join(dir, "broken", "tasks.json"), "{no");
  const apps = [{ app: "planner", search: planner, dir: join(dir, "p") }, { app: "home-inventory", search: home, dir: join(dir, "h") }, { app: "bookkeeping", search: books, dir: join(dir, "b") },
    { app: "finance", search: finance, dir: join(dir, "none") }, { app: "documents", search: documents, dir: join(dir, "none") }, { app: "other", search: planner, dir: join(dir, "broken") }, { app: "resume", dir: join(dir, "none") }];
  const out = await search(apps, { q: "example" });
  assert.deepEqual(out.items.map((h) => [h.app, h.profile, h.id]), [["bookkeeping", "main", "e"], ["planner", "sam", "a"], ["home-inventory", "main", "i"]]);
  assert.equal(out.total, 3);
  assert.deepEqual([out.failed, out.notSearched], [["other"], ["resume"]]);
  assert.ok(!JSON.stringify(out).includes("secret"));
  assert.equal((await search(apps, { q: "example", page: 1 })).items.length, 0);
  assert.equal((await search(apps, { q: "  " })).total, 0);
  assert.deepEqual(readdirSync(join(dir, "h")), ["home-inventory.json"]);
  rmSync(dir, { recursive: true, force: true });
});

/** A row with only the given values; every other required column gets an empty one. */
function insert(db, table, values) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().filter((c) => c.name in values || (c.notnull && c.dflt_value === null && !c.pk));
  db.prepare(`INSERT INTO ${table}(${cols.map((c) => c.name).join(",")}) VALUES(${cols.map(() => "?").join(",")})`)
    .run(...cols.map((c) => values[c.name] ?? (/INT|REAL/i.test(c.type) ? 0 : "")));
}

test("payments and documents are searched in their own databases", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-search-db-"));
  const money = financeStore(join(dir, "f")), papers = documentsStore(join(dir, "d"));
  insert(money.db("main"), "tx", { account: "x", seq: "1", date: "2030-01-05", amount: -1250, merchant: "Example Shop", search: "example shop paper" });
  insert(papers.db("sam").db, "doc", { sha256: "a".repeat(64), ext: "txt", title: "Example letter", correspondent: "Example Office", date: "2030-02-05", text: "example" });
  const out = await search([{ app: "finance", search: finance, dir: join(dir, "f") }, { app: "documents", search: documents, dir: join(dir, "d") }], { q: "Exämple" });
  assert.deepEqual(out.failed, []);
  assert.deepEqual(out.items.map((h) => [h.app, h.type, h.title, h.cents]), [["documents", "document", "Example letter", undefined], ["finance", "payment", "Example Shop", -1250]]);
  for (const d of [money.db("main"), papers.db("sam").db]) d.close();
  rmSync(dir, { recursive: true, force: true });
});
