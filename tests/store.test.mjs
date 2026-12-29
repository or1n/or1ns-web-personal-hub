import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../lib/store.mjs";
import { cleanMed } from "../lib/meds.mjs";

test("one record per item; a stock row only when the count changes; removing takes its rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-"));
  const store = createStore({ dir, documents: join(dir, "none") });
  const m = cleanMed({ name: "Example", perDay: 1, stock: 30, counted: "2026-01-01" });
  store.save(m);
  store.save({ ...m, note: "changed" });
  store.save({ ...m, stock: 60 });
  assert.equal(store.total(), 1);
  assert.equal(store.items()[0].stock, 60);
  store.link(m.id, "documents:1");
  assert.equal(store.remove(m.id), 1);
  assert.deepEqual(store.items(), []);
  assert.deepEqual(store.documents("../x"), []);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the record is copied before the first change of a day", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-"));
  const store = createStore({ dir, documents: join(dir, "none") });
  store.save(cleanMed({ name: "Example", perDay: 1, stock: 30, counted: "2026-01-01" }));
  store.save(cleanMed({ name: "Second", perDay: 1, stock: 10, counted: "2026-01-01" }));
  const [copy, ...more] = readdirSync(join(dir, "backups"));
  assert.match(copy, /^health-\d{4}-\d{2}-\d{2}\.db$/);
  assert.equal(more.length, 0);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
